// node scripts/eval/rc/sum.mjs <outdir>/results.json  -> one row per cell, then per arm
import fs from 'node:fs';

function group(rows, key) {
  const g = {};
  for (const r of rows) {
    const s = (g[key(r)] ??= { n: 0, exact: 0, blank: 0, fail: 0, usd: 0, out: 0, calls: 0, errors: 0, prefixXturns: 0, toolset: {} });
    s.n++;
    s[r.grade === 'blank-lines' ? 'blank' : r.grade]++;
    s.usd += r.cost ?? 0;
    s.out += r.out ?? 0;
    s.calls += r.calls;
    s.errors += r.errors;
    s.prefixXturns += r.prefix * (r.turns ?? 0);
    s.toolset[r.toolset] = (s.toolset[r.toolset] ?? 0) + 1;
  }
  // usd, out, calls, errors and prefixXturns are means per run
  for (const s of Object.values(g)) {
    for (const k of ['out', 'calls', 'errors', 'prefixXturns']) s[k] = Math.round((s[k] / s.n) * 10) / 10;
    s.usd = Number((s.usd / s.n).toFixed(4));
    s.toolset = Object.entries(s.toolset).map(([k, v]) => `${k}:${v}`).join(' ');
  }
  return g;
}

export function summarize(rows) {
  console.table(group(rows, (r) => `${r.size} ${r.arm} ${r.model} ${r.task}`));
  console.table(group(rows, (r) => `${r.size} ${r.arm} ${r.model}`));
}

if (process.argv[1] === import.meta.filename) summarize(JSON.parse(fs.readFileSync(process.argv[2], 'utf8')));
