import { describe, test, expect } from 'bun:test';
import { BOUND_NOTE, markdownTable, runBench, sessionTotals } from '../../scripts/eval/bench';

describe('token bench (small fixture)', () => {
  test('every task reaches its golden and calls carry their overhead', async () => {
    const rows = await runBench(['small']);
    expect(rows.length).toBeGreaterThanOrEqual(10);
    for (const row of rows) {
      expect(row.correct, row.task).toBe(true);
      expect(row.srvOut, row.task).toBeGreaterThan(row.srvTrips * 90);
      expect(row.baseOut, row.task).toBeGreaterThan(row.baseTrips * 90);
      // load + at least one operation
      expect(row.srvTrips, row.task).toBeGreaterThanOrEqual(2);
      expect(row.baseReadIn, row.task).toBeGreaterThan(0);
    }
  });

  test('the table says that it leaves out locate and verify calls', async () => {
    expect(markdownTable(await runBench(['small']))).toEndWith(BOUND_NOTE);
  });

  test('session totals order naive above cached', async () => {
    const rows = await runBench(['small']);
    const s = sessionTotals(rows, { fileTokens: 2000, outlineTokens: 200, listTokens: 4000 });
    expect(s.naive).toBeGreaterThan(s.cached);
    expect(s.cachedEvicted).toBeGreaterThan(s.cached);
  });
});
