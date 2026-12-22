import { describe, test, expect } from 'bun:test';
import { runBench, sessionTotals } from '../../scripts/eval/bench';

describe('token bench (small fixture)', () => {
  test('every task reaches its golden and the server uses fewer tokens', async () => {
    const rows = await runBench(['small']);
    expect(rows.length).toBeGreaterThanOrEqual(10);
    for (const row of rows) {
      expect(row.correct, row.task).toBe(true);
      expect(row.srvOut + row.srvIn, row.task).toBeLessThan(row.baseOut + row.baseIn);
      expect(row.baseReadIn, row.task).toBeGreaterThan(0);
    }
  });

  test('session totals order naive above cached', async () => {
    const rows = await runBench(['small']);
    const s = sessionTotals(rows, { fileTokens: 2000, outlineTokens: 200, listTokens: 4000 });
    expect(s.naive).toBeGreaterThan(s.cached);
    expect(s.cachedEvicted).toBeGreaterThan(s.cached);
  });
});
