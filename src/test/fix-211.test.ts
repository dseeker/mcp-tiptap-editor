import { afterEach, beforeEach, describe, expect, test } from 'bun:test';
import { mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync } from 'fs';
import { tmpdir } from 'os';
import { delimiter, join, resolve } from 'path';
import { PROMPTS } from '../prompts';
import { tiptapClient } from '../tiptap/client';
import { documentTool } from '../tools/document';
import { editTool } from '../tools/edit';
import { wrapHandler } from '../tools/index';
import { navigateTool } from '../tools/navigate';
import { sequenceTool } from '../tools/sequence';

type Result = { content: Array<{ text: string }> };
type Tool = { handler: (args: never) => Promise<unknown> };

const call = async (tool: Tool, args: Record<string, unknown>): Promise<string> =>
  ((await wrapHandler(tool.handler)(args)) as Result).content[0].text;

const closeAll = () =>
  tiptapClient.listDocuments().forEach((id) => tiptapClient.deleteDocument(id));

describe('listed paths open as printed', () => {
  const saved = process.env.TIPTAP_ALLOWED_ROOTS;
  let outside: string;
  let inside: string;

  beforeEach(() => {
    outside = realpathSync(mkdtempSync(join(tmpdir(), 'roots-out-')));
    inside = realpathSync(mkdtempSync(join(process.cwd(), 'src', 'test', 'roots-in-')));
    mkdirSync(join(outside, 'sub'));
    writeFileSync(join(outside, 'sub', 'far.md'), 'far');
    writeFileSync(join(inside, 'near.md'), 'near');
    process.env.TIPTAP_ALLOWED_ROOTS = [outside, inside].join(delimiter);
  });

  afterEach(() => {
    closeAll();
    if (saved === undefined) delete process.env.TIPTAP_ALLOWED_ROOTS;
    else process.env.TIPTAP_ALLOWED_ROOTS = saved;
    rmSync(outside, { recursive: true, force: true });
    rmSync(inside, { recursive: true, force: true });
  });

  const listed = async () =>
    (await call(documentTool, { operation: 'list_files' })).split('\n').sort();

  test('every listed path loads and saves, across multiple roots', async () => {
    const paths = await listed();
    expect(paths.map((p) => resolve(p)).sort()).toEqual(
      [join(inside, 'near.md'), join(outside, 'sub', 'far.md')].sort()
    );
    for (const [i, filePath] of paths.entries()) {
      const documentId = `d${i}`;
      await call(documentTool, { operation: 'load_from_file', documentId, filePath });
      await call(documentTool, {
        operation: 'save_to_file',
        documentId,
        filePath,
        overwrite: true
      });
      expect(['near', 'far']).toContain(readFileSync(filePath, 'utf-8'));
    }
  });

  test('overlapping roots do not spend the 50-file cap on duplicates', async () => {
    for (let i = 0; i < 30; i++) writeFileSync(join(outside, 'sub', `n${i}.md`), 'n');
    process.env.TIPTAP_ALLOWED_ROOTS = [join(outside, 'sub'), outside, inside].join(delimiter);
    expect((await listed()).length).toBe(32);
  });

  test('the "Files here:" hint prints paths that load', async () => {
    const error = await call(documentTool, {
      operation: 'load_from_file',
      filePath: join(outside, 'missing.md')
    }).catch((e: Error) => e.message);
    const hinted = String(error).split('Files here: ')[1].split(', ');
    expect(hinted.length).toBe(2);
    for (const [i, filePath] of hinted.entries()) {
      await call(documentTool, { operation: 'load_from_file', documentId: `h${i}`, filePath });
    }
  });
});

describe('expect, revision and case defaults', () => {
  const ID = 'fix211';
  const edit = (args: Record<string, unknown>) => call(editTool, { documentId: ID, ...args });
  const text = () => tiptapClient.getContent(ID, 'text');

  beforeEach(() => tiptapClient.createDocument(ID, '# T\nfoo Foo'));
  afterEach(closeAll);

  const stale = { operation: 'insert_text', position: { line: 1, column: 1 }, text: 'x' };

  test.each([
    [{ rev: 7 }, `changes sinceRev:7 or re-read) before retrying with expect.rev=0`],
    [{ text: 'absent' }, 're-read) before retrying']
  ])('a failed expect %j says to check what changed', async (expected, advice) => {
    await expect(edit({ ...stale, expect: expected })).rejects.toThrow(advice);
    const step = { tool: 'edit', operation: 'delete_lines', expect: expected };
    await expect(
      call(sequenceTool, {
        documentId: ID,
        operations: [{ ...step, params: { startLine: 1, endLine: 1 } }]
      })
    ).rejects.toThrow(advice);
  });

  test.each([true, false])(
    'a later step expect failure promises nothing about earlier steps (atomic %p)',
    async (atomic) => {
      const step = { tool: 'edit', operation: 'insert_text', params: stale };
      const error = await call(sequenceTool, {
        documentId: ID,
        atomic,
        operations: [step, { ...step, expect: { rev: 0 } }]
      }).catch((e: Error) => e.message);
      expect(error).toContain('expect failed at step 2: document is at rev 1, expected 0');
      expect(error).toContain('retrying with the current rev');
      expect(error).not.toContain('Nothing applied');
      expect(error).not.toContain('expect.rev=');
    }
  );

  test('create, load-free reads, outline and get_info report the revision', async () => {
    const doc = (operation: string, documentId = ID) =>
      call(documentTool, { operation, documentId });
    await edit(stale);
    expect(await doc('read')).toEndWith('\n[rev 1]');
    expect(await doc('get_info')).toContain('Revision: 1');
    expect(await call(navigateTool, { operation: 'outline', documentId: ID })).toContain(', rev 1');
    expect(await doc('create', 'fresh')).toContain('[rev 0]');
  });

  test('load_from_file reports the revision', async () => {
    const dir = mkdtempSync(join(process.cwd(), 'src', 'test', 'rev-load-'));
    try {
      writeFileSync(join(dir, 'a.md'), 'a');
      const out = await call(documentTool, {
        operation: 'load_from_file',
        filePath: join(dir, 'a.md')
      });
      expect(out).toContain('[rev 0]');
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  test('replace_all and bulk match case by default', async () => {
    await edit({ operation: 'replace_all', searchText: 'foo', replaceText: 'a' });
    expect(text()).toBe('# T\na Foo');
    await edit({ operation: 'bulk', pattern: 'foo', replacement: 'b', dryRun: false });
    expect(text()).toBe('# T\na Foo');
    await edit({
      operation: 'bulk',
      pattern: 'foo',
      replacement: 'b',
      dryRun: false,
      caseSensitive: false
    });
    expect(text()).toBe('# T\na b');
  });

  test.each([
    ['replace_all', { searchText: 'foo', replaceText: 'a' }],
    ['bulk', { pattern: 'foo', replacement: 'a', dryRun: false }]
  ])('execute_sequence %s follows the same default', async (operation, params) => {
    await call(sequenceTool, {
      documentId: ID,
      operations: [{ tool: 'edit', operation, params }]
    });
    expect(text()).toBe('# T\na Foo');
  });

  test('the bulk-rename prompt states the default', () => {
    const prompt = PROMPTS.find((p) => p.name === 'bulk-rename')!;
    expect(prompt.render({ documentId: ID, from: 'a', to: 'b' })).toContain('matches case exactly');
  });
});
