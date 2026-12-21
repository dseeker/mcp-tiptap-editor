import { describe, test, expect, beforeAll, afterAll, beforeEach, afterEach } from 'bun:test';
import { existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'fs';
import path from 'path';
import { UserError } from 'fastmcp';
import { documentTool } from '../tools/document';
import { tiptapClient } from '../tiptap/client';

const DOC = 'doc-doc';
const TMP_DIR = path.join('src', 'test', 'tmp-document');
const run = (args: Record<string, unknown>, documentId = DOC) =>
  documentTool.handler({ documentId, ...args });
type ToolResult = { content: Array<{ text: string }> };
const textOf = (result: ToolResult) => result.content[0].text as string;
const tmp = (name: string) => path.join(TMP_DIR, name);

describe('document tool', () => {
  beforeAll(() => {
    rmSync(TMP_DIR, { recursive: true, force: true });
    mkdirSync(TMP_DIR, { recursive: true });
  });
  afterAll(() => rmSync(TMP_DIR, { recursive: true, force: true }));
  beforeEach(() => {
    tiptapClient.createDocument(DOC, 'Line one\nLine two');
  });
  afterEach(() => tiptapClient.cleanup());

  describe('load_from_file', () => {
    test('creates a new document from a file', async () => {
      writeFileSync(tmp('load.md'), 'Alpha beta\nGamma');
      const text = textOf(
        await run({ operation: 'load_from_file', filePath: tmp('load.md') }, 'loaded')
      );
      expect(text).toContain('Loaded file');
      expect(text).toContain('2 lines');
      expect(tiptapClient.getContent('loaded', 'text')).toContain('Alpha beta');
    });

    test('replaces content of an existing document', async () => {
      writeFileSync(tmp('replace.md'), 'Replaced');
      await run({ operation: 'load_from_file', filePath: tmp('replace.md') });
      const content = tiptapClient.getContent(DOC, 'text') as string;
      expect(content).toContain('Replaced');
      expect(content).not.toContain('Line one');
    });

    test('requires filePath', async () => {
      await expect(run({ operation: 'load_from_file' })).rejects.toBeInstanceOf(UserError);
    });

    test('rejects a missing file', async () => {
      await expect(
        run({ operation: 'load_from_file', filePath: tmp('missing.md') })
      ).rejects.toBeInstanceOf(UserError);
    });
  });

  describe('save_to_file', () => {
    test('saves text by default', async () => {
      const text = textOf(await run({ operation: 'save_to_file', filePath: tmp('save.txt') }));
      expect(text).toContain('(text format)');
      expect(readFileSync(tmp('save.txt'), 'utf-8')).toContain('Line one');
    });

    test('saves html and json formats', async () => {
      await run({ operation: 'save_to_file', filePath: tmp('save.html'), format: 'html' });
      expect(readFileSync(tmp('save.html'), 'utf-8')).toContain('<p>');
      await run({ operation: 'save_to_file', filePath: tmp('save.json'), format: 'json' });
      expect(JSON.parse(readFileSync(tmp('save.json'), 'utf-8')).type).toBe('doc');
    });

    test('refuses to overwrite unless overwrite is true', async () => {
      writeFileSync(tmp('exists.md'), 'old');
      await expect(
        run({ operation: 'save_to_file', filePath: tmp('exists.md') })
      ).rejects.toBeInstanceOf(UserError);
      expect(readFileSync(tmp('exists.md'), 'utf-8')).toBe('old');

      await run({ operation: 'save_to_file', filePath: tmp('exists.md'), overwrite: true });
      expect(readFileSync(tmp('exists.md'), 'utf-8')).toContain('Line one');
    });

    test('requires filePath', async () => {
      await expect(run({ operation: 'save_to_file' })).rejects.toBeInstanceOf(UserError);
    });

    test('save then load round-trips', async () => {
      await run({ operation: 'save_to_file', filePath: tmp('rt.md') });
      await run({ operation: 'load_from_file', filePath: tmp('rt.md') }, 'rt');
      expect(tiptapClient.getContent('rt', 'text')).toBe(tiptapClient.getContent(DOC, 'text'));
      expect(existsSync(tmp('rt.md'))).toBe(true);
    });
  });

  describe('get_content', () => {
    test('defaults to text', async () => {
      expect(textOf(await run({ operation: 'get_content' }))).toContain('Line one');
    });

    test('returns html', async () => {
      expect(textOf(await run({ operation: 'get_content', format: 'html' }))).toContain('<p>');
    });

    test('returns json', async () => {
      const parsed = JSON.parse(textOf(await run({ operation: 'get_content', format: 'json' })));
      expect(parsed.type).toBe('doc');
    });
  });

  describe('get_info, list, delete', () => {
    test('get_info reports stats', async () => {
      const text = textOf(await run({ operation: 'get_info' }));
      expect(text).toContain('Lines: 2');
      expect(text).toContain('Words: 4');
      expect(text).toContain('Characters:');
    });

    test('list shows active documents', async () => {
      tiptapClient.createDocument('second', 'x');
      const text = textOf(await run({ operation: 'list' }));
      expect(text).toContain(DOC);
      expect(text).toContain('second');
    });

    test('list is empty after cleanup', async () => {
      tiptapClient.cleanup();
      expect(textOf(await run({ operation: 'list' }))).toBe('No active documents');
    });

    test('delete removes the document', async () => {
      expect(textOf(await run({ operation: 'delete' }))).toBe(`Deleted document "${DOC}"`);
      expect(tiptapClient.listDocuments()).not.toContain(DOC);
    });

    test('delete of an unknown document rejects', async () => {
      await expect(run({ operation: 'delete' }, 'no-such-doc')).rejects.toBeInstanceOf(UserError);
    });
  });

  describe('compute_diff', () => {
    test('reports added, removed and modified lines', async () => {
      tiptapClient.createDocument('target', 'Line one\nLine 2 changed\nExtra');
      const text = textOf(
        await run({ operation: 'compute_diff', sourceDocId: DOC, targetDocId: 'target' })
      );
      expect(text).toContain(`Diff between "${DOC}" and "target"`);
      expect(text).toMatch(/Added: \d+ lines/);
      expect(text).toMatch(/Modified: \d+ lines/);
    });

    test('identical documents have no differences', async () => {
      tiptapClient.createDocument('same', 'Line one\nLine two');
      const text = textOf(
        await run({ operation: 'compute_diff', sourceDocId: DOC, targetDocId: 'same' })
      );
      expect(text).toContain('Added: 0 lines');
      expect(text).toContain('Removed: 0 lines');
      expect(text).toContain('Modified: 0 lines');
    });

    test('requires both document ids', async () => {
      await expect(run({ operation: 'compute_diff', sourceDocId: DOC })).rejects.toBeInstanceOf(
        UserError
      );
    });

    test('unknown target rejects', async () => {
      await expect(
        run({ operation: 'compute_diff', sourceDocId: DOC, targetDocId: 'nope' })
      ).rejects.toBeInstanceOf(UserError);
    });
  });

  describe('apply_patch', () => {
    test('applies insert, replace and delete operations', async () => {
      const text = textOf(
        await run({
          operation: 'apply_patch',
          patch: { operations: [{ type: 'replace', line: 1, content: 'Replaced one' }] }
        })
      );
      expect(text).toBe(`Applied patch with 1 operations to "${DOC}"`);
      expect(tiptapClient.getContent(DOC, 'text')).toContain('Replaced one');

      await run({
        operation: 'apply_patch',
        patch: { operations: [{ type: 'insert', line: 1, content: 'Inserted' }] }
      });
      expect(tiptapClient.getContent(DOC, 'text')).toContain('Inserted');

      await run({
        operation: 'apply_patch',
        patch: { operations: [{ type: 'delete', line: 1 }] }
      });
      expect(tiptapClient.getContent(DOC, 'text')).not.toContain('Inserted');
    });

    test('requires patch', async () => {
      await expect(run({ operation: 'apply_patch' })).rejects.toBeInstanceOf(UserError);
    });
  });

  describe('errors', () => {
    test('missing document rejects', async () => {
      await expect(run({ operation: 'get_info' }, 'nope')).rejects.toBeInstanceOf(UserError);
      await expect(run({ operation: 'get_content' }, 'nope')).rejects.toBeInstanceOf(UserError);
    });

    test('unknown operation rejects', async () => {
      await expect(run({ operation: 'bogus' })).rejects.toBeInstanceOf(UserError);
    });
  });
});
