// Real-client harness: headless Claude Code against dist/index.js. Spends model money.
//
//   node scripts/eval/rc/run.mjs <filter> [--runs N] [--jobs N] [--out DIR] [--list] [--save-prompt]
//        [--variant NAME] [--server FILE | --server old=FILE,new=FILE] [--warmup] [--budget USD]
//
// <filter> is a regex on the cell id size-arm-model-task ('.' is the full matrix).
//   size  small | large
//   arm   base (Read,Edit,Write,Grep,Bash) | noshell (Read,Edit,Write,Grep) | server (tiptap only, no shell)
//         | mixed (both, prompt names neither) | default (every built-in plus the server, prompt names neither,
//         Claude Code's own tool search decides what is loaded)
//         | noserver (the default arm without the server)
//   model haiku | sonnet | opus
//   task  see tasks.mjs; the ops-* group (history, clipboard, formatting, several files) is selected by 'ops-',
//         the big-* group (blocks of 0.7-6.9k characters) by 'big-'
// --save-prompt appends "Save results to disk when done." to the prompt, as in the runs up to 2.3.0.
// --variant applies one lever from variants.mjs (server text, always-loaded tools, client settings, skill).
// --server runs another build than dist/index.js. Given as label=FILE,label=FILE, every cell runs on every build,
// interleaved (the order alternates), and the run id and row carry the label; arms without the server run once.
// --warmup first does one run per size, arm, model and build that writes the shared prompt cache; its row is
// marked and left out of the summary. --budget starts no further run once that much is spent in --out.
// One cell from a clean checkout (bun install first; dist/ is built if missing, rebuild it yourself after
// source changes):
//   node scripts/eval/rc/run.mjs '^small-server-haiku-rename$'
// Runs land in --out (default: a new directory under the OS temp dir), which must be outside the repo
// so that no CLAUDE.md or project settings reach the client. Graded and summarised at the end
// (grade.mjs and sum.mjs can be re-run on that directory). Needs a logged-in `claude` on PATH.
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { execFileSync, spawn } from 'node:child_process';
import { parseArgs } from 'node:util';
import { SIZES, startText, TASKS } from './tasks.mjs';
import { gradeAll } from './grade.mjs';
import { summarize } from './sum.mjs';
import { VARIANTS } from './variants.mjs';

const BUILTIN = 'Read,Edit,Write,Grep,Bash';
const NOSHELL = 'Read,Edit,Write,Grep';
// tools: undefined leaves --tools off, i.e. the client's full default set
const ARMS = {
  base: { lead: 'Use your file tools. ', tools: BUILTIN, allowed: BUILTIN, server: false },
  noshell: { lead: 'Use your file tools. ', tools: NOSHELL, allowed: NOSHELL, server: false },
  server: { lead: 'Use only the tiptap MCP tools. ', tools: '', allowed: 'mcp__tiptap__*', server: true },
  mixed: { lead: '', tools: BUILTIN, allowed: `${BUILTIN},mcp__tiptap__*`, server: true },
  default: { lead: '', tools: undefined, allowed: `${BUILTIN},Glob,ToolSearch,mcp__tiptap__*`, server: true },
  // the fair baseline of the default arm: the same client without the server
  noserver: { lead: '', tools: undefined, allowed: `${BUILTIN},Glob,ToolSearch`, server: false }
};

const { values: opts, positionals } = parseArgs({
  allowPositionals: true,
  options: { warmup: { type: 'boolean' }, budget: { type: 'string' }, runs: { type: 'string', default: '1' }, jobs: { type: 'string', default: '5' }, out: { type: 'string' }, list: { type: 'boolean' }, 'save-prompt': { type: 'boolean' }, variant: { type: 'string', default: 'current' }, server: { type: 'string' } }
});
const variant = VARIANTS[opts.variant];
const [runs, jobs] = [Number(opts.runs), Number(opts.jobs)];
if (positionals.length !== 1 || !(runs >= 1) || !(jobs >= 1) || !variant) {
  console.error('usage: node scripts/eval/rc/run.mjs <filter> [--runs N] [--jobs N] [--out DIR] [--list] [--save-prompt] [--variant NAME] [--server [label=]FILE,...] [--warmup] [--budget USD]');
  process.exit(2);
}

const repo = path.resolve(import.meta.dirname, '../../..');
const builds = (opts.server ?? path.join(repo, 'dist/index.js')).split(',').map((entry) => {
  const [, label, file] = /^(?:(\w+)=)?(.+)$/.exec(entry);
  return { label, file: path.resolve(file) };
});

const filter = new RegExp(positionals[0]);
const cells = [];
for (const size of SIZES)
  for (const arm of Object.keys(ARMS))
    for (const model of ['haiku', 'sonnet', 'opus'])
      for (const task of Object.keys(TASKS)) {
        const cell = `${size}-${arm}-${model}-${task}`;
        if (filter.test(cell)) cells.push({ cell, size, arm, model, task });
      }
// by task, so that arms and models are interleaved too (the sort is stable)
const order = Object.keys(TASKS);
cells.sort((a, b) => order.indexOf(a.task) - order.indexOf(b.task));
const queue = [];
for (let run = 1; run <= runs; run++)
  cells.forEach(({ cell, ...r }, i) => {
    const each = !ARMS[r.arm].server || builds.length === 1 ? [builds[0]] : (run + i) % 2 ? builds : [...builds].reverse();
    for (const b of each) {
      const build = ARMS[r.arm].server ? b.label : undefined;
      queue.push({ id: `${cell}-r${run}${build ? `-${build}` : ''}`, ...r, run, build, server: b.file });
    }
  });
