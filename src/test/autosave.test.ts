/**
 * Auto-save (write-through) of file-bound documents, through the wrapped tool handlers
 */

import { afterAll, afterEach, beforeEach, describe, expect, spyOn, test } from 'bun:test';
import { mkdirSync, readFileSync, rmSync, statSync, utimesSync, writeFileSync } from 'fs';
import { join, resolve } from 'path';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { StdioClientTransport } from '@modelcontextprotocol/sdk/client/stdio.js';
import { toolRegistry, wrapHandler } from '../tools/index';
import { tiptapClient } from '../tiptap/client';
import * as safePath from '../utils/safe-path';
import { registerResources } from '../resources';

const ROOT = resolve(import.meta.dir, '../..');
const dir = join(ROOT, 'src/test/tmp-autosave');
const file = join(dir, 'a.md');
const other = join(dir, 'b.md');
const ORIGINAL = 'one\ntwo\nthree\n';
const inherited = process.env.TIPTAP_AUTOSAVE;

type Result = { content: Array<{ text: string }> };
const call = async (tool: string, args: Record<string, unknown>): Promise<string> => {
  const { handler, confirmation } = toolRegistry[tool];
  const result = (await wrapHandler(handler, confirmation)(args)) as Result;
  return result.content.map((c) => c.text).join('\n');
};
const load = (documentId = 'a', filePath = file) =>
  call('document', { operation: 'load_from_file', documentId, filePath });
const insert = (text: string, documentId = 'a', extra: Record<string, unknown> = {}) =>
  call('edit', {
    operation: 'insert_text',
    documentId,
    position: { line: 1, column: 1 },
    text,
    ...extra
  });
const history = (operation: string, extra: Record<string, unknown> = {}) =>
  call('history', { operation, documentId: 'a', ...extra });
const sequence = (operations: unknown[], extra: Record<string, unknown> = {}) =>
  call('execute_sequence', { documentId: 'a', operations, ...extra });
const step = (tool: string, operation: string, params: Record<string, unknown> = {}) => ({
  tool,
  operation,
  params
});
const insertStep = step('edit', 'insert_text', { position: { line: 1, column: 1 }, text: 'X' });
const badStep = step('edit', 'delete_lines', { startLine: 99, endLine: 99 });
const read = (path = file) => readFileSync(path, 'utf8');
/** A save renames a temp file into place, so an untouched file keeps its inode and mtime */
const identity = (path = file) => `${statSync(path).ino}:${statSync(path).mtimeMs}`;
const text = (id = 'a') => tiptapClient.getContent(id, 'text');

function setup(): void {
  mkdirSync(dir, { recursive: true });
  writeFileSync(file, ORIGINAL);
}

function teardown(): void {
  tiptapClient.listDocuments().forEach((id) => tiptapClient.deleteDocument(id));
  rmSync(dir, { recursive: true, force: true });
}

afterAll(() => {
  if (inherited === undefined) delete process.env.TIPTAP_AUTOSAVE;
  else process.env.TIPTAP_AUTOSAVE = inherited;
});

