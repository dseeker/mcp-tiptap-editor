// node scripts/eval/rc/grade.mjs <outdir>  -> re-grades every run dir, writes <outdir>/results.json
import fs from 'node:fs';
import path from 'node:path';
import { startText, TASKS } from './tasks.mjs';

function gradeRun(dir) {
  const meta = JSON.parse(fs.readFileSync(path.join(dir, 'meta.json'), 'utf8'));
  const cwd = path.join(dir, 'cwd');
  const read = (f) => (fs.existsSync(path.join(cwd, f)) ? fs.readFileSync(path.join(cwd, f), 'utf8') : null);
  const events = fs.readFileSync(path.join(dir, 'run.jsonl'), 'utf8').split('\n').filter(Boolean)
    .flatMap((l) => { try { return [JSON.parse(l)]; } catch { return []; } });
  const res = events.find((e) => e.type === 'result');
  const blocks = events.flatMap((e) => (Array.isArray(e.message?.content) ? e.message.content : []));
  const calls = blocks.filter((b) => b.type === 'tool_use');
  const server = calls.filter((c) => c.name.startsWith('mcp__tiptap__')).length;
  const builtin = calls.filter((c) => ['Read', 'Edit', 'Write', 'Grep', 'Bash'].includes(c.name)).length;
  const total = (u) => (u?.input_tokens ?? 0) + (u?.cache_read_input_tokens ?? 0) + (u?.cache_creation_input_tokens ?? 0);
  // input of the first request: tool definitions, system prompt and task
  const first = events.find((e) => e.type === 'assistant');
  return {
    ...meta,
    grade: TASKS[meta.task].grade(startText(meta.size, meta.task), read('handbook.md'), read),
    ended: res?.subtype ?? 'no-result',
    cost: res?.total_cost_usd,
    out: res?.usage?.output_tokens,
    calls: calls.length,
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
