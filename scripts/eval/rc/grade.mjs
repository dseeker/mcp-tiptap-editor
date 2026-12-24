// node scripts/eval/rc/grade.mjs <outdir>  -> re-grades every run dir, writes <outdir>/results.json
import fs from 'node:fs';
import path from 'node:path';
import { startText, TASKS } from './tasks.mjs';

// server operations that change nothing (navigate is read-only except move_block)
const READ_OPS = /^(read|get|get_.*|list|list_checkpoints|find_.*|changes|compute_diff|diff|extract_.*|table_get|validate)$/;
export const CATEGORIES = ['toolsearch', 'load', 'locate', 'edit', 'between', 'verify', 'save', 'other'];

function kind({ name, input }) {
  if (name === 'ToolSearch') return 'toolsearch';
  if (['Read', 'Grep', 'Glob'].includes(name)) return 'read';
  if (name === 'Edit' || name === 'Write') return 'edit';
  // heuristic: a command that redirects, moves or writes is an edit
  if (name === 'Bash') return /sed\s+-i|(^|[^0-9&>])>(?!\s*\/dev\/null)|\btee\b|\bmv\b|\bcp\b|write/.test(input.command ?? '') ? 'edit' : 'read';
  if (!name.startsWith('mcp__')) return 'other';
  const tool = name.split('__')[2];
  const op = input.operation ?? '';
  if (op === 'save_to_file') return 'save';
  if (op === 'load_from_file' || op === 'list_files') return 'load';
  if (tool === 'navigate') return op === 'move_block' ? 'edit' : 'read';
  return READ_OPS.test(op) && !input.autofix ? 'read' : 'edit';
}

// server operations in call order, as tool.operation; the steps of a sequence follow their sequence
export function operations(calls) {
  return calls.filter((c) => c.name.startsWith('mcp__')).flatMap(({ name, input }) => {
    const tool = name.split('__')[2];
    const steps = Array.isArray(input.operations) ? input.operations.map((o) => `${o.tool}.${o.operation}`) : [];
    return [input.operation ? `${tool}.${input.operation}` : tool, ...steps];
  });
}

const strings = (v) => (typeof v === 'string' ? [v] : v && typeof v === 'object' ? Object.values(v).flatMap(strings) : []);

// how much of a task's block went into tool inputs: the length of its sentences and lines (over 30
// characters, matched on their first 60, case ignored) found in any string of any call. A long quote
// used only to locate text counts too.
export function retyped(block, calls) {
  const typed = calls.flatMap((c) => strings(c.input)).join('\n').toLowerCase();
  const parts = block.split(/(?<=\.) |\n/).map((p) => p.replace(/^[>\- ]+/, '')).filter((p) => p.length > 30);
  const sum = (ps) => ps.reduce((n, p) => n + p.length, 0);
  return { retyped: sum(parts.filter((p) => typed.includes(p.toLowerCase().slice(0, 60)))), retypable: sum(parts) };
}

// reads are split by position: before the first edit, between edits, after the last one
function categorize(calls) {
  const kinds = calls.map(kind);
  const first = kinds.indexOf('edit');
  const last = kinds.lastIndexOf('edit');
  const cats = Object.fromEntries(CATEGORIES.map((c) => [c, 0]));
  kinds.forEach((k, i) => cats[k !== 'read' ? k : first < 0 || i < first ? 'locate' : i < last ? 'between' : 'verify']++);
  return cats;
}

// token classes of a run, over every model the client called
export function tokenClasses(modelUsage) {
  const t = { input: 0, write5m: 0, write1h: 0, read: 0, output: 0 };
  for (const u of Object.values(modelUsage ?? {})) {
    t.input += u.inputTokens ?? 0;
    t.write1h += u.cacheCreationEphemeral1hInputTokens ?? 0;
    t.write5m += (u.cacheCreationInputTokens ?? 0) - (u.cacheCreationEphemeral1hInputTokens ?? 0);
    t.read += u.cacheReadInputTokens ?? 0;
    t.output += u.outputTokens ?? 0;
  }
  return t;
}

function gradeRun(dir) {
  const meta = JSON.parse(fs.readFileSync(path.join(dir, 'meta.json'), 'utf8'));
  const cwd = path.join(dir, 'cwd');
  const read = (f) => (fs.existsSync(path.join(cwd, f)) ? fs.readFileSync(path.join(cwd, f), 'utf8') : null);
  const events = fs.readFileSync(path.join(dir, 'run.jsonl'), 'utf8').split('\n').filter(Boolean)
    .flatMap((l) => { try { return [JSON.parse(l)]; } catch { return []; } });
  const res = events.find((e) => e.type === 'result');
  const blocks = events.flatMap((e) => (Array.isArray(e.message?.content) ? e.message.content : []));
  const calls = blocks.filter((b) => b.type === 'tool_use');
  const server = calls.filter((c) => c.name.startsWith('mcp__')).length;
  const builtin = calls.filter((c) => !c.name.startsWith('mcp__') && !['ToolSearch', 'Skill'].includes(c.name)).length;
  const init = events.find((e) => e.type === 'system' && e.subtype === 'init');
  const total = (u) => (u?.input_tokens ?? 0) + (u?.cache_read_input_tokens ?? 0) + (u?.cache_creation_input_tokens ?? 0);
  // input of the first request: tool definitions, system prompt and task
  const first = events.find((e) => e.type === 'assistant');
  return {
    ...meta,
    grade: TASKS[meta.task].grade(startText(meta.size, meta.task), read('handbook.md'), read),
    ended: res?.subtype ?? 'no-result',
    cost: res?.total_cost_usd,
    out: res?.usage?.output_tokens,
    tokens: tokenClasses(res?.modelUsage),
    // API requests: several events carry one message id
    requests: new Set(events.filter((e) => e.type === 'assistant').map((e) => e.message.id)).size,
    // cache writes of the first request: what warm-up and ordering must keep equal between builds
    firstWrite: first?.message?.usage?.cache_creation_input_tokens,
    think: res?.usage?.output_tokens_details?.thinking_tokens,
    calls: calls.length,
    ops: operations(calls),
    ...(TASKS[meta.task].block ? retyped(TASKS[meta.task].block, calls) : {}),
    cats: categorize(calls),
    // tool search: whether the client offered ToolSearch (compare prefix to see that schemas stayed out)
    toolSearch: init?.tools?.includes('ToolSearch') ?? false,
    toolset: server && builtin ? 'both' : server ? 'server' : builtin ? 'builtin' : 'none',
    serverCalls: server,
    builtinCalls: builtin,
    errors: blocks.filter((b) => b.type === 'tool_result' && b.is_error).length,
    inTotal: total(res?.usage),
    prefix: total(first?.message?.usage),
    turns: res?.num_turns
  };
}

export function gradeAll(out) {
  const rows = fs.readdirSync(out).sort()
    .map((id) => path.join(out, id))
    .filter((dir) => fs.existsSync(path.join(dir, 'meta.json')) && fs.existsSync(path.join(dir, 'run.jsonl')))
    .map(gradeRun);
  fs.writeFileSync(path.join(out, 'results.json'), JSON.stringify(rows, null, 1));
  return rows;
}

if (process.argv[1] === import.meta.filename) {
  for (const r of gradeAll(path.resolve(process.argv[2]))) console.log(JSON.stringify(r));
}
