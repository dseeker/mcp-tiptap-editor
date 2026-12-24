import { afterEach, beforeEach, describe, expect, test } from 'bun:test';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'fs';
import { join, relative } from 'path';
import { tiptapClient } from '../tiptap/client.js';
import { toolRegistry, wrapHandler } from '../tools/index.js';

const ORIGINAL = '# A\none\n\n# B\ntwo\n';
let dir: string;
let file: string;
let id: string;

type Result = { content: Array<{ text: string }> };
async function call(name: string, args: Record<string, unknown>): Promise<string> {
  const tool = toolRegistry[name];
  const run = wrapHandler(tool.handler, tool.confirmation);
  return ((await run(args)) as Result).content.map((c) => c.text).join('\n');
}
const bytes = (path = file) => readFileSync(path, 'utf8');
const move = () => ({ operation: 'move', documentId: id, path: 'B', before: 'A' });

beforeEach(() => {
  dir = mkdtempSync(join(process.cwd(), 'src/test/tmp-open-'));
  file = join(dir, 'a.md');
  id = relative(process.cwd(), file);
  writeFileSync(file, ORIGINAL);
});
afterEach(() => {
  tiptapClient.listDocuments().forEach((d) => tiptapClient.deleteDocument(d));
  rmSync(dir, { recursive: true, force: true });
});

describe('open by path on first use', () => {
  test('an edit as the first call opens the file and saves it', async () => {
    const result = await call('section', move());
    expect(result).toContain(`[opened "${id}"; auto-saved after each edit]`);
    expect(bytes().indexOf('# B')).toBeLessThan(bytes().indexOf('# A'));
  });

  test('section.delete opens the file, and later rereads it when it changed on disk', async () => {
    const drop = (path: string) => call('section', { operation: 'delete', documentId: id, path });
    expect(await drop('A')).toContain('opened');
    expect(bytes()).toBe('# B\ntwo\n');
    writeFileSync(file, '# B\ntwo\n\n# C\nkept\n');
    await drop('B');
    expect(bytes()).toBe('# C\nkept\n');
  });

  test('document.delete reads no file', async () => {
    await expect(call('document', { operation: 'delete', documentId: id })).rejects.toThrow();
    expect(bytes()).toBe(ORIGINAL);
  });

  test('a sequence and a cross-document target open too', async () => {
    const other = join(dir, 'b.md');
    writeFileSync(other, '# C\nthree\n');
    await call('execute_sequence', {
      documentId: id,
      operations: [
        {
          tool: 'section',
          operation: 'move',
          params: { path: 'B', toDocumentId: relative(process.cwd(), other), atEnd: true }
        }
      ]
    });
    expect(bytes()).not.toContain('two');
    expect(bytes(other)).toContain('two');
  });

  test('another spelling of an open file uses the document that holds it', async () => {
    await call('document', { operation: 'load_from_file', filePath: file });
    await call('section', move());
    expect(tiptapClient.listDocuments()).toEqual(['a']);
  });

  test('a file name that also belongs to a document from elsewhere is refused', async () => {
    mkdirSync(join(dir, 'sub'));
    const nested = join(dir, 'sub', 'package.json');
    writeFileSync(nested, '{}');
    await call('document', { operation: 'load_from_file', filePath: nested });
    await expect(
      call('document', { operation: 'read', documentId: 'package.json' })
    ).rejects.toThrow(/also the file name of "package"/);
  });

  test('a mistyped path creates nothing', async () => {
    const typo = id.replace('a.md', 'aa.md');
    await expect(call('section', { ...move(), documentId: typo })).rejects.toThrow(/not found/);
    expect(existsSync(join(dir, 'aa.md'))).toBe(false);
    expect(tiptapClient.listDocuments()).toEqual([]);
  });

  test('roots, .git, extensions and size limits hold as in load_from_file', async () => {
    const read = (documentId: string) => call('document', { operation: 'read', documentId });
    await expect(read('../outside.md')).rejects.toThrow(/outside the allowed roots/);
    await expect(read('.git/x.md')).rejects.toThrow(/inside \.git/);
    writeFileSync(join(dir, 'c.ts'), 'x');
    await expect(read(id.replace('a.md', 'c.ts'))).rejects.toThrow(/not found/);
    const previous = process.env.TIPTAP_MAX_DOCUMENT_BYTES;
    process.env.TIPTAP_MAX_DOCUMENT_BYTES = '5';
    try {
      await expect(read(id)).rejects.toThrow(/Cannot open .*byte limit/);
    } finally {
      if (previous === undefined) delete process.env.TIPTAP_MAX_DOCUMENT_BYTES;
      else process.env.TIPTAP_MAX_DOCUMENT_BYTES = previous;
    }
  });

  test('create with a path does not read the file', async () => {
    await call('document', { operation: 'create', documentId: id, content: 'fresh' });
    expect(bytes()).toBe(ORIGINAL);
    expect(tiptapClient.getContent(id, 'text')).toBe('fresh');
  });
});

describe('no save step', () => {
  const save = () =>
    call('document', { operation: 'save_to_file', documentId: 'a', filePath: file });
  const load = () => call('document', { operation: 'load_from_file', filePath: file });

  test('load says so, and saving the bound unchanged file needs no overwrite', async () => {
    expect(await load()).toContain('; auto-saved after each edit');
    expect(await save()).toContain('already saved');
  });

  test('the changed-on-disk guard still applies', async () => {
    await load();
    writeFileSync(file, 'changed elsewhere\n');
    await expect(save()).rejects.toThrow(/changed on disk/);
    expect(bytes()).toBe('changed elsewhere\n');
  });
});