describe('auto-save on', () => {
  beforeEach(async () => {
    delete process.env.TIPTAP_AUTOSAVE;
    setup();
    await load();
  });
  afterEach(teardown);

  test('each mutating call, undo, redo and revert writes the file', async () => {
    await history('checkpoint', { name: 'start' });
    await insert('X');
    expect(read()).toBe('X' + ORIGINAL);
    await history('undo');
    expect(read()).toBe(ORIGINAL);
    await history('redo');
    expect(read()).toBe('X' + ORIGINAL);
    await history('revert', { name: 'start' });
    expect(read()).toBe(ORIGINAL);
  });

  test('reads and dry runs write nothing', async () => {
    const before = identity();
    await call('edit', { operation: 'get_lines', documentId: 'a', startLine: 1, endLine: 1 });
    await call('edit', {
      operation: 'bulk',
      documentId: 'a',
      pattern: 'one',
      replacement: 'uno'
    });
    await call('document', {
      operation: 'apply_patch',
      documentId: 'a',
      patch: '@@ -1 +1 @@\n-one\n+uno',
      dryRun: true
    });
    expect(identity()).toBe(before);
  });

  test('a failed call writes nothing', async () => {
    const before = identity();
    await expect(sequence([badStep])).rejects.toThrow();
    await expect(insert('X', 'a', { expect: { text: 'absent' } })).rejects.toThrow('expect');
    expect(identity()).toBe(before);
  });

  test('a sequence saves once at the end', async () => {
    const writes = spyOn(safePath, 'writeFileNoFollow');
    const saves = step('document', 'save_to_file', { filePath: file });
    const out = await sequence([insertStep, saves, insertStep]);
    expect(writes).toHaveBeenCalledTimes(1);
    writes.mockRestore();
    expect(out).toContain('saved when the sequence ends');
    expect(read()).toBe('XX' + ORIGINAL);
  });

  test.each([true, false])('a failing sequence (atomic %p) writes nothing', async (atomic) => {
    const before = identity();
    const saves = step('document', 'save_to_file', { filePath: file });
    await expect(sequence([insertStep, saves, badStep], { atomic })).rejects.toThrow();
    expect(identity()).toBe(before);
    expect(text()).toBe(ORIGINAL);
    await insert('Y');
    expect(read()).toBe('Y' + ORIGINAL);
  });

  test('a sequence may not drop unsaved edits', async () => {
    const before = identity();
    const drop = step('document', 'delete');
    await expect(sequence([insertStep, drop])).rejects.toThrow('rejected, nothing applied');
    expect(identity()).toBe(before);
  });

  test('an external change is reloaded and reported, never clobbered', async () => {
    await insert('X');
    writeFileSync(file, 'external\n');
    const out = await insert('Y');
    expect(out).toContain('changed on disk');
    expect(read()).toBe('Yexternal\n');
    // undo stops at the reload
    await history('undo');
    await history('undo');
    expect(read()).toBe('external\n');
  });

  test('a read returns external content; same size with a new mtime counts', async () => {
    writeFileSync(file, 'ONE\ntwo\nthree\n');
    utimesSync(file, new Date(), new Date(Date.now() + 5000));
    const out = await call('document', { operation: 'get_content', documentId: 'a' });
    expect(out).toContain('ONE');
    expect(out).toContain('reloaded "a"');
  });

  test('a touched but unchanged file is not reloaded', async () => {
    await insert('X');
    utimesSync(file, new Date(), new Date(Date.now() + 5000));
    expect(await history('undo')).not.toContain('reloaded');
    expect(read()).toBe(ORIGINAL);
  });

  test('expect.rev from before an external change fails, with the reload reported', async () => {
    writeFileSync(file, 'external\n');
    await expect(insert('X', 'a', { expect: { rev: 0 } })).rejects.toThrow('reloaded');
    expect(read()).toBe('external\n');
  });

  test('a removed file is not recreated', async () => {
    rmSync(file);
    expect(await insert('X')).toContain('no longer exists');
    expect(() => statSync(file)).toThrow();
  });

  test('two documents on one file do not overwrite each other', async () => {
    await load('a2');
    await insert('X');
    await insert('Y', 'a2');
    expect(read()).toBe('YX' + ORIGINAL);
  });

  test.each([
    ['BOM and CRLF', '\uFEFFone\r\ntwo\r\n'],
    ['mixed endings, no final newline', 'one\r\ntwo\nthree\t '],
    ['unicode', 'café 🎉\n\n  indented\n']
  ])('%s are preserved byte for byte', async (_name, content) => {
    writeFileSync(other, content);
    await load('b', other);
    await insert('X', 'b');
    const bom = content.startsWith('\uFEFF') ? '\uFEFF' : '';
    expect(read(other)).toBe(`${bom}X${content.slice(bom.length)}`);
    await call('history', { operation: 'undo', documentId: 'b' });
    expect(read(other)).toBe(content);
  });

  test('a reload picks up new line endings', async () => {
    writeFileSync(file, '\uFEFFfour\r\nfive\r\n');
    await insert('a\r\nb');
    expect(read()).toBe('\uFEFFa\r\nbfour\r\nfive\r\n');
  });

  test('created documents are unbound until saved', async () => {
    await call('document', { operation: 'create', documentId: 'n', content: 'new' });
    await insert('X', 'n');
    expect(() => statSync(other)).toThrow();
    await call('document', { operation: 'save_to_file', documentId: 'n', filePath: other });
    await insert('Y', 'n');
    expect(read(other)).toBe('YXnew');
  });

  test('a second save path is a copy; an html export is never bound', async () => {
    await call('document', { operation: 'save_to_file', documentId: 'a', filePath: other });
    await call('document', { operation: 'create', documentId: 'h', content: 'h' });
    const html = join(dir, 'h.html');
    await call('document', {
      operation: 'save_to_file',
      documentId: 'h',
      filePath: html,
      format: 'html'
    });
    const exported = read(html);
    await insert('X');
    await insert('X', 'h');
    expect(read()).toBe('X' + ORIGINAL);
    expect(read(other)).toBe(ORIGINAL);
    expect(read(html)).toBe(exported);
  });

  test('save_to_file over an external change is still refused', async () => {
    writeFileSync(file, 'external\n');
    const save = { operation: 'save_to_file', documentId: 'a', filePath: file, overwrite: true };
    await expect(call('document', save)).rejects.toThrow('changed on disk');
    expect(read()).toBe('external\n');
  });

  test('a failed write changes nothing, in memory or on either file', async () => {
    const odd = join(dir, 'b.xyz');
    writeFileSync(odd, '# B\n');
    writeFileSync(file, '# A\n\nbody\n');
    process.env.TIPTAP_ALLOWED_EXTENSIONS = 'xyz';
    await load('b', odd);
    // no longer writable by the time of the save
    delete process.env.TIPTAP_ALLOWED_EXTENSIONS;
    await expect(insert('X', 'b')).rejects.toThrow('Auto-save failed');
    expect(text('b')).toBe('# B\n');
    const move = { operation: 'move', documentId: 'a', toDocumentId: 'b', path: 'A', atEnd: true };
    await expect(call('section', move)).rejects.toThrow('Auto-save failed');
    expect(read()).toBe('# A\n\nbody\n');
    expect(read(odd)).toBe('# B\n');
    expect(text()).toBe('# A\n\nbody\n');
  });

  test('a cross-document move writes both files', async () => {
    writeFileSync(file, '# A\n\nbody\n');
    writeFileSync(other, '# B\n');
    await load('b', other);
    await call('section', {
      operation: 'move',
      documentId: 'a',
      toDocumentId: 'b',
      path: 'A',
      atEnd: true
    });
    expect(read()).not.toContain('body');
    expect(read(other)).toContain('body');
  });

  test('a file that cannot be written back stays unbound', async () => {
    const code = join(dir, 'c.ts');
    writeFileSync(code, 'x');
    expect(await load('c', code)).toContain('not auto-saved');
    await insert('Y', 'c');
    expect(read(code)).toBe('x');
  });
});

