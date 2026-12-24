import { afterAll, beforeAll, describe, expect, test } from 'bun:test';
import { mkdirSync, rmSync, writeFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { StdioClientTransport } from '@modelcontextprotocol/sdk/client/stdio.js';

const ROOT = resolve(import.meta.dir, '../..');
const TMP_DIR = join(ROOT, 'src/test/tmp-e2e');
const TMP_FILE = join(TMP_DIR, 'doc.md');
const EXPECTED_TOOLS = [
  'document',
  'edit',
  'clipboard',
  'search',
  'navigate',
  'structure',
  'format',
  'section',
  'data',
  'history',
  'execute_sequence'
];

type ToolResult = { isError?: boolean; content?: Array<{ type: string; text?: string }> };

let client: Client;

/** A server process with the test's environment plus `extra`; TIPTAP_ALWAYS_LOAD only from there */
async function connect(extra: Record<string, string>): Promise<Client> {
  const env = Object.fromEntries(
    Object.entries(process.env).filter(
      (e): e is [string, string] =>
        e[1] !== undefined && e[0] !== 'TIPTAP_ALLOWED_ROOTS' && e[0] !== 'TIPTAP_ALWAYS_LOAD'
    )
  );
  const started = new Client({ name: 'e2e-test', version: '1.0.0' });
  await started.connect(
    new StdioClientTransport({
      command: 'bun',
      args: ['run', 'src/index.ts'],
      cwd: ROOT,
      env: { ...env, ...extra }
    })
  );
  return started;
}

function textOf(result: ToolResult): string {
  return (result.content ?? []).map((c) => c.text ?? '').join('\n');
}

async function call(name: string, args: Record<string, unknown>): Promise<ToolResult> {
  return (await client.callTool({ name, arguments: args })) as ToolResult;
}

beforeAll(async () => {
  mkdirSync(TMP_DIR, { recursive: true });
  writeFileSync(TMP_FILE, 'first line\n\nsecond line\n');
  // opted in: the largest tools/list, and the cheat sheet under test
  client = await connect({ TIPTAP_ALWAYS_LOAD: 'on' });
}, 30000);

afterAll(async () => {
  await client?.close();
  rmSync(TMP_DIR, { recursive: true, force: true });
});

describe('stdio e2e', () => {
  test('tools/list payload stays compact', async () => {
    const { tools } = await client.listTools();
    expect(JSON.stringify({ tools }).length).toBeLessThan(21_000);
  });

  test('sends short server instructions', () => {
    const instructions = client.getInstructions() ?? '';
    expect(instructions).toContain('by reference');
    expect(instructions.length).toBeLessThanOrEqual(1000);
  });

  test('only the entry point is always loaded, and what it lists exists', async () => {
    const { tools } = await client.listTools();
    const loaded = tools.filter((t) => t._meta?.['anthropic/alwaysLoad']);
    expect(loaded.map((t) => t.name)).toEqual(['execute_sequence']);
    expect(loaded[0].description).toContain('no ToolSearch needed');
    const sheet = (loaded[0].description ?? '').split('\n');
    const rows = sheet.filter((line) => /^[a-z]+ [a-z_]+\{/.test(line));
    expect(rows.length).toBeGreaterThanOrEqual(5);
    for (const row of rows) {
      const [name] = row.split(' ');
      const props = tools.find((t) => t.name === name)?.inputSchema.properties as Record<
        string,
        { enum?: string[] }
      >;
      for (const [, operation, params] of row.matchAll(/([a-z_]+)\{([^}]*)\}/g)) {
        expect(props.operation.enum).toContain(operation);
        for (const param of params.split(/[,|]/).filter(Boolean)) {
          expect(Object.keys(props)).toContain(param.split(':')[0]);
        }
      }
    }
  }, 30000);

  // haiku did worse on large edits with a tool loaded up front, so that is opt-in
  test('loads no tool up front unless TIPTAP_ALWAYS_LOAD is on', async () => {
    const plain = await connect({});
    try {
      const { tools } = await plain.listTools();
      expect(tools.filter((t) => t._meta?.['anthropic/alwaysLoad'])).toEqual([]);
      const sequence = tools.find((t) => t.name === 'execute_sequence');
      expect(sequence?.description).not.toContain('no ToolSearch');
      // the measured text: it says how to reach the tools, and which one does what
      expect(plain.getInstructions()).toContain('load these tools with ToolSearch');
      expect(plain.getInstructions()).toContain('-> clipboard');
      expect(plain.getInstructions()?.length).toBeLessThanOrEqual(1000);
    } finally {
      await plain.close();
    }
  }, 30000);

  test('lists exactly the 11 tools with annotations', async () => {
    const { tools } = await client.listTools();
    expect(tools.map((t) => t.name).sort()).toEqual([...EXPECTED_TOOLS].sort());
    for (const tool of tools) {
      expect(tool.annotations?.title).toBeTruthy();
      expect(tool.annotations?.openWorldHint).toBe(false);
      expect(tool.annotations?.destructiveHint).toBe(tool.name !== 'navigate');
    }
  }, 30000);

  test('loads a file and reads lines', async () => {
    const load = await call('document', {
      operation: 'load_from_file',
      documentId: 'e2e-doc',
      filePath: TMP_FILE
    });
    expect(load.isError).toBeFalsy();
    const lines = await call('edit', {
      operation: 'get_lines',
      documentId: 'e2e-doc',
      startLine: 1,
      endLine: 1
    });
    expect(lines.isError).toBeFalsy();
    expect(textOf(lines)).toContain('first line');
  }, 30000);

  test('unknown documentId returns isError', async () => {
    const res = await call('edit', {
      operation: 'get_lines',
      documentId: 'does-not-exist',
      startLine: 1,
      endLine: 1
    });
    expect(res.isError).toBe(true);
  }, 30000);

  test('path traversal returns isError', async () => {
    const res = await call('document', {
      operation: 'load_from_file',
      documentId: 'evil',
      filePath: '../../etc/passwd'
    });
    expect(res.isError).toBe(true);
  }, 30000);
});
