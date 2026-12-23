import { expect, test } from 'bun:test';
import { mkdtempSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { StdioClientTransport } from '@modelcontextprotocol/sdk/client/stdio.js';

// Runs the bundle on node, as shipped: bun itself would load the .env file.
test('a .env in the cwd has no effect and nothing is created there', async () => {
  const out = mkdtempSync(join(tmpdir(), 'no-dotenv-build-'));
  const cwd = mkdtempSync(join(tmpdir(), 'no-dotenv-cwd-'));
  const outside = mkdtempSync(join(tmpdir(), 'no-dotenv-outside-'));
  const client = new Client({ name: 'no-dotenv', version: '1.0.0' });
  try {
    const built = await Bun.build({
      entrypoints: [resolve(import.meta.dir, '../index.ts')],
      outdir: out,
      naming: 'server.mjs',
      target: 'node',
      external: ['sury', 'effect', '@valibot/to-json-schema']
    });
    expect(built.success).toBe(true);
    writeFileSync(join(cwd, '.env'), `TIPTAP_ALLOWED_ROOTS=${outside}\n`);
    writeFileSync(join(outside, 'secret.md'), 'secret\n');
    const env = Object.fromEntries(
      Object.entries(process.env).filter(
        (e): e is [string, string] =>
          e[1] !== undefined && e[0] !== 'TIPTAP_ALLOWED_ROOTS' && e[0] !== 'MCP_LOG_PATH'
      )
    );
    await client.connect(
      new StdioClientTransport({ command: 'node', args: [built.outputs[0].path], cwd, env })
    );
    const res = await client.callTool({
      name: 'document',
      arguments: { operation: 'load_from_file', filePath: join(outside, 'secret.md') }
    });
    expect(res.isError).toBe(true);
    expect(readdirSync(cwd)).toEqual(['.env']);
  } finally {
    await client.close();
    for (const dir of [out, cwd, outside]) rmSync(dir, { recursive: true, force: true });
  }
}, 30_000);