describe('TIPTAP_AUTOSAVE=off', () => {
  beforeEach(async () => {
    process.env.TIPTAP_AUTOSAVE = 'off';
    setup();
    await load();
  });
  afterEach(teardown);

  test('only save_to_file writes, and external changes are guarded, not reloaded', async () => {
    const before = identity();
    await insert('X');
    await history('undo');
    await history('redo');
    await sequence([insertStep]);
    expect(identity()).toBe(before);
    writeFileSync(file, 'external\n');
    const out = await insert('Y');
    expect(out).not.toContain('reloaded');
    expect(text()).toBe('YXX' + ORIGINAL);
    const save = { operation: 'save_to_file', documentId: 'a', filePath: file, overwrite: true };
    await expect(call('document', save)).rejects.toThrow('changed on disk');
    await call('document', { ...save, force: true });
    expect(read()).toBe('YXX' + ORIGINAL);
  });

  test('a failing non-atomic sequence keeps its partial edits in memory', async () => {
    await expect(sequence([insertStep, badStep])).rejects.toThrow('Completed steps');
    expect(text()).toBe('X' + ORIGINAL);
  });
});

describe('stdio e2e', () => {
  afterEach(() => rmSync(dir, { recursive: true, force: true }));

  test.each([
    ['on', 'X' + ORIGINAL],
    ['off', ORIGINAL]
  ])(
    'auto-save %s',
    async (mode, expected) => {
      setup();
      const env = { ...(process.env as Record<string, string>), TIPTAP_AUTOSAVE: mode };
      delete (env as Record<string, string>).TIPTAP_ALLOWED_ROOTS;
      const client = new Client({ name: 'autosave-e2e', version: '1.0.0' });
      await client.connect(
        new StdioClientTransport({ command: 'bun', args: ['run', 'src/index.ts'], cwd: ROOT, env })
      );
      try {
        const run = async (name: string, args: Record<string, unknown>) => {
          const res = await client.callTool({ name, arguments: args });
          expect(res.isError).toBeFalsy();
          return JSON.stringify(res.content);
        };
        await run('document', { operation: 'load_from_file', filePath: file });
        await run('edit', {
          operation: 'insert_text',
          documentId: 'a',
          position: { line: 1, column: 1 },
          text: 'X'
        });
        // on disk without any save call, even if the server were killed now
        expect(read()).toBe(expected);
        writeFileSync(file, 'external\n');
        const out = await run('document', { operation: 'get_content', documentId: 'a' });
        expect(out.includes('reloaded')).toBe(mode === 'on');
        expect(out.includes('external')).toBe(mode === 'on');
      } finally {
        await client.close();
      }
    },
    30000
  );
});

