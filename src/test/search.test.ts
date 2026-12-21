import { describe, test, expect, beforeEach, afterEach } from 'bun:test';
import { UserError } from 'fastmcp';
import { searchTool } from '../tools/search';
import { tiptapClient } from '../tiptap/client';

const DOC = 'search-doc';
const run = (args: Record<string, unknown>) => searchTool.handler({ documentId: DOC, ...args });
type ToolResult = { content: Array<{ text: string }> };
const textOf = (result: ToolResult) => result.content[0].text as string;

describe('search tool', () => {
  beforeEach(() => {
    tiptapClient.createDocument(DOC, '# Title\n\nHello world\nhello again\n\n## Section\n\nBye');
  });
  afterEach(() => tiptapClient.cleanup());

  describe('find_text', () => {
    test('finds all occurrences case-insensitively by default', async () => {
      const text = textOf(await run({ operation: 'find_text', searchText: 'hello' }));
      expect(text).toContain('2 matches');
      expect(text).toContain('L3:C1');
      expect(text).toContain('L4:C1');
    });

    test('honours caseSensitive', async () => {
      const text = textOf(
        await run({ operation: 'find_text', searchText: 'hello', caseSensitive: true })
      );
      expect(text).toContain('1 match\n');
    });

    test('reports no matches', async () => {
      const text = textOf(await run({ operation: 'find_text', searchText: 'zzz' }));
      expect(text).toContain('No occurrences of "zzz" found');
    });

    test('requires searchText', async () => {
      await expect(run({ operation: 'find_text' })).rejects.toBeInstanceOf(UserError);
    });
  });

  describe('find_heading', () => {
    test('finds heading by text', async () => {
      const text = textOf(await run({ operation: 'find_heading', text: 'Section' }));
      expect(text).toContain('at line 6');
      expect(text).toContain('level 2');
    });

    test('finds heading by text and level', async () => {
      const text = textOf(await run({ operation: 'find_heading', text: 'Title', level: 1 }));
      expect(text).toContain('Found heading "Title"');
    });

    test('reports not found for wrong level or text', async () => {
      expect(textOf(await run({ operation: 'find_heading', text: 'Title', level: 3 }))).toContain(
        'not found'
      );
      expect(textOf(await run({ operation: 'find_heading', text: 'Nope' }))).toContain('not found');
    });

    test('requires text', async () => {
      await expect(run({ operation: 'find_heading' })).rejects.toBeInstanceOf(UserError);
    });
  });

  describe('format_matches', () => {
    test('applies formatting to all matches', async () => {
      const text = textOf(
        await run({ operation: 'format_matches', searchText: 'hello', format: 'bold' })
      );
      expect(text).toBe('Applied bold formatting to 2 occurrences of "hello"');
    });

    test('format_matches wraps each match in <strong>', async () => {
      await run({ operation: 'format_matches', searchText: 'hello', format: 'bold' });
      const html = tiptapClient.getContent(DOC, 'html') as string;
      expect(html.match(/<strong>/g)).toHaveLength(2);
      expect(html.toLowerCase()).toContain('<strong>hello</strong>');
    });

    test('respects caseSensitive and reports zero matches', async () => {
      const text = textOf(
        await run({
          operation: 'format_matches',
          searchText: 'HELLO',
          format: 'italic',
          caseSensitive: true
        })
      );
      expect(text).toContain('to 0 occurrences');
    });

    test('requires searchText and format', async () => {
      await expect(run({ operation: 'format_matches', format: 'bold' })).rejects.toBeInstanceOf(
        UserError
      );
      await expect(
        run({ operation: 'format_matches', searchText: 'hello' })
      ).rejects.toBeInstanceOf(UserError);
    });
  });

  describe('delete_matches', () => {
    test('deletes all matches', async () => {
      const text = textOf(await run({ operation: 'delete_matches', searchText: 'hello' }));
      expect(text).toBe('Deleted 2 occurrences of "hello"');
      expect(tiptapClient.findText(DOC, 'hello', false)).toHaveLength(0);
    });

    test('case-sensitive delete removes only exact matches', async () => {
      await run({ operation: 'delete_matches', searchText: 'hello', caseSensitive: true });
      expect(tiptapClient.findText(DOC, 'hello', false)).toHaveLength(1);
    });

    test('zero matches deletes nothing', async () => {
      const before = tiptapClient.getContent(DOC, 'text');
      expect(textOf(await run({ operation: 'delete_matches', searchText: 'zzz' }))).toContain(
        'Deleted 0 occurrences'
      );
      expect(tiptapClient.getContent(DOC, 'text')).toBe(before);
    });

    test('requires searchText', async () => {
      await expect(run({ operation: 'delete_matches' })).rejects.toBeInstanceOf(UserError);
    });
  });

  describe('get_changes', () => {
    test('reports no changes on a fresh document', async () => {
      expect(tiptapClient.getChangedLines(DOC)).toEqual([]);
    });

    test('lists changed lines after an edit', async () => {
      await run({ operation: 'delete_matches', searchText: 'Bye' });
      expect(textOf(await run({ operation: 'get_changes' }))).toContain('Changed lines:');
    });
  });

  describe('errors', () => {
    test('rejects with UserError for a missing document', async () => {
      await expect(
        searchTool.handler({ documentId: 'nope', operation: 'get_changes' })
      ).rejects.toBeInstanceOf(UserError);
    });

    test('rejects with UserError for an unknown operation', async () => {
      await expect(run({ operation: 'bogus' })).rejects.toBeInstanceOf(UserError);
    });
  });
});
