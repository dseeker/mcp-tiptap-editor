import { describe, test, expect } from 'bun:test';
import { runBench } from '../../scripts/eval/bench';

describe('token bench (small fixture)', () => {
  test('every task reaches its golden and the server uses fewer tokens', async () => {
    const rows = await runBench(['small']);
    expect(rows.length).toBeGreaterThanOrEqual(10);
    for (const row of rows) {
      expect(row.correct, row.task).toBe(true);
      expect(row.srvOut + row.srvIn, row.task).toBeLessThan(row.baseOut + row.baseIn);
    }
  });
});
