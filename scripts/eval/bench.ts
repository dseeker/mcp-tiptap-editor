/**
 * Deterministic, zero-API-cost token benchmark (replay variant).
 *
 * Runs real tool handlers in-process and compares what a model must EMIT (tool-call arguments)
 * and READ (tool results) against a baseline that only has built-in Read/Edit/Write.
 * Token proxy: ceil(chars / 4) for text, chars / 2.5 for tool schemas. Each tool call also adds
 * ~90 output tokens, and the server arm pays one load_from_file call per task (fitted on the real-client
 * matrix, see results/plan2/PLAN.md). Locate and verify calls are not modelled, so the call counts and
 * tokens are lower bounds for both arms, and the savings are not what a real client measures. Run: `bun scripts/eval/bench.ts [small|medium|large ...]`
 */
import vm from 'node:vm';
import { zodToJsonSchema } from 'zod-to-json-schema';
import { toolRegistry, wrapHandler } from '../../src/tools/index';
import { clearCheckpoints } from '../../src/tools/history';
import { tiptapClient } from '../../src/tiptap/client';

// Bun 1.2 leaves a stale vm timeout watchdog that later kills the process; drop the timeout here.
const runInNewContext = vm.runInNewContext;
vm.runInNewContext = (code, sandbox, options) =>
  runInNewContext(
    code,
    sandbox,
    typeof options === 'object' ? { ...options, timeout: undefined } : options
  );

export type Size = 'small' | 'medium' | 'large' | 'xlarge';
export const SIZE_TOKENS: Record<Size, number> = {
  small: 2_000,
  medium: 10_000,
  large: 40_000,
  xlarge: 80_000
};
const DEFAULT_SIZES: Size[] = ['small', 'medium', 'large'];
const EVICT_AFTER = 5;

const DOC = 'doc';
const TARGET = 'target';
const FILE = '/work/doc.md';
const TARGET_FILE = '/work/target.md';
const EDIT_RESULT = 'The file has been updated successfully.';
const CHARS_PER_TOKEN = 4;
const tokens = (chars: number) => Math.ceil(chars / CHARS_PER_TOKEN);
const SCHEMA_CHARS_PER_TOKEN = 2.5;
const CALL_OVERHEAD_TOKENS = 90;
const output = (c: Cost) => tokens(c.outChars) + c.trips * CALL_OVERHEAD_TOKENS;

// ---------------------------------------------------------------- fixtures

const WORDS = (
  'alpha river stone cloud signal buffer cache queue thread kernel packet stream window ' +
  'socket vector matrix token parser render module bundle plugin schema record index shard ' +
  'engine driver client server proxy router filter policy metric trace event handler worker'
).split(' ');

function lcg(seed: number): () => number {
  let state = seed;
  return () => {
    state = (state * 1103515245 + 12345) % 2147483648;
    return state / 2147483648;
  };
}

const MARKERS: Array<[string, string]> = [
  ['adress', 'address'],
  ['seperate', 'separate'],
  ['occured', 'occurred'],
  ['definately', 'definitely'],
  ['wich', 'which']
];

function sentence(rand: () => number): string {
  const words = Array.from({ length: 12 }, () => WORDS[Math.floor(rand() * WORDS.length)]);
  return `${words.join(' ')}.`;
}

function generatedSection(index: number, rand: () => number, marker?: string): string[] {
  const para = (extra = '') =>
    [sentence(rand), sentence(rand), extra, sentence(rand)].filter(Boolean).join(' ');
  return [
    `## Topic ${index}`,
    para(marker),
    para(),
    `- ${sentence(rand)}`,
    `- ${sentence(rand)}`,
    `- ${sentence(rand)}`,
    '```sh',
    `# step ${index}`,
    `run --flag ${index}`,
    '# done',
    '```',
    `${sentence(rand)} See [reference ${index}](https://example.com/ref/${index}).`
  ];
}