describe('auto-save review regressions', () => {
  beforeEach(async () => {
    delete process.env.TIPTAP_AUTOSAVE;
    setup();
    await load();
  });
  afterEach(teardown);

  const doc = (operation: string, extra: Record<string, unknown> = {}) =>
    call('document', { operation, documentId: 'a', ...extra });

  test('a failing call does not roll back a concurrent edit', async () => {
    const [failed, ok] = await Promise.allSettled([
      call('edit', { operation: 'delete_lines', documentId: 'a', startLine: 99, endLine: 99 }),
      insert('KEEP')
    ]);
    expect([failed.status, ok.status]).toEqual(['rejected', 'fulfilled']);
    expect(text()).toBe('KEEP' + ORIGINAL);
    expect(read()).toBe('KEEP' + ORIGINAL);
  });

  test('loading another file drops the checkpoints of the previous one', async () => {
    writeFileSync(other, 'BBB\n');
    await history('checkpoint', { name: 'c' });
    await load('a', other);
    await expect(history('revert', { name: 'c' })).rejects.toThrow('Unknown checkpoint');
    expect(read(other)).toBe('BBB\n');
  });

  test('reloading the same file keeps its checkpoints', async () => {
    await history('checkpoint', { name: 'c' });
    await load();
    expect(await history('list_checkpoints')).toContain('c');
  });

  test.each(['single', 'mapped'])('set_content html unbinds and says so (%s)', async (how) => {
    const content = '<p><a href="u">link</a></p>';
    const params = { content, format: 'html' };
    const out =
      how === 'single'
        ? await doc('set_content', params)
        : await sequence([step('document', 'set_content', params)], { mode: 'mapped' });
    expect(out).toContain('not auto-saved');
    expect(read()).toBe(ORIGINAL);
  });

  test('two documents on one file cannot overwrite each other', async () => {
    writeFileSync(file, '# A\n\nbody\n\n# B\n\nb\n');
    await load();
    await load('a2');
    const move = call('section', {
      operation: 'move',
      documentId: 'a',
      toDocumentId: 'a2',
      path: 'A',
      atEnd: true
    });
    await expect(move).rejects.toThrow('both bound');
    expect(read()).toBe('# A\n\nbody\n\n# B\n\nb\n');
    expect(text()).toBe(read());
  });

  test('a document loaded mid-sequence may not drop its edits', async () => {
    tiptapClient.deleteDocument('a');
    const steps = [step('document', 'load_from_file', { filePath: file }), insertStep];
    await expect(sequence([...steps, step('document', 'delete')])).rejects.toThrow(
      'rejected, nothing applied'
    );
    expect(tiptapClient.listDocuments()).toEqual([]);
  });

  test('a document bound mid-sequence matches its file after a failure', async () => {
    await call('document', { operation: 'create', documentId: 'n', content: 'new' });
    const save = step('document', 'save_to_file', { filePath: other });
    const run = call('execute_sequence', {
      documentId: 'n',
      operations: [save, insertStep, badStep]
    });
    await expect(run).rejects.toThrow('changes rolled back');
    expect(text('n')).toBe('new');
    expect(read(other)).toBe('new');
  });

  test('an atomic rollback names the copies it leaves written', async () => {
    const save = step('document', 'save_to_file', { filePath: other });
    const run = sequence([insertStep, save, badStep], { atomic: true });
    await expect(run).rejects.toThrow(`still written: ${other}`);
    expect(read()).toBe(ORIGINAL);
  });

  test('.mdx files are auto-saved', async () => {
    const mdx = join(dir, 'c.mdx');
    writeFileSync(mdx, 'one\n');
    expect(await load('m', mdx)).not.toContain('not auto-saved');
    await insert('X', 'm');
    expect(read(mdx)).toBe('Xone\n');
  });

  test('changes still works for the last rev after an external reload', async () => {
    const rev = /\[rev (\d+)/.exec(await insert('X'))![1];
    writeFileSync(file, 'NEW EXTERNAL\n');
    const out = await doc('changes', { sinceRev: Number(rev) });
    expect(out).toContain('+L1 NEW EXTERNAL');
  });

  test('resources reload an externally changed file, and the next call says so', async () => {
    const loads: Array<(args: unknown) => Promise<{ text: string }>> = [];
    registerResources({
      addResource: () => {},
      addResourceTemplate: (t: { load: (typeof loads)[number] }) => loads.push(t.load)
    } as never);
    writeFileSync(file, '# H\nNEW EXTERNAL\n');
    const results = await Promise.all(loads.map((l) => l({ documentId: 'a', path: 'H' })));
    results.forEach((r) => expect(r.text).not.toContain('one'));
    expect(results[2].text).toContain('NEW EXTERNAL');
    expect(await doc('get_content')).toContain('[reloaded "a"');
  });
});
