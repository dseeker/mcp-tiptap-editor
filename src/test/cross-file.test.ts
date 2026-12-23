import { afterEach, beforeEach, describe, expect, test } from 'bun:test';
import { existsSync, mkdtempSync, readFileSync, rmSync, symlinkSync, writeFileSync } from 'fs';
import { join, relative } from 'path';
import { tiptapClient } from '../tiptap/client.js';
import { toolRegistry, wrapHandler } from '../tools/index.js';

const SOURCE = '# A\none\n\n# B\ntwo\n';
let dir: string;

type Result = { content: Array<{ text: string }> };
async function call(name: string, args: Record<string, unknown>): Promise<string> {
  const tool = toolRegistry[name];
  const run = wrapHandler(tool.handler, tool.confirmation);
  return ((await run(args)) as Result).content.map((c) => c.text).join('\n');
}
const id = (name: string) => relative(process.cwd(), join(dir, name));
const read = (name: string) => readFileSync(join(dir, name), 'utf8');
const write = (name: string, text: string) => writeFileSync(join(dir, name), text);
const lines = (extra: Record<string, unknown>) => ({
  operation: 'move_lines',
  documentId: id('a.md'),
  startLine: 4,
  endLine: 5,
  targetLine: 1,
  ...extra
});
const duplicate = (to: string) => ({
  operation: 'duplicate',
  documentId: id('a.md'),
  path: 'B',
  toDocumentId: to
});

beforeEach(() => {
  dir = mkdtempSync(join(process.cwd(), 'src/test/tmp-cross-'));
  write('a.md', SOURCE);
});
afterEach(() => {
  delete process.env.TIPTAP_ALLOWED_EXTENSIONS;
  tiptapClient.listDocuments().forEach((d) => tiptapClient.deleteDocument(d));
  rmSync(dir, { recursive: true, force: true });
});

describe('cross-file in one call', () => {
  test('duplicate creates the missing file and leaves the source', async () => {
    const out = await call('section', duplicate(id('notes.md')));
    expect(out).toContain(`[created file "${id('notes.md')}"; auto-saved after each edit]`);
    expect(read('notes.md')).toBe('# B\ntwo\n');
    expect(read('a.md')).toBe(SOURCE);
  });

  test('move_lines moves and copies across files', async () => {
    await call('edit', lines({ toDocumentId: id('new.md'), copy: true }));
    expect(read('new.md')).toBe('# B\ntwo\n');
    expect(read('a.md')).toBe(SOURCE);
    await call('edit', lines({ toDocumentId: id('new.md'), targetLine: 3 }));
    expect(read('new.md')).toBe('# B\ntwo\n# B\ntwo\n');
    expect(read('a.md')).toBe('# A\none\n\n');
  });

  test('copy within one document', async () => {
    await call('edit', lines({ copy: true }));
    expect(read('a.md')).toBe('# B\ntwo\n' + SOURCE);
  });

  test('a mapped sequence reads targetLine in the other file', async () => {
    write('b.md', 'x\ny\nz\n');
    const step = {
      tool: 'edit',
      operation: 'move_lines',
      params: { startLine: 4, endLine: 5, targetLine: 3, toDocumentId: id('b.md') }
    };
    const first = { tool: 'edit', operation: 'delete_lines', params: { startLine: 1, endLine: 2 } };
    await call('execute_sequence', {
      documentId: id('a.md'),
      mode: 'mapped',
      operations: [first, step]
    });
    expect(read('b.md')).toBe('x\ny\n# B\ntwo\nz\n');
  });

  test('a failed call creates no file and no document', async () => {
    const bad = lines({ toDocumentId: id('new.md'), targetLine: 9 });
    await expect(call('edit', bad)).rejects.toThrow('Invalid targetLine');
    expect(existsSync(join(dir, 'new.md'))).toBe(false);
    expect(tiptapClient.listDocuments()).not.toContain(id('new.md'));
  });

  test.each(['c.ts', 'missing/c.md', '.git/c.md'])('%s is not created', async (name) => {
    await expect(call('section', duplicate(id(name)))).rejects.toThrow();
    expect(existsSync(join(dir, name))).toBe(false);
  });

  // a file loaded under an extension that is then withdrawn cannot be written back
  test.each([
    ['the source', 'a.xyz', 'new.md'],
    ['an existing target', 'a.md', 'b.xyz']
  ])('if writing %s fails, both files stay as they were', async (_, from, to) => {
    write(from, SOURCE);
    if (to === 'b.xyz') write(to, 'x\n');
    process.env.TIPTAP_ALLOWED_EXTENSIONS = 'xyz';
    await call('document', { operation: 'load_from_file', documentId: 's', filePath: id(from) });
    if (to === 'b.xyz') {
      await call('document', { operation: 'load_from_file', documentId: 't', filePath: id(to) });
    }
    delete process.env.TIPTAP_ALLOWED_EXTENSIONS;
    const move = lines({ documentId: 's', toDocumentId: to === 'b.xyz' ? 't' : id(to) });
    await expect(call('edit', move)).rejects.toThrow('Auto-save failed');
    expect(read(from)).toBe(SOURCE);
    expect(tiptapClient.getContent('s', 'text')).toBe(SOURCE);
    if (to === 'b.xyz') expect(read(to)).toBe('x\n');
    else expect(existsSync(join(dir, to))).toBe(false);
  });
});