const SPECIAL_SECTIONS: string[][] = [
  [
    '## Overview',
    'Clients recieve events from the server and acknowledge them. See [rules](#old-name).',
    '- default mode: fast',
    '- region: eu-west'
  ],
  [
    '## Alpha Service',
    'The gadget registry stores every gadget with its owner.',
    'Each gadget exposes a health probe; a broken gadget is quarantined.',
    'Details live in [policy](#old-name).'
  ],
  [
    '## Config',
    '| key | value | unit |',
    '| --- | --- | --- |',
    '| timeout | 30 | seconds |',
    '| retries | 3 | count |',
    '| region | eu-west | name |'
  ],
  ['## Checklist', ...Array.from({ length: 12 }, (_, i) => `- [ ] Ship build ${i + 1} to staging`)],
  [
    '## Rewrite Me',
    'This paragraph is wordy and says in forty words what could be said in ten; it repeats itself and wanders. See [rules](#old-name).'
  ],
  ['## Old Name', 'These are the rules every contributor follows before merging.'],
  [
    '## Move Me',
    'This section will be relocated to the end of the document.',
    '```sh',
    '# relocated block',
    'echo moved',
    '```',
    '- item one',
    '- item two'
  ],
  [
    '## Copy Me',
    'This section is copied into another document.',
    '```sh',
    '# copied block',
    'echo copied',
    '```',
    'Link: [home](https://example.com/home).'
  ]
];

export function buildFixture(size: Size): string {
  const rand = lcg(42);
  const lines = ['# Handbook', ...SPECIAL_SECTIONS.flat()];
  const target = SIZE_TOKENS[size] * CHARS_PER_TOKEN;
  const sectionCount = Math.max(MARKERS.length, Math.round(target / 1000));
  const markerAt = new Map(
    MARKERS.map(([wrong], j) => [
      1 + Math.floor(((j + 0.5) * (sectionCount - 1)) / MARKERS.length),
      wrong
    ])
  );
  for (let i = 1; i <= sectionCount; i++) lines.push(...generatedSection(i, rand, markerAt.get(i)));
  return lines.join('\n');
}

const TARGET_TEXT = '# Notes\nscratch line';

// ---------------------------------------------------------------- plain string helpers

const norm = (text: string) => text.replace(/\n+$/, '');
const lineNo = (lines: string[], exact: string) => lines.indexOf(exact);

