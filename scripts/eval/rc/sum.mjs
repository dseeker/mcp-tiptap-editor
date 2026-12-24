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

const mean = (xs) => xs.reduce((a, b) => a + b, 0) / xs.length;
const median = (xs) => {
  const s = [...xs].sort((a, b) => a - b);
  return (s[Math.floor((s.length - 1) / 2)] + s[Math.ceil((s.length - 1) / 2)]) / 2;
};

// per arm and build: dollars, token classes, success, server use and requests. A run with no cost did
// not happen and is counted apart.
export function byBuild(rows) {
  const g = {};
  for (const r of rows) (g[`${r.size} ${r.arm} ${r.model}${r.build ? ` ${r.build}` : ''}`] ??= []).push(r);
  return Object.fromEntries(Object.entries(g).sort().map(([k, all]) => {
    const rs = all.filter((r) => r.cost > 0);
    const t = (c) => Math.round(mean(rs.map((r) => r.tokens[c])));
    return [k, rs.length ? {
      n: rs.length,
      notRun: all.length - rs.length,
      usdMean: Number(mean(rs.map((r) => r.cost)).toFixed(5)),
      usdMedian: Number(median(rs.map((r) => r.cost)).toFixed(5)),
      write5m: t('write5m'), write1h: t('write1h'), read: t('read'), input: t('input'), output: t('output'),
      exact: rs.filter((r) => r.grade === 'exact').length,
      server: rs.filter((r) => r.serverCalls > 0).length,
      requests: Number(mean(rs.map((r) => r.requests)).toFixed(2))
    } : { n: 0, notRun: all.length }];
  }));
}

// cost difference of two builds over the runs that have both, matched by cell and repetition
export function paired(rows, from, to) {
  const g = {};
  const ran = new Map(rows.filter((r) => r.cost > 0).map((r) => [`${r.size} ${r.arm} ${r.model} ${r.task} ${r.run} ${r.build}`, r]));
  for (const [key, a] of ran) {
    if (a.build !== from) continue;
    const b = ran.get(key.replace(new RegExp(`${from}$`), to));
    if (b) (g[`${a.size} ${a.arm} ${a.model}`] ??= []).push([a.cost, b.cost]);
  }
  return Object.fromEntries(Object.entries(g).sort().map(([k, ps]) => {
    const d = ps.map(([a, b]) => b - a);
    const m = mean(d);
    const se = Math.sqrt(d.reduce((s, x) => s + (x - m) ** 2, 0) / Math.max(1, d.length - 1) / d.length);
    return [k, {
      pairs: ps.length,
      [from]: Number(mean(ps.map((p) => p[0])).toFixed(5)),
      [to]: Number(mean(ps.map((p) => p[1])).toFixed(5)),
      meanDiff: Number(m.toFixed(5)),
      medianDiff: Number(median(d).toFixed(5)),
      stdErr: Number(se.toFixed(5)),
      cheaper: d.filter((x) => x < 0).length
    }];
  }));
}

export function summarize(all) {
  const rows = all.filter((r) => !r.warmup);
  const tag = (r) => (r.build ? ` ${r.build}` : '');
  const cell = (r) => `${r.size} ${r.arm} ${r.model} ${r.task}${tag(r)}`;
  const arm = (r) => `${r.size} ${r.arm} ${r.model}${tag(r)}`;
  for (const key of [cell, arm]) {
    console.table(group(rows, key));
    console.table(categories(rows, key));
  }
  console.table(operationCounts(rows, arm));
  if (rows.every((r) => r.tokens)) console.table(byBuild(rows));
  const builds = [...new Set(rows.map((r) => r.build).filter(Boolean))].sort((a) => (a === 'old' ? -1 : 1));
  if (builds.length === 2) console.table(paired(rows, ...builds));
}

if (process.argv[1] === import.meta.filename) summarize(JSON.parse(fs.readFileSync(process.argv[2], 'utf8')));
