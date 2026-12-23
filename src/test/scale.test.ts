import { afterAll, beforeAll, describe, expect, test } from 'bun:test';
import { spawnSync } from 'node:child_process';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';

// Every mutating operation over the whole document, on node as shipped, in a 512 MB heap.
type Result = { name: string; ms: number; error?: string };

const out = mkdtempSync(join(tmpdir(), 'scale-build-'));
let driver = '';

beforeAll(async () => {
  const built = await Bun.build({
    entrypoints: [resolve(import.meta.dir, 'fixtures/scale-driver.ts')],
    outdir: out,
    naming: 'driver.mjs',
    target: 'node',
    external: ['sury', 'effect', '@valibot/to-json-schema']
  });
  expect(built.success).toBe(true);
  driver = built.outputs[0].path;
}, 30_000);
afterAll(() => rmSync(out, { recursive: true, force: true }));

function run(lines: number, limitMs: number) {
  const child = spawnSync('node', ['--max-old-space-size=512', driver, String(lines)], {
    encoding: 'utf8',
    env: { ...process.env, MCP_LOG_LEVEL: 'error' },
    maxBuffer: 16 * 1024 * 1024,
    timeout: 240_000
  });
  const records = child.stdout
    .split('\n')
    .filter(Boolean)
    .map((line) => JSON.parse(line) as Result & { start?: string });
  const results = records.filter((r) => !r.start);
  if (process.env.SCALE_REPORT) process.stderr.write(child.stdout);
  // a dead process is reported with the operation it was running
  expect({ status: child.status, running: records.at(-1)?.start }).toEqual({
    status: 0,
    running: undefined
  });
  expect(results.length).toBeGreaterThanOrEqual(67);
  expect(results.filter((r) => r.error || r.ms > limitMs)).toEqual([]);
}

describe('scale gate', () => {
  test('40k lines: every mutating operation stays under 2 s', () => run(40_000, 2000), 250_000);
  test('4k lines: every mutating operation stays under 250 ms', () => run(4000, 250), 250_000);
});
