import { afterEach, beforeEach, describe, expect, test } from 'bun:test';
import {
  mkdirSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  symlinkSync,
  unlinkSync,
  writeFileSync
} from 'fs';
import { join, relative } from 'path';
import { z } from 'zod';
import { tiptapClient } from '../tiptap/client.js';
import { toolRegistry, wrapHandler } from '../tools/index.js';

type Result = { content: Array<{ text: string }> };
async function call(name: string, args: Record<string, unknown>): Promise<string> {
  const tool = toolRegistry[name];
  const run = wrapHandler(tool.handler, tool.confirmation);
  return ((await run(args)) as Result).content.map((c) => c.text).join('\n');
}
const DOC =
  '# Intro\nteh cat\nl3\n\n# Outro\nbye\n\n| a | b |\n|---|---|\n| 1 | 2 |\n\n- [ ] one\n- [ ] two\n';
let dir: string;
let rel: (name: string) => string;
const read = (name: string) => readFileSync(join(dir, name), 'utf8');
const write = (name: string, text: string) => writeFileSync(join(dir, name), text);
const insert = (documentId: string, text: string) =>
  call('edit', { operation: 'insert_lines', documentId, line: 1, lines: [text] });

beforeEach(() => {
  dir = mkdtempSync(join(process.cwd(), 'src/test/tmp-strict-'));
  rel = (name) => relative(process.cwd(), join(dir, name));
  write('a.md', DOC);
});
afterEach(() => {
  tiptapClient.listDocuments().forEach((d) => tiptapClient.deleteDocument(d));
  rmSync(dir, { recursive: true, force: true });
});

describe('unknown nested keys are refused by the schema', () => {
  const parses = (tool: string, args: Record<string, unknown>) =>
    (toolRegistry[tool].inputSchema as z.AnyZodObject).safeParse(args).success;
  const at = { line: 1, column: 1 };

  test('positions, ranges, patches and step expect', () => {
    for (const tool of ['edit', 'clipboard', 'format', 'navigate']) {
      const operation = (toolRegistry[tool].inputSchema as z.AnyZodObject).shape.operation
        .options[0];
      const base = { documentId: 'd', operation };
      expect(parses(tool, { ...base, range: { from: at, to: at } })).toBe(true);
      expect(parses(tool, { ...base, range: { from: at, to: at, endLine: 4 } })).toBe(false);
      if (tool !== 'format') {
        expect(parses(tool, { ...base, position: { ...at, offset: 5 } })).toBe(false);
      }
    }
    const patch = (value: unknown) =>
      parses('document', { documentId: 'd', operation: 'apply_patch', patch: value });
    const del = { type: 'delete', line: 2 };
    expect(patch({ operations: [del] })).toBe(true);
    expect(patch({ operations: [{ ...del, endLine: 4 }] })).toBe(false);
    expect(patch({ operations: [del], dryRun: true })).toBe(false);
    const step = { tool: 'edit', operation: 'get_lines', expect: { hash: 'x' } };
    expect(parses('execute_sequence', { documentId: 'd', operations: [step] })).toBe(false);
  });

  test('a sequence step refuses them before anything runs', async () => {
    const step = (params: Record<string, unknown>, tool = 'edit', operation = 'delete_lines') =>
      call('execute_sequence', {
        documentId: rel('a.md'),
        operations: [{ tool, operation, params }]
      });
    await expect(
      step(
        { patch: { operations: [{ type: 'delete', line: 2, endLine: 4 }] } },
        'document',
        'apply_patch'
      )
    ).rejects.toThrow(/patch/);
    await expect(step({ startLine: 2, endLine: 2, operation: 'get_lines' })).rejects.toThrow(
      /on the step only/
    );
    await expect(
      call('execute_sequence', { documentId: rel('a.md'), operation: 'bogus', operations: [] })
    ).rejects.toThrow('execute_sequence does not use: operation');
    expect(read('a.md')).toBe(DOC);
  });
});

describe('conflicting or surplus params', () => {
  const cases: Array<[string, string, Record<string, unknown>, RegExp]> = [
    [
      'before and after',
      'section',
      { operation: 'move', path: 'Outro', before: 'Intro', after: 'Intro' },
      /only one of/
    ],
    [
      'item and text',
      'data',
      { operation: 'list_toggle_task', item: 1, text: 'two' },
      /item or text/
    ],
    [
      'line and nth',
      'data',
      { operation: 'set_cell', line: 9, nth: 7, row: 1, col: 'a', value: 'z' },
      /line or nth/
    ],
    [
      'too many values',
      'data',
      { operation: 'add_row', values: ['x', 'y', 'z'] },
      /3 values for 2 columns/
    ]
  ];
  test.each(cases)('%s', async (_label, tool, args, message) => {
    await expect(call(tool, { documentId: rel('a.md'), ...args })).rejects.toThrow(message);
    expect(read('a.md')).toBe(DOC);
  });
});

describe('paths and ids', () => {
  test('a file opened by path does not answer to its bare name', async () => {
    mkdirSync(join(dir, 'sub'));
    write('sub/zz-only.md', 'docs\n');
    await insert(rel('sub/zz-only.md'), 'E1');
    await expect(insert('zz-only.md', 'MEANT-ROOT')).rejects.toThrow(/not found/);
    expect(read('sub/zz-only.md')).toBe('E1\ndocs\n');
  });

  test('a file that comes back is reloaded and saved again', async () => {
    const id = rel('a.md');
    await insert(id, 'E1');
    unlinkSync(join(dir, 'a.md'));
    expect(await insert(id, 'E2')).toContain('no longer exists');
    expect(await insert(id, 'E3')).toContain('[not saved:');
    expect(await call('document', { operation: 'read', documentId: id })).not.toContain(
      'not saved'
    );
    write('a.md', 'restored\n');
    expect(await insert(id, 'E4')).toContain('is back');
    expect(read('a.md')).toBe('E4\nrestored\n');
  });

  test('a save_to_file target is the same document', async () => {
    await call('document', { operation: 'create', documentId: 's', content: 'one' });
    await call('document', { operation: 'save_to_file', documentId: 's', filePath: rel('o.md') });
    await insert(rel('o.md'), 'E1');
    expect(tiptapClient.listDocuments()).toEqual(['s']);
    expect(read('o.md')).toBe('E1\none');
  });

  test('an implicit open does not follow a symlink past the allowlist', async () => {
    write('.env', 'SECRET=1\n');
    symlinkSync(join(dir, '.env'), join(dir, 'x.md'));
    await expect(call('document', { operation: 'read', documentId: rel('x.md') })).rejects.toThrow(
      /not found/
    );
  });

  test('create says when its id is also an existing file', async () => {
    const result = await call('document', { operation: 'create', documentId: rel('a.md') });
    expect(result).toContain('never saved to it');
  });
});
