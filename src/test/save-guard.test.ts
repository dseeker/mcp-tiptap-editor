/**
 * Tests for the save_to_file changed-on-disk guard
 */

import { afterEach, beforeEach, describe, expect, test } from 'bun:test';
import { mkdirSync, readFileSync, rmSync, writeFileSync } from 'fs';
import { join } from 'path';
import { documentTool } from '../tools/document';
import { tiptapClient } from '../tiptap/client';

const dir = join(process.cwd(), 'src', 'test', 'tmp-save-guard');
const file = join(dir, 'doc.md');
const id = 'save-guard-doc';
const call = (args: Record<string, unknown>) =>
  documentTool.handler({ documentId: id, ...args } as never);

describe('save guard', () => {
  beforeEach(async () => {
    mkdirSync(dir, { recursive: true });
    writeFileSync(file, 'original');
    await call({ operation: 'load_from_file', filePath: file });
  });
  afterEach(() => {
    if (tiptapClient.listDocuments().includes(id)) tiptapClient.deleteDocument(id);
    rmSync(dir, { recursive: true, force: true });
  });

  test('refuses when file changed externally', async () => {
    writeFileSync(file, 'changed by someone else');
    await expect(call({ operation: 'save_to_file', filePath: file })).rejects.toThrow(
      'File changed on disk since load'
    );
    expect(readFileSync(file, 'utf8')).toBe('changed by someone else');
  });

  test('overwrite true still runs the guard', async () => {
    writeFileSync(file, 'changed by someone else');
    await expect(
      call({ operation: 'save_to_file', filePath: file, overwrite: true })
    ).rejects.toThrow('force: true');
  });

  test('force bypasses the guard', async () => {
    writeFileSync(file, 'changed by someone else');
    await call({ operation: 'save_to_file', filePath: file, overwrite: true, force: true });
    expect(readFileSync(file, 'utf8')).toBe('original');
  });

  test('saving back unchanged works and re-arms the guard', async () => {
    await call({ operation: 'save_to_file', filePath: file, overwrite: true });
    await call({ operation: 'save_to_file', filePath: file, overwrite: true });
    writeFileSync(file, 'ext');
    await expect(
      call({ operation: 'save_to_file', filePath: file, overwrite: true })
    ).rejects.toThrow('changed on disk');
  });

  test('another doc saving to the loaded path is guarded; other-path save keeps guard', async () => {
    tiptapClient.createDocument('sg-other', 'x');
    await call({ operation: 'save_to_file', filePath: join(dir, 'o.md') });
    writeFileSync(file, 'ext');
    await expect(
      documentTool.handler({
        documentId: 'sg-other',
        operation: 'save_to_file',
        filePath: file,
        overwrite: true
      } as never)
    ).rejects.toThrow('changed on disk');
    await expect(
      call({ operation: 'save_to_file', filePath: file, overwrite: true })
    ).rejects.toThrow('changed on disk');
    tiptapClient.deleteDocument('sg-other');
  });

  test('saving to a different path is unaffected', async () => {
    writeFileSync(file, 'changed');
    const other = join(dir, 'other.md');
    await call({ operation: 'save_to_file', filePath: other });
    expect(readFileSync(other, 'utf8')).toBe('original');
  });

  test('delete drops the record', async () => {
    await call({ operation: 'delete' });
    writeFileSync(file, 'changed');
    tiptapClient.createDocument(id, 'fresh');
    await call({ operation: 'save_to_file', filePath: file, overwrite: true });
    expect(readFileSync(file, 'utf8')).toBe('fresh');
  });
});