// one run per shared prompt prefix, on the first task of the group; it pays the cold cache write
const warmups = opts.warmup
  ? [...new Map(queue.map((r) => [`${r.size}-${r.arm}-${r.model}-${r.build}`, r])).values()].map((r) => ({ ...r, id: `${r.size}-${r.arm}-${r.model}-warmup${r.build ? `-${r.build}` : ''}`, run: 0, warmup: true }))
  : [];
process.stderr.write(`${queue.length} runs${warmups.length ? ` after ${warmups.length} warm-ups` : ''}\n`);
if (opts.list || !queue.length) {
  for (const r of [...warmups, ...queue]) console.log(r.id);
  process.exit(queue.length ? 0 : 1);
}

for (const b of builds) if (!fs.existsSync(b.file)) {
  if (b.file !== path.join(repo, 'dist/index.js')) throw new Error(`no server at ${b.file}`);
  execFileSync('bun', ['run', 'build'], { cwd: repo, stdio: 'inherit' });
}

const out = opts.out ? path.resolve(opts.out) : fs.mkdtempSync(path.join(os.tmpdir(), 'tiptap-rc-'));
if (!path.relative(repo, out).startsWith('..')) throw new Error(`--out must be outside the repo: ${out}`);
process.stderr.write(`out: ${out}\n`);

// a user's tool search override must not decide what the default arm measures
const env = { ...process.env };
delete env.ENABLE_TOOL_SEARCH;
Object.assign(env, variant.env);
const savePrompt = opts['save-prompt'] ?? false;

function claude(args, cwd, dir) {
  return new Promise((done) => {
    const child = spawn('claude', args, { cwd, env, stdio: ['ignore', 'pipe', 'pipe'] });
    const chunks = [];
    child.stdout.on('data', (c) => chunks.push(c));
    child.stderr.pipe(fs.createWriteStream(path.join(dir, 'run.err')));
    const timer = setTimeout(() => child.kill('SIGKILL'), 420000);
    child.on('error', (e) => chunks.push(Buffer.from(`${e.message}\n`)));
    child.on('close', () => {
      clearTimeout(timer);
      const text = Buffer.concat(chunks).toString();
      fs.writeFileSync(path.join(dir, 'run.jsonl'), text);
      done(text);
    });
  });
}

// cost reported by the client for one finished run, 0 when it did not run
const costOf = (text) => Number(/"total_cost_usd":([0-9.e-]+)/.exec(text)?.[1] ?? 0);
const budget = Number(opts.budget ?? Infinity);
let spent = 0;

async function run({ server, ...r }) {
  const dir = path.join(out, r.id);
  const cwd = path.join(dir, 'cwd');
  const base = ARMS[r.arm];
  const arm = { ...base, allowed: base.allowed.replace('mcp__tiptap__', `mcp__${variant.key ?? 'tiptap'}__`) };
  const cfg = path.join(dir, 'mcp.json');
  const prompt = `${arm.lead}The working file is handbook.md in the current directory. Task: ${TASKS[r.task].prompt}${savePrompt ? ' Save results to disk when done.' : ''}`;
  const args = ['-p', '--model', r.model, '--mcp-config', cfg, '--strict-mcp-config', '--setting-sources', ...(variant.files ? ['project'] : ['', '--disable-slash-commands']),
    '--no-session-persistence', ...(arm.tools === undefined ? [] : ['--tools', arm.tools]),
    '--allowedTools', variant.files ? `${arm.allowed},Skill` : arm.allowed,
    '--permission-mode', 'dontAsk', '--output-format', 'stream-json', '--verbose', '--max-budget-usd', '1', prompt];
  const attempt = () => {
    fs.rmSync(dir, { recursive: true, force: true });
    fs.mkdirSync(cwd, { recursive: true });
    fs.writeFileSync(path.join(cwd, 'handbook.md'), startText(r.size, r.task));
    fs.writeFileSync(path.join(dir, 'meta.json'), JSON.stringify({ ...r, savePrompt, variant: opts.variant }));
    for (const [name, text] of Object.entries({ ...TASKS[r.task].files, ...variant.files?.() })) {
      fs.mkdirSync(path.dirname(path.join(cwd, name)), { recursive: true });
      fs.writeFileSync(path.join(cwd, name), text);
    }
    const patch = path.join(dir, 'patch.json');
    if (variant.patch) fs.writeFileSync(patch, JSON.stringify(variant.patch));
    const entry = { command: 'node', args: variant.patch ? [path.join(import.meta.dirname, 'proxy.mjs'), server, patch] : [server], ...variant.config };
    fs.writeFileSync(cfg, JSON.stringify({ mcpServers: arm.server ? { [variant.key ?? 'tiptap']: entry } : {} }));
    return claude(args, cwd, dir);
  };
  // transient under parallel load: retry once
  let text = await attempt();
  if (text.includes('Not logged in')) {
    await new Promise((done) => setTimeout(done, 20000));
    text = await attempt();
  }
  spent += costOf(text);
}

async function drain(list) {
  await Promise.all(Array.from({ length: jobs }, async () => {
    for (let r; spent < budget && (r = list.shift()); ) {
      await run(r);
      process.stderr.write(`done ${r.id} ($${spent.toFixed(3)})\n`);
    }
  }));
}
await drain(warmups);
await drain(queue);
if (queue.length) process.stderr.write(`budget reached: ${queue.length} runs not started\n`);
summarize(gradeAll(out));
console.log(`results: ${path.join(out, 'results.json')}`);