describe('one file under two spellings', () => {
  const step = (to: string) => ({
    tool: 'edit',
    operation: 'move_lines',
    params: { startLine: 1, endLine: 1, targetLine: 1, toDocumentId: to }
  });
  const sequence = (...targets: string[]) =>
    call('execute_sequence', { documentId: id('a.md'), operations: targets.map(step) });

  test('an existing target is one document, so no moved line is lost', async () => {
    write('a.md', '- item\n- item\nend\n');
    write('b.md', 'x\n');
    await sequence(id('b.md'), `./${id('b.md')}`);
    expect(read('a.md')).toBe('end\n');
    expect(read('b.md')).toBe('- item\n- item\nx\n');
    expect(tiptapClient.listDocuments()).toHaveLength(2);
  });

  test('a new target is created once', async () => {
    write('a.md', 'p\nq\nend\n');
    await sequence(id('new.md'), join(dir, 'new.md'));
    expect(read('new.md')).toBe('q\np\n');
    expect(read('a.md')).toBe('end\n');
    expect(tiptapClient.listDocuments()).toHaveLength(2);
  });

  test('another spelling of the source is the source', async () => {
    symlinkSync(join(dir, 'a.md'), join(dir, 'link.md'));
    for (const to of [`./${id('a.md')}`, join(dir, 'a.md'), id('link.md')]) {
      await expect(call('section', duplicate(to))).rejects.toThrow('newTitle');
      expect(read('a.md')).toBe(SOURCE);
    }
    await call('edit', lines({ toDocumentId: id('link.md') }));
    expect(read('a.md')).toBe('# B\ntwo\n# A\none\n\n');
    expect(tiptapClient.listDocuments()).toEqual([id('a.md')]);
  });

  test('a failed call leaves no document for a target it did not write', async () => {
    const to = (target: string) => ({
      tool: 'section',
      operation: 'duplicate',
      params: { path: 'B', toDocumentId: target }
    });
    const operations = [to(id('new.md')), to(id('nodir/x.md'))];
    await expect(call('execute_sequence', { documentId: id('a.md'), operations })).rejects.toThrow(
      'directory does not exist'
    );
    expect(tiptapClient.listDocuments()).not.toContain(id('new.md'));
    expect(existsSync(join(dir, 'new.md'))).toBe(false);
    write('new.md', 'external\n');
    expect(await call('document', { operation: 'read', documentId: id('new.md') })).toContain(
      'external'
    );
  });

  test('a mixed-EOL line moved into a CRLF file ends in one CRLF', async () => {
    write('a.md', 'p\r\nq\nr\n');
    write('b.md', 'x\r\ny\r\n');
    await call('edit', lines({ startLine: 1, endLine: 2, toDocumentId: id('b.md') }));
    expect(read('b.md')).toBe('p\r\nq\r\nx\r\ny\r\n');
  });
});