/** Line range [start, end) of a section, fence-aware, by exact heading line. */
function sectionLines(lines: string[], heading: string): [number, number] {
  const start = lineNo(lines, heading);
  const level = heading.match(/^#+/)![0].length;
  let fenced = false;
  for (let i = start + 1; i < lines.length; i++) {
    if (lines[i].startsWith('```')) fenced = !fenced;
    const m = !fenced && lines[i].match(/^(#+) /);
    if (m && m[1].length <= level) return [start, i];
  }
  return [start, lines.length];
}

const countOf = (text: string, part: string) => text.split(part).length - 1;

// ---------------------------------------------------------------- arms

interface Cost {
  outChars: number;
  inChars: number;
  trips: number;
}

class Baseline implements Cost {
  outChars = 0;
  inChars = 0;
  readChars = 0;
  trips = 0;
  files: Record<string, string>;
  constructor(files: Record<string, string>) {
    this.files = { ...files };
  }

  private call(name: string, args: object, result: string) {
    this.outChars += name.length + JSON.stringify(args).length;
    this.inChars += result.length;
    this.trips++;
  }

  read(path: string) {
    this.readChars += this.files[path].length;
    this.call('Read', { file_path: path }, this.files[path]);
  }

  edit(path: string, oldString: string, newString: string, replaceAll = false) {
    const text = this.files[path];
    const n = countOf(text, oldString);
    if (n === 0 || (n > 1 && !replaceAll)) throw new Error(`baseline Edit not unique (${n})`);
    this.files[path] = text.split(oldString).join(newString);
    const args = { file_path: path, old_string: oldString, new_string: newString };
    this.call('Edit', replaceAll ? { ...args, replace_all: true } : args, EDIT_RESULT);
  }

  /** Edit replacing text[start,end) with newText; old_string grows by whole lines until unique. */
  editSpan(path: string, start: number, end: number, newText: string) {
    const text = this.files[path];
    let s = start;
    let e = end;
    let grow = 'before';
    while (e === s || countOf(text, text.slice(s, e)) > 1) {
      if ((grow === 'before' && s > 0) || e >= text.length) {
        s = text.lastIndexOf('\n', s - 2) + 1;
        grow = 'after';
      } else {
        const next = text.indexOf('\n', e + 1);
        e = next === -1 ? text.length : next;
        grow = 'before';
      }
    }
    this.edit(path, text.slice(s, e), text.slice(s, start) + newText + text.slice(end, e));
  }
}

class Server implements Cost {
  outChars = 0;
  inChars = 0;
  trips = 0;

  /** The load call a real client makes first; the document already exists in-process. */
  load(path: string) {
    this.outChars +=
      'document'.length + JSON.stringify({ operation: 'load_from_file', filePath: path }).length;
    this.inChars += `Loaded ${path} as ${DOC} (auto-saved after each edit).`.length;
    this.trips++;
  }

  async call(tool: string, args: Record<string, unknown>, documentId = DOC): Promise<string> {
    const full = { documentId, ...args };
    this.outChars += tool.length + JSON.stringify(full).length;
    const result = (await wrapHandler(toolRegistry[tool].handler)(full)) as {
      content: { text: string }[];
    };
    const text = result.content.map((c) => c.text).join('\n');
    this.inChars += text.length;
    this.trips++;
    return text;
  }
}

// ---------------------------------------------------------------- tasks

interface Golden {
  doc: string;
  target?: string;
}

interface Task {
  name: string;
  golden: (text: string) => Golden;
  baseline: (b: Baseline) => void;
  server: (s: Server, text: string) => Promise<void>;
}

const replaceLine = (lines: string[], from: string, to: string) =>
  lines.map((l) => (l === from ? to : l));

function lineOffset(text: string, line: string): number {
  const at = text.indexOf(`\n${line}\n`);
  return at + 1;
}

function unifiedDiff(lines: string[], changes: Array<[string, string]>): string {
  return changes
    .map(([from, to]) => {
      const i = lineNo(lines, from);
      return `@@ -${i},3 +${i},3 @@\n ${lines[i - 1]}\n-${from}\n+${to}\n ${lines[i + 1]}\n`;
    })
    .join('');
}

const SECTION_NEW_BODY = 'This paragraph is concise and says only what matters.';
const OVERVIEW_MODE = ['- default mode: fast', '- default mode: turbo'] as const;
const PATCH_CHANGES: Array<[string, string]> = [
  ['- region: eu-west', '- region: us-east'],
  ['| retries | 3 | count |', '| retries | 5 | count |']
];

const TASKS: Task[] = [
  {
    name: 'fix a typo',
    golden: (t) => ({ doc: t.replace('recieve', 'receive') }),
    baseline: (b) => {
      b.read(FILE);
      b.edit(FILE, 'recieve', 'receive');
    },
    server: async (s) => {
      await s.call('edit', { operation: 'replace_unique', find: 'recieve', with: 'receive' });
    }
  },
  {
    name: 'rename term in one section',
    golden: (t) => {
      const lines = t.split('\n');
      const [a, b] = sectionLines(lines, '## Alpha Service');
      const out = lines.map((l, i) => (i >= a && i < b ? l.split('gadget').join('widget') : l));
      return { doc: out.join('\n') };
    },
    baseline: (b) => {
      b.read(FILE);
      b.edit(FILE, 'gadget', 'widget', true);
    },
    server: async (s) => {
      const preview = await s.call('edit', {
        operation: 'bulk',
        pattern: 'gadget',
        replacement: 'widget',
        within: 'Alpha Service'
      });
      const token = preview.match(/token: (\w+)/)![1];
      await s.call('edit', { operation: 'bulk_commit', token });
    }
  },
  {
    name: 'move a section',
    golden: (t) => {
      const lines = t.split('\n');
      const [a, b] = sectionLines(lines, '## Move Me');
      return {
        doc: [...lines.slice(0, a), ...lines.slice(b), '', ...lines.slice(a, b)].join('\n')
      };
    },
    baseline: (b) => {
      b.read(FILE);
      const text = b.files[FILE];
      const lines = text.split('\n');
      const [a, e] = sectionLines(lines, '## Move Me');
      const section = lines.slice(a, e).join('\n');
      const start = lineOffset(text, '## Move Me');
      b.editSpan(FILE, start, start + section.length + 1, '');
      const after = b.files[FILE];
      b.editSpan(FILE, after.length, after.length, `\n\n${section}`);
    },
    server: async (s) => {
      await s.call('section', { operation: 'move', path: 'Move Me', atEnd: true });
    }
  },
  {
    name: 'copy a section across docs',
    golden: (t) => {
      const lines = t.split('\n');
      const [a, b] = sectionLines(lines, '## Copy Me');
      return { doc: t, target: `${TARGET_TEXT}\n\n${lines.slice(a, b).join('\n')}` };
    },
    baseline: (b) => {
      b.read(FILE);
      b.read(TARGET_FILE);
      const lines = b.files[FILE].split('\n');
      const [a, e] = sectionLines(lines, '## Copy Me');
      const end = b.files[TARGET_FILE].length;
      b.editSpan(TARGET_FILE, end, end, `\n\n${lines.slice(a, e).join('\n')}`);
    },
    server: async (s) => {
      await s.call('section', {
        operation: 'duplicate',
        path: 'Copy Me',
        toDocumentId: TARGET,
        atEnd: true
      });
    }
  },
  {
    name: 'rewrite one paragraph',
    golden: (t) => {
      const lines = t.split('\n');
      const i = lineNo(lines, '## Rewrite Me');
      lines[i + 1] = SECTION_NEW_BODY;
      return { doc: lines.join('\n') };
    },
    baseline: (b) => {
      b.read(FILE);
      const text = b.files[FILE];
      const start = lineOffset(text, '## Rewrite Me') + '## Rewrite Me\n'.length;
      b.editSpan(FILE, start, text.indexOf('\n', start), SECTION_NEW_BODY);
    },
    server: async (s) => {
      await s.call('section', { operation: 'get', path: 'Rewrite Me', bodyOnly: true });
      await s.call('section', {
        operation: 'replace_body',
        path: 'Rewrite Me',
        text: SECTION_NEW_BODY
      });
    }
  },
  {
    name: 'reorder a list item',
    golden: (t) => {
      const lines = t.split('\n');
      const item = (n: number) => `- [ ] Ship build ${n} to staging`;
      const out = lines.filter((l) => l !== item(9));
      out.splice(out.indexOf(item(2)), 0, item(9));
      return { doc: out.join('\n') };
    },
    baseline: (b) => {
      b.read(FILE);
      const item = (n: number) => `- [ ] Ship build ${n} to staging`;
      const text = b.files[FILE];
      const nine = text.indexOf(item(9));
      b.editSpan(FILE, nine, nine + item(9).length + 1, '');
      const two = b.files[FILE].indexOf(item(2));
      b.editSpan(FILE, two, two, `${item(9)}\n`);
    },
    server: async (s) => {
      const find = async (needle: string) =>
        Number(
          (await s.call('search', { operation: 'find_text', searchText: needle })).match(
            /L(\d+):/
          )![1]
        );
      const nine = await find('Ship build 9 ');
      const two = await find('Ship build 2 ');
      await s.call('edit', {
        operation: 'move_lines',
        startLine: nine,
        endLine: nine,
        targetLine: two
      });
    }
  },
  {
    name: 'update a table cell',
    golden: (t) => ({ doc: t.replace('| timeout | 30 |', '| timeout | 45 |') }),
    baseline: (b) => {
      b.read(FILE);
      b.edit(FILE, '| timeout | 30 |', '| timeout | 45 |');
    },
    server: async (s) => {
      await s.call('edit', {
        operation: 'replace_unique',
        find: '| timeout | 30 |',
        with: '| timeout | 45 |'
      });
    }
  },
  {
    name: '5 scattered edits',
    golden: (t) => ({ doc: MARKERS.reduce((acc, [w, r]) => acc.replace(w, r), t) }),
    baseline: (b) => {
      b.read(FILE);
      for (const [wrong, right] of MARKERS) b.edit(FILE, wrong, right);
    },
    server: async (s) => {
      await s.call('execute_sequence', {
        mode: 'mapped',
        operations: MARKERS.map(([find, replacement]) => ({
          tool: 'edit',
          operation: 'replace_unique',
          params: { find, with: replacement }
        }))
      });
    }
  },
  {
    name: 'rename heading + fix links',
    golden: (t) => ({
      doc: t.replace('## Old Name', '## New Name').split('(#old-name)').join('(#new-name)')
    }),
    baseline: (b) => {
      b.read(FILE);
      b.edit(FILE, '## Old Name', '## New Name');
      b.edit(FILE, '(#old-name)', '(#new-name)', true);
    },
    server: async (s) => {
      await s.call('section', { operation: 'rename', path: 'Old Name', newTitle: 'New Name' });
    }
  },
  {
    name: 'apply a unified diff',
    golden: (t) => {
      let lines = t.split('\n');
      for (const [from, to] of PATCH_CHANGES) lines = replaceLine(lines, from, to);
      return { doc: lines.join('\n') };
    },
    baseline: (b) => {
      b.read(FILE);
      for (const [from, to] of PATCH_CHANGES) b.edit(FILE, from, to);
    },
    server: async (s, text) => {
      const patch = unifiedDiff(text.split('\n'), PATCH_CHANGES);
      await s.call('document', { operation: 'apply_patch', patch });
    }
  },
  {
    name: 'revert an experiment',
    golden: (t) => ({ doc: t }),
    baseline: (b) => {
      b.read(FILE);
      b.edit(FILE, OVERVIEW_MODE[0], OVERVIEW_MODE[1]);
      b.edit(FILE, OVERVIEW_MODE[1], OVERVIEW_MODE[0]);
    },
    server: async (s) => {
      await s.call('history', { operation: 'checkpoint', name: 'before' });
      await s.call('edit', {
        operation: 'replace_unique',
        find: OVERVIEW_MODE[0],
        with: OVERVIEW_MODE[1]
      });
      await s.call('history', { operation: 'revert', name: 'before' });
    }
  }
];

// ---------------------------------------------------------------- runner

export interface Row {
  task: string;
  size: Size;
  baseOut: number;
  baseIn: number;
  baseTrips: number;
  /** part of baseIn that is full-file Read results (a cached client skips these) */
  baseReadIn: number;
  srvOut: number;
  srvIn: number;
  srvTrips: number;
  correct: boolean;
}

const finalText = (id: string) => norm(tiptapClient.getContent(id, 'text') as string);

async function runTask(task: Task, size: Size, text: string): Promise<Row> {
  const golden = task.golden(text);
  const goldenTarget = golden.target ?? TARGET_TEXT;

  const base = new Baseline({ [FILE]: text, [TARGET_FILE]: TARGET_TEXT });
  task.baseline(base);
  const baseOk =
    norm(base.files[FILE]) === norm(golden.doc) &&
    norm(base.files[TARGET_FILE]) === norm(goldenTarget);

  clearCheckpoints();
  tiptapClient.cleanup();
  tiptapClient.createDocument(DOC, text);
  tiptapClient.createDocument(TARGET, TARGET_TEXT);
  const server = new Server();
  server.load(FILE);
  await task.server(server, text);
  const serverOk = finalText(DOC) === norm(golden.doc) && finalText(TARGET) === norm(goldenTarget);

  return {
    task: task.name,
    size,
    baseOut: output(base),
    baseIn: tokens(base.inChars),
    baseTrips: base.trips,
    baseReadIn: tokens(base.readChars),
    srvOut: output(server),
    srvIn: tokens(server.inChars),
    srvTrips: server.trips,
    correct: baseOk && serverOk
  };
}

export async function runBench(sizes: Size[]): Promise<Row[]> {
  const rows: Row[] = [];
  for (const size of sizes) {
    const text = buildFixture(size);
    for (const task of TASKS) rows.push(await runTask(task, size, text));
  }
  tiptapClient.cleanup();
  return rows;
}

export function toolsListTokens(): number {
  const tools = Object.values(toolRegistry).map((t) => ({
    name: t.name,
    description: t.description,
    inputSchema: zodToJsonSchema(t.inputSchema)
  }));
  return Math.ceil(JSON.stringify({ tools }).length / SCHEMA_CHARS_PER_TOKEN);
}

// ---------------------------------------------------------------- reporting

const total = (r: Row) => r.baseOut + r.baseIn;
const srvTotal = (r: Row) => r.srvOut + r.srvIn;
const cachedIn = (r: Row) => r.baseIn - r.baseReadIn;
const cachedTotal = (r: Row) => r.baseOut + cachedIn(r);
const sum = (rows: Row[], f: (r: Row) => number) => rows.reduce((a, r) => a + f(r), 0);
const pct = (base: number, srv: number) => `${Math.round((1 - srv / base) * 100)}%`;

function median(values: number[]): number {
  const sorted = [...values].sort((a, b) => a - b);
  const mid = Math.floor(sorted.length / 2);
  return sorted.length % 2 ? sorted[mid] : (sorted[mid - 1] + sorted[mid]) / 2;
}

export const BOUND_NOTE =
  'Lower bound: locate and verify calls are not modelled, in either arm (scripts/eval/rc measures them).';

export function markdownTable(rows: Row[]): string {
  const header =
    '| task | naive out/in | cached out/in | server out/in | saved vs naive (total) | saved vs cached (total) | saved vs cached (out) | trips naive/server |\n' +
    '|---|---|---|---|---|---|---|---|';
  const body = rows.map(
    (r) =>
      `| ${r.task} | ${r.baseOut} / ${r.baseIn} | ${r.baseOut} / ${cachedIn(r)} | ${r.srvOut} / ${r.srvIn} | ${pct(total(r), srvTotal(r))} | ${pct(cachedTotal(r), srvTotal(r))} | ${pct(r.baseOut, r.srvOut)} | ${r.baseTrips} / ${r.srvTrips} |`
  );
  const totals = `| **total** | ${sum(rows, (r) => r.baseOut)} / ${sum(rows, (r) => r.baseIn)} | ${sum(rows, (r) => r.baseOut)} / ${sum(rows, cachedIn)} | ${sum(rows, (r) => r.srvOut)} / ${sum(rows, (r) => r.srvIn)} | ${pct(sum(rows, total), sum(rows, srvTotal))} | ${pct(sum(rows, cachedTotal), sum(rows, srvTotal))} | ${pct(
    sum(rows, (r) => r.baseOut),
    sum(rows, (r) => r.srvOut)
  )} | ${sum(rows, (r) => r.baseTrips)} / ${sum(rows, (r) => r.srvTrips)} |`;
  const med = `| **median** | | | | ${Math.round(median(rows.map((r) => 1 - srvTotal(r) / total(r))) * 100)}% | ${Math.round(median(rows.map((r) => 1 - srvTotal(r) / cachedTotal(r))) * 100)}% | ${Math.round(median(rows.map((r) => 1 - r.srvOut / r.baseOut)) * 100)}% | |`;
  return [header, ...body, totals, med, '', BOUND_NOTE].join('\n');
}

export interface SessionFacts {
  fileTokens: number;
  outlineTokens: number;
  listTokens: number;
}

export interface Session {
  naive: number;
  cached: number;
  cachedEvicted: number;
  server: number;
  /** first task count at which server cumulative <= cached cumulative (null = never) */
  breakEvenTasks: number | null;
}

const READ_CALL_TOKENS = tokens('Read'.length + JSON.stringify({ file_path: FILE }).length);

/** Cumulative in+out tokens for the task sequence on one doc; fixed costs are added once. */
export function sessionTotals(rows: Row[], facts: SessionFacts): Session {
  const fullRead = facts.fileTokens + READ_CALL_TOKENS;
  const cachedStart = fullRead;
  const serverStart = facts.listTokens + facts.outlineTokens;
  let cached = cachedStart;
  let server = serverStart;
  let breakEvenTasks: number | null = server <= cached ? 0 : null;
  rows.forEach((r, i) => {
    cached += cachedTotal(r);
    server += srvTotal(r);
    if (breakEvenTasks === null && server <= cached) breakEvenTasks = i + 1;
  });
  return {
    naive: sum(rows, total),
    cached,
    cachedEvicted: cached + (rows.length > EVICT_AFTER ? fullRead : 0),
    server,
    breakEvenTasks
  };
}

async function measureOutline(text: string): Promise<number> {
  tiptapClient.cleanup();
  tiptapClient.createDocument(DOC, text);
  const server = new Server();
  await server.call('navigate', { operation: 'outline' });
  return output(server) + tokens(server.inChars);
}

function sessionLines(rows: Row[], facts: SessionFacts): string {
  const s = sessionTotals(rows, facts);
  const be =
    s.breakEvenTasks === null
      ? `never within ${rows.length} tasks`
      : s.breakEvenTasks === 0
        ? 'immediately (fixed server cost is below the one full read)'
        : `${s.breakEvenTasks} task(s)`;
  return [
    '| arm | cumulative tokens (in+out), 11 tasks | vs server |',
    '|---|---|---|',
    `| naive baseline (re-read each task) | ${s.naive} | server ${pct(s.naive, s.server)} fewer |`,
    `| cached baseline (one read) | ${s.cached} | server ${pct(s.cached, s.server)} fewer |`,
    `| cached baseline, context evicted after ${EVICT_AFTER} tasks (one re-read) | ${s.cachedEvicted} | server ${pct(s.cachedEvicted, s.server)} fewer |`,
    `| server (tools/list ${facts.listTokens} + one outline ${facts.outlineTokens} + tasks) | ${s.server} | |`,
    '',
    `Break-even vs cached baseline: ${be}.`
  ].join('\n');
}

function cachedLosers(rows: Row[]): string {
  const losers = rows.filter((r) => srvTotal(r) >= cachedTotal(r)).map((r) => r.task);
  return losers.length
    ? `Cached baseline beats (or ties) the server on total tokens for: ${losers.join(', ')}.`
    : 'Server beats the cached baseline on every task.';
}

async function main() {
  const args = process.argv.slice(2) as Size[];
  const sizes = args.length ? args : DEFAULT_SIZES;
  const rows = await runBench(sizes);
  const listTokens = toolsListTokens();
  for (const size of sizes) {
    const part = rows.filter((r) => r.size === size);
    const text = buildFixture(size);
    const facts = {
      fileTokens: tokens(text.length),
      outlineTokens: await measureOutline(text),
      listTokens
    };
    console.log(`\n### ${size} doc (~${facts.fileTokens} tokens)\n`);
    console.log(markdownTable(part));
    console.log(`\n${cachedLosers(part)}`);
    console.log(`\n#### session view (${size})\n`);
    console.log(sessionLines(part, facts));
  }
  tiptapClient.cleanup();
  const wrong = rows.filter((r) => !r.correct);
  if (wrong.length) {
    console.error(`\nGOLDEN MISMATCH: ${wrong.map((r) => `${r.task}@${r.size}`).join(', ')}`);
    process.exit(1);
  }
  console.log('\nAll tasks matched golden on every size (baseline and server).');
}

if (import.meta.main) void main();
