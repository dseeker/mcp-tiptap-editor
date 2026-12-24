/** A result for a document that no file holds says so, and how to save it */

import { afterEach, beforeEach, describe, expect, test } from 'bun:test';
import { existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'fs';
import { join, relative, resolve } from 'path';
import { toolRegistry, wrapHandler } from '../tools/index';
import { tiptapClient } from '../tiptap/client';

const ROOT = resolve(import.meta.dir, '../..');
const dir = join(ROOT, 'src/test/tmp-off-disk');
const file = join(dir, 'a.md');
const target = relative(process.cwd(), join(dir, 'notes.md'));
const ORIGINAL = '# A\n\n## One\n\none\n\n## Two\n\ntwo\n';
const inherited = process.env.TIPTAP_AUTOSAVE;

type Result = { content: Array<{ text: string }> };
const call = async (tool: string, args: Record<string, unknown>): Promise<string> => {
  const { handler, confirmation } = toolRegistry[tool];
  const result = (await wrapHandler(handler, confirmation)(args)) as Result;
  return result.content.map((c) => c.text).join('\n');
};
const document = (operation: string, documentId: string, extra = {}) =>
  call('document', { operation, documentId, ...extra });
const copyOne = (toDocumentId: string) =>
  call('section', {
    operation: 'duplicate',
    documentId: file,
    path: 'One',
    toDocumentId,
    atEnd: true
  });
const replace = (documentId: string) =>
  call('edit', { operation: 'replace_unique', documentId, find: 'two', with: '2' });

beforeEach(() => {
  delete process.env.TIPTAP_AUTOSAVE;
  mkdirSync(dir, { recursive: true });
  writeFileSync(file, ORIGINAL);
});

afterEach(() => {
  tiptapClient.listDocuments().forEach((id) => tiptapClient.deleteDocument(id));
  rmSync(dir, { recursive: true, force: true });
  if (inherited === undefined) delete process.env.TIPTAP_AUTOSAVE;
  else process.env.TIPTAP_AUTOSAVE = inherited;
});

describe('a document without a file', () => {
  const hint = `save_to_file {filePath: "${target}"} writes it`;

  test('is named as not on disk by create, by a copy into it and by a read', async () => {
    const created = await document('create', target);
    expect(created).toContain(`[not on disk: "${target}" has no auto-saved file; ${hint}]`);
    expect(await copyOne(target)).toContain(hint);
    expect(await document('read', target)).toContain(hint);
    expect(existsSync(target)).toBe(false);
  });

  test('is quiet once saved, and stays bound', async () => {
    await document('create', target);
    await copyOne(target);
    expect(await document('save_to_file', target, { filePath: target })).not.toContain('not on');
    expect(await document('read', target)).not.toContain('not on disk');
    expect(readFileSync(target, 'utf8')).toContain('## One');
  });

  test('is told to save elsewhere when a file of its name is not its own', async () => {
    // the file appears after the document was made
    await document('create', target);
    writeFileSync(target, 'theirs\n');
    const said = await document('read', target);
    expect(said).toContain('save_to_file with a new filePath writes it');
    expect(said).not.toContain('overwrite');
  });

  test('covers the documents a split leaves in memory', async () => {
    const said = await call('section', {
      operation: 'split_by_heading',
      documentId: file,
      level: 2
    });
    expect(said).toContain('not on disk');
  });
});

describe('a document with its file', () => {
  test('gets no note', async () => {
    expect(await replace(file)).not.toContain('not on disk');
  });

  test('a copy to a missing path makes the file, and says so', async () => {
    const said = await copyOne(target);
    expect(said).toContain(`[created file "${target}"; auto-saved after each edit]`);
    expect(said).not.toContain('not on disk');
    expect(existsSync(target)).toBe(true);
  });
});

describe('with auto-save off', () => {
  beforeEach(() => {
    process.env.TIPTAP_AUTOSAVE = 'off';
  });

  test('an unchanged file is on disk, an edited one is not', async () => {
    expect(await document('read', file)).not.toContain('not on disk');
    const path = relative(process.cwd(), file);
    const hint = `save_to_file {filePath: "${path}", overwrite: true} writes it`;
    expect(await replace(file)).toContain(
      `[not on disk: "${file}" is not auto-saved (auto-save is off); ${hint}]`
    );
    expect(await document('read', file)).toContain(hint);
    expect(readFileSync(file, 'utf8')).toBe(ORIGINAL);
    await document('save_to_file', file, { filePath: file, overwrite: true });
    expect(await document('read', file)).not.toContain('not on disk');
  });
});

describe('a document with markup', () => {
  test('is on disk once exported, and not before', async () => {
    const html = relative(process.cwd(), join(dir, 'x.html'));
    const created = await document('create', 'x', {
      format: 'html',
      content: '<p><strong>hi</strong></p>'
    });
    expect(created).toContain('save_to_file with format "html"');
    await document('save_to_file', 'x', { filePath: html, format: 'html' });
    expect(await document('read', 'x')).not.toContain('not on disk');
  });

  test('is not on disk because its plain text is', async () => {
    await document('read', file);
    const content = ORIGINAL.split('\n')
      .map((line) => `<p>${line && `<strong>${line}</strong>`}</p>`)
      .join('');
    await document('set_content', file, { format: 'html', content });
    const said = await document('read', file);
    expect(said).toContain('not on disk');
    expect(said).toContain('save_to_file with format "html" and a new filePath');
    expect(said).not.toContain('overwrite');
  });
});

describe('after a failed call', () => {
  const moveThenFail = (documentId: string) =>
    call('execute_sequence', {
      documentId,
      operations: [
        {
          tool: 'clipboard',
          operation: 'cut_text',
          params: { find: 'one', toDocumentId: target }
        },
        { tool: 'edit', operation: 'replace_unique', params: { find: 'zzz', with: 'y' } }
      ]
    });

  test('with auto-save off, both documents of a move are named', async () => {
    process.env.TIPTAP_AUTOSAVE = 'off';
    const error = moveThenFail(file);
    await expect(error).rejects.toThrow(`[created "${target}" in memory only`);
    expect(tiptapClient.getContent(target, 'text')).toContain('one');
    expect(await document('read', file)).toContain('not on disk');
    expect(existsSync(target)).toBe(false);
  });

  test('the steps kept in a document without a file are named', async () => {
    await document('create', 'scratch', { content: 'two' });
    const error = call('execute_sequence', {
      documentId: 'scratch',
      operations: [
        { tool: 'edit', operation: 'replace_unique', params: { find: 'two', with: '2' } },
        { tool: 'edit', operation: 'replace_unique', params: { find: 'zzz', with: 'y' } }
      ]
    });
    await expect(error).rejects.toThrow('[not on disk: "scratch"');
  });

  test('with auto-save on, the new target is dropped and nothing is claimed', async () => {
    await expect(moveThenFail(file)).rejects.not.toThrow('created');
    expect(tiptapClient.listDocuments()).not.toContain(target);
    expect(readFileSync(file, 'utf8')).toBe(ORIGINAL);
  });
});

test('a file that save_to_file refuses is not offered for overwrite', async () => {
  process.env.TIPTAP_AUTOSAVE = 'off';
  const source = relative(process.cwd(), join(dir, 't.py'));
  writeFileSync(source, 'x = 1\n');
  await document('load_from_file', source, { filePath: source });
  const said = await call('edit', {
    operation: 'replace_unique',
    documentId: source,
    find: '1',
    with: '2'
  });
  expect(said).toContain('save_to_file with a new .md or .txt filePath');
});

test('a file that appears where a new target would be saved is not offered for overwrite', async () => {
  process.env.TIPTAP_AUTOSAVE = 'off';
  await copyOne(target);
  writeFileSync(target, 'theirs\n');
  const said = await document('read', target);
  expect(said).toContain('save_to_file with a new filePath writes it');
  expect(said).not.toContain('overwrite');
});
