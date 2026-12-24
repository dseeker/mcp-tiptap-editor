// node scripts/eval/rc/sum.mjs <outdir>/results.json  -> one row per cell, then per arm
import fs from 'node:fs';

const CATEGORIES = ['toolsearch', 'load', 'locate', 'edit', 'between', 'verify', 'save', 'other'];

function group(rows, key) {
  const g = {};
  for (const r of rows) {
    const s = (g[key(r)] ??= { n: 0, exact: 0, blank: 0, fail: 0, usd: 0, out: 0, think: 0, calls: 0, errors: 0, prefixXturns: 0, toolset: {} });
    s.n++;
    s[r.grade === 'blank-lines' ? 'blank' : r.grade]++;
    s.usd += r.cost ?? 0;
    s.out += r.out ?? 0;
    s.think += r.think ?? 0;
    s.calls += r.calls;
    s.errors += r.errors;
    s.prefixXturns += r.prefix * (r.turns ?? 0);
    s.toolset[r.toolset] = (s.toolset[r.toolset] ?? 0) + 1;
  }
  // usd, out, think, calls, errors and prefixXturns are means per run
  for (const s of Object.values(g)) {
    for (const k of ['out', 'think', 'calls', 'errors', 'prefixXturns']) s[k] = Math.round((s[k] / s.n) * 10) / 10;
    s.usd = Number((s.usd / s.n).toFixed(4));
    s.toolset = Object.entries(s.toolset).map(([k, v]) => `${k}:${v}`).join(' ');
  }
  return g;
}

// mean calls per run by category; saveRuns = share of runs that called save_to_file at all
function categories(rows, key) {
  const g = {};
  for (const r of rows) (g[key(r)] ??= []).push(r);
  return Object.fromEntries(Object.entries(g).map(([k, rs]) => [k, {
    n: rs.length,
    ...Object.fromEntries(CATEGORIES.map((c) => [c, Number((rs.reduce((a, r) => a + (r.cats?.[c] ?? 0), 0) / rs.length).toFixed(2))])),
    saveRuns: `${Math.round((rs.filter((r) => r.cats?.save).length / rs.length) * 100)}%`
  }]));
}

// mean calls per run of each server operation (rows from grade.mjs list them in `ops`), one column per group
export function operationCounts(rows, key) {
  const runs = {};
  const g = {};
  for (const r of rows) {
    const k = key(r);
    runs[k] = (runs[k] ?? 0) + 1;
    for (const op of r.ops ?? []) {
      g[op] ??= {};
      g[op][k] = (g[op][k] ?? 0) + 1;
    }
  }
  return Object.fromEntries(Object.keys(g).sort().map((op) => [op,
    Object.fromEntries(Object.entries(runs).map(([k, n]) => [k, Number(((g[op][k] ?? 0) / n).toFixed(2))]))
  ]));
}

export function summarize(rows) {
  const cell = (r) => `${r.size} ${r.arm} ${r.model} ${r.task}`;
  const arm = (r) => `${r.size} ${r.arm} ${r.model}`;
  for (const key of [cell, arm]) {
    console.table(group(rows, key));
    console.table(categories(rows, key));
  }
  console.table(operationCounts(rows, arm));
}

if (process.argv[1] === import.meta.filename) summarize(JSON.parse(fs.readFileSync(process.argv[2], 'utf8')));
