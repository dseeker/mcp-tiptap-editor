import { describe, test, expect } from 'bun:test';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { StdioClientTransport } from '@modelcontextprotocol/sdk/client/stdio.js';
import path from 'node:path';
import { toolError } from '../utils/error-message';

const ENTRY = path.join(import.meta.dirname, '../index.ts');

async function session<T>(run: (call: typeof callTool) => Promise<T>): Promise<T> {
  const client = new Client({ name: 'error-format', version: '1.0.0' });
  await client.connect(new StdioClientTransport({ command: 'bun', args: [ENTRY] }));
  try {
    return await run((name, args) => callTool(name, args, client));
  } finally {
    await client.close();
  }
}

async function callTool(name: string, args: Record<string, unknown>, client?: Client) {
  const result = await client!.callTool({ name, arguments: args });
  const content = result.content as Array<{ text: string }>;
  return { isError: result.isError === true, text: content[0].text };
}

const createDoc = { documentId: 'd', operation: 'create', content: 'a\nb' };

describe('one error format', () => {
  test('names the call once and leaves a formatted message alone', () => {
    expect(toolError('edit.bulk', 'edit.bulk requires: x')).toBe('Error in edit.bulk: requires: x');
    expect(toolError('edit.bulk', 'Error in edit.bulk: nope')).toBe('Error in edit.bulk: nope');
    expect(toolError('execute_sequence', 'Error in edit.bulk: nope')).toBe(
      'Error in edit.bulk: nope'
    );
  });

  test('a schema violation is a tool result that lists the accepted params', async () => {
    await session(async (call) => {
      await call('document', createDoc);
      const wrong = await call('edit', { documentId: 'd', operation: 'replace_unique', find: 5 });
      expect(wrong.isError).toBe(true);
      expect(wrong.text).toStartWith('Error in edit.replace_unique: find: ');
      expect(wrong.text).toMatch(/\(accepts: find, with, .*expect\); nothing applied$/);

      const unknown = await call('edit', { documentId: 'd', operation: 'frobnicate' });
      expect(unknown.isError).toBe(true);
      expect(unknown.text).toStartWith('Error in edit.frobnicate: operation: ');
      expect(unknown.text).toContain('replace_unique');
      expect(unknown.text).toContain('(accepts: documentId, operation, ');

      const steps = await call('execute_sequence', { documentId: 'd' });
      expect(steps.text).toStartWith('Error in execute_sequence: operations: ');
      expect(steps.text).toContain('(accepts: documentId, operations, mode, atomic, expect)');
    });
  });

  test('every other failure starts the same way', async () => {
    await session(async (call) => {
      await call('document', createDoc);
      const id = { documentId: 'd' };
      const failures: Array<[string, Record<string, unknown>, string]> = [
        [
          'edit',
          { ...id, operation: 'get_lines', witin: 'x' },
          'Error in edit.get_lines: does not use: witin (accepts: '
        ],
        ['data', { ...id, operation: 'table_get' }, 'Error in data.table_get: '],
        ['section', { ...id, operation: 'get' }, 'Error in section.get: requires: path'],
        [
          'edit',
          { ...id, operation: 'get_lines', startLine: 1, endLine: 1, expect: { rev: 99 } },
          'Error in edit.get_lines: expect failed: document is at rev '
        ],
        [
          'execute_sequence',
          { ...id, operations: [{ tool: 'data', operation: 'table_get' }] },
          'Error in execute_sequence: Sequence aborted at step 1: Error in data.table_get: '
        ]
      ];
      for (const [name, args, start] of failures) {
        const failed = await call(name, args);
        expect(failed.isError).toBe(true);
        expect(failed.text).toStartWith(start);
      }
    });
  });
});
