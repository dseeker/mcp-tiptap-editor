/**
 * Tests for every operation of the edit tool
 */

import { describe, test, expect, afterEach } from 'bun:test';
import { UserError } from 'fastmcp';
import { editTool } from '../tools/edit';
import { tiptapClient } from '../tiptap/client';

const ID = 'edit-doc';

const range = (l1: number, c1: number, l2: number, c2: number) => ({
  from: { line: l1, column: c1 },
  to: { line: l2, column: c2 }
});

const run = (args: Record<string, unknown>) =>
  editTool.handler({ documentId: ID, ...args }) as Promise<{ content: { text: string }[] }>;

const textOf = () => tiptapClient.getContent(ID, 'text').replace(/\n+$/, '');
const setup = (content: string) => tiptapClient.createDocument(ID, content);

describe('edit tool', () => {
  afterEach(() => tiptapClient.cleanup());

  describe('insert_text', () => {
    test('inserts mid-line', async () => {
      setup('Hello world\nSecond');
      await run({ operation: 'insert_text', position: { line: 1, column: 7 }, text: 'big ' });
      expect(textOf()).toBe('Hello big world\nSecond');
    });

    test('inserts at end of line (column = length + 1)', async () => {
      setup('abc');
      await run({ operation: 'insert_text', position: { line: 1, column: 4 }, text: 'X' });
      expect(textOf()).toBe('abcX');
    });

    test('inserts into empty document', async () => {
      setup('');
      await run({ operation: 'insert_text', position: { line: 1, column: 1 }, text: 'hi' });
      expect(textOf()).toBe('hi');
    });

    test('rejects line out of range', async () => {
      setup('abc');
      await expect(
        run({ operation: 'insert_text', position: { line: 5, column: 1 }, text: 'X' })
      ).rejects.toThrow(/out of range/);
    });

    test('rejects column 0 (1-indexed)', async () => {
      setup('abc');
      await expect(
        run({ operation: 'insert_text', position: { line: 1, column: 0 }, text: 'X' })
      ).rejects.toThrow(/Column 0 out of range/);
    });

    test('requires position and text', async () => {
      setup('abc');
      await expect(run({ operation: 'insert_text', text: 'x' })).rejects.toThrow(
        /requires:.*\bposition\b/
      );
      await expect(
        run({ operation: 'insert_text', position: { line: 1, column: 1 } })
      ).rejects.toThrow(/requires:.*\btext\b/);
    });

    test('inserts at column 1 without creating a new line (<&> chars)', async () => {
      setup('world');
      await run({ operation: 'insert_text', position: { line: 1, column: 1 }, text: '<Hello> & ' });
      expect(textOf()).toBe('<Hello> & world');
    });

    test('newline in inserted text creates a new line', async () => {
      setup('ab');
      await run({ operation: 'insert_text', position: { line: 1, column: 2 }, text: '\n' });
      expect(textOf()).toBe('a\nb');
    });
  });

  describe('delete_range', () => {
    test('deletes from line start', async () => {
      setup('Hello world');
      await run({ operation: 'delete_range', range: range(1, 1, 1, 7) });
      expect(textOf()).toBe('world');
    });

    test('deletes up to document end', async () => {
      setup('Hello world');
      await run({ operation: 'delete_range', range: range(1, 7, 1, 12) });
      expect(textOf()).toBe('Hello ');
    });

    test('requires range', async () => {
      setup('abc');
      await expect(run({ operation: 'delete_range' })).rejects.toThrow(/requires:.*\brange\b/);
    });

    test('rejects reversed range', async () => {
      setup('Hello world');
      await expect(run({ operation: 'delete_range', range: range(1, 5, 1, 2) })).rejects.toThrow();
      expect(textOf()).toBe('Hello world');
    });
  });

  describe('replace_range', () => {
    test('replaces across multiple lines', async () => {
      setup('a\nb\nc');
      await run({ operation: 'replace_range', range: range(1, 1, 3, 2), text: 'Z' });
      expect(textOf()).toBe('Z');
    });

    test('requires range and text', async () => {
      setup('abc');
      await expect(run({ operation: 'replace_range', text: 'x' })).rejects.toThrow(
        /requires:.*\brange\b/
      );
      await expect(run({ operation: 'replace_range', range: range(1, 1, 1, 2) })).rejects.toThrow(
        /requires:.*\btext\b/
      );
    });

    test('replaces text at line start in place', async () => {
      setup('Hello world');
      await run({ operation: 'replace_range', range: range(1, 1, 1, 6), text: 'Howdy' });
      expect(textOf()).toBe('Howdy world');
    });
  });

  describe('replace_all', () => {
    test('case sensitive replaces only exact matches', async () => {
      setup('Foo foo FOO');
      const r = await run({
        operation: 'replace_all',
        searchText: 'foo',
        replaceText: 'x',
        caseSensitive: true
      });
      expect(textOf()).toBe('Foo x FOO');
      expect(r.content[0].text).toBe('Replaced 1 occurrence of "foo" with "x"');
    });

    test('caseSensitive false ignores case and reports count', async () => {
      setup('Foo foo FOO');
      const r = await run({
        operation: 'replace_all',
        searchText: 'foo',
        replaceText: 'x',
        caseSensitive: false
      });
      expect(r.content[0].text).toBe('Replaced 3 occurrences of "foo" with "x"');
    });

    test('handles < > & characters', async () => {
      setup('a<b');
      await run({ operation: 'replace_all', searchText: '<', replaceText: '&' });
      expect(textOf()).toBe('a&b');
    });

    test('no match leaves text unchanged', async () => {
      setup('abc');
      const r = await run({ operation: 'replace_all', searchText: 'zzz', replaceText: 'x' });
      expect(textOf()).toBe('abc');
      expect(r.content[0].text).toContain('Replaced 0 occurrences');
    });

    test('requires searchText and replaceText', async () => {
      setup('abc');
      await expect(run({ operation: 'replace_all', replaceText: 'x' })).rejects.toThrow(
        /requires:.*\bsearchText\b/
      );
      await expect(run({ operation: 'replace_all', searchText: 'a' })).rejects.toThrow(
        /requires:.*\breplaceText\b/
      );
    });
  });

  describe('get_text_range', () => {
    test('returns text at line start', async () => {
      setup('Hello world');
      const r = await run({ operation: 'get_text_range', range: range(1, 1, 1, 6) });
      expect(r.content[0].text).toBe('Hello');
    });

    test('returns text up to end of line', async () => {
      setup('Hello world');
      const r = await run({ operation: 'get_text_range', range: range(1, 7, 1, 12) });
      expect(r.content[0].text).toBe('world');
    });

    test('does not modify the document', async () => {
      setup('Hello world');
      await run({ operation: 'get_text_range', range: range(1, 1, 1, 6) });
      expect(textOf()).toBe('Hello world');
    });

    test('requires range', async () => {
      setup('abc');
      await expect(run({ operation: 'get_text_range' })).rejects.toThrow(/requires:.*\brange\b/);
    });
  });

  describe('get_lines', () => {
    test('returns an inner range', async () => {
      setup('a\nb\nc\nd');
      const r = await run({ operation: 'get_lines', startLine: 2, endLine: 3 });
      expect(r.content[0].text).toBe('b\nc');
    });

    test('clamps endLine past document end', async () => {
      setup('a\nb');
      const r = await run({ operation: 'get_lines', startLine: 1, endLine: 9 });
      expect(r.content[0].text).toBe('a\nb');
    });

    test('inverted range returns empty text', async () => {
      setup('a\nb');
      const r = await run({ operation: 'get_lines', startLine: 3, endLine: 2 });
      expect(r.content[0].text).toBe('');
    });

    test('requires startLine and endLine', async () => {
      setup('a');
      await expect(run({ operation: 'get_lines', endLine: 1 })).rejects.toThrow(
        /requires:.*\bstartLine\b/
      );
      await expect(run({ operation: 'get_lines', startLine: 1 })).rejects.toThrow(
        /requires:.*\bendLine\b/
      );
    });
  });

  describe('insert_lines', () => {
    test('inserts in the middle', async () => {
      setup('a\nb');
      await run({ operation: 'insert_lines', line: 2, lines: ['x', 'y'] });
      expect(textOf()).toBe('a\nx\ny\nb');
    });

    test('inserts at the first line', async () => {
      setup('a\nb');
      await run({ operation: 'insert_lines', line: 1, lines: ['x'] });
      expect(textOf()).toBe('x\na\nb');
    });

    test('inserts after the last line (line = count + 1)', async () => {
      setup('a\nb');
      await run({ operation: 'insert_lines', line: 3, lines: ['x'] });
      expect(textOf()).toBe('a\nb\nx');
    });

    test('line far beyond the end is rejected', async () => {
      setup('a\nb');
      await expect(run({ operation: 'insert_lines', line: 9, lines: ['x'] })).rejects.toThrow(
        /out of range/
      );
      expect(textOf()).toBe('a\nb');
    });

    test('reports line count', async () => {
      setup('a');
      const r = await run({ operation: 'insert_lines', line: 1, lines: ['x', 'y'] });
      expect(r.content[0].text).toStartWith('Inserted 2 lines at line 1\nL1: x');
    });

    test('requires line and lines', async () => {
      setup('a');
      await expect(run({ operation: 'insert_lines', lines: ['x'] })).rejects.toThrow(
        /requires:.*\bline\b/
      );
      await expect(run({ operation: 'insert_lines', line: 1 })).rejects.toThrow(
        /requires:.*\blines\b/
      );
    });
  });

  describe('delete_lines', () => {
    test('deletes a middle line', async () => {
      setup('a\nb\nc');
      await run({ operation: 'delete_lines', startLine: 2, endLine: 2 });
      expect(textOf()).toBe('a\nc');
    });

    test('deletes all lines', async () => {
      setup('a\nb\nc');
      await run({ operation: 'delete_lines', startLine: 1, endLine: 3 });
      expect(textOf()).toBe('');
    });

    test('deletes the last line', async () => {
      setup('a\nb\nc');
      await run({ operation: 'delete_lines', startLine: 3, endLine: 3 });
      expect(textOf()).toBe('a\nb');
    });

    test('rejects endLine past document end', async () => {
      setup('a\nb\nc');
      await expect(run({ operation: 'delete_lines', startLine: 2, endLine: 9 })).rejects.toThrow(
        /Invalid line range/
      );
      expect(textOf()).toBe('a\nb\nc');
    });

    test('requires startLine and endLine', async () => {
      setup('a');
      await expect(run({ operation: 'delete_lines', endLine: 1 })).rejects.toThrow(
        /requires:.*\bstartLine\b/
      );
      await expect(run({ operation: 'delete_lines', startLine: 1 })).rejects.toThrow(
        /requires:.*\bendLine\b/
      );
    });
  });

  describe('move_lines', () => {
    test('moves a line down', async () => {
      setup('a\nb\nc\nd');
      await run({ operation: 'move_lines', startLine: 1, endLine: 1, targetLine: 4 });
      expect(textOf()).toBe('b\nc\na\nd');
    });

    test('moves a block up to the top', async () => {
      setup('a\nb\nc\nd');
      await run({ operation: 'move_lines', startLine: 3, endLine: 4, targetLine: 1 });
      expect(textOf()).toBe('c\nd\na\nb');
    });

    test('requires startLine, endLine and targetLine', async () => {
      setup('a\nb');
      await expect(run({ operation: 'move_lines', endLine: 1, targetLine: 1 })).rejects.toThrow(
        /requires:.*\bstartLine\b/
      );
      await expect(run({ operation: 'move_lines', startLine: 1, targetLine: 1 })).rejects.toThrow(
        /requires:.*\bendLine\b/
      );
      await expect(run({ operation: 'move_lines', startLine: 1, endLine: 1 })).rejects.toThrow(
        /requires:.*\btargetLine\b/
      );
    });
  });

  describe('errors', () => {
    test('missing document rejects with UserError', async () => {
      const p = run({ operation: 'get_lines', startLine: 1, endLine: 1 });
      await expect(p).rejects.toBeInstanceOf(UserError);
    });

    test('error message names the operation', async () => {
      setup('a');
      await expect(run({ operation: 'delete_range' })).rejects.toThrow(
        'edit.delete_range requires'
      );
    });

    test('unknown operation rejects with UserError', async () => {
      setup('a');
      await expect(run({ operation: 'bogus' })).rejects.toBeInstanceOf(UserError);
    });
  });
});
