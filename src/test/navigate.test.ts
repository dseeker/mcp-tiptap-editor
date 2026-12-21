/**
 * Tests for the navigate tool (heading navigation, blocks, selections)
 */

import { describe, test, expect, afterEach } from 'bun:test';
import { UserError } from 'fastmcp';
import { navigateTool } from '../tools/navigate';
import { editTool } from '../tools/edit';
import { tiptapClient } from '../tiptap/client';

const DOC_ID = 'nav-doc';
const OUTLINE = '# A\ntext a\n## B\ntext b\n## C\nx\n# D\nlast';

const navigate = async (args: Record<string, unknown>, documentId = DOC_ID): Promise<string> => {
  const result = await navigateTool.handler({ documentId, ...args });
  return result.content[0].text;
};

const lines = async (): Promise<string[]> => {
  const result = await editTool.handler({
    documentId: DOC_ID,
    operation: 'get_lines',
    startLine: 1,
    endLine: 8
  });
  return result.content[0].text.split('\n');
};

describe('navigate tool', () => {
  afterEach(() => {
    tiptapClient.cleanup();
  });

  describe('get_next', () => {
    test('finds the next heading', async () => {
      tiptapClient.createDocument(DOC_ID, OUTLINE);
      expect(await navigate({ operation: 'get_next', fromLine: 1 })).toBe(
        'Next heading: "B" at line 3 (level 2)'
      );
    });

    test('filters by level', async () => {
      tiptapClient.createDocument(DOC_ID, OUTLINE);
      expect(await navigate({ operation: 'get_next', fromLine: 1, level: 1 })).toBe(
        'Next heading: "D" at line 7 (level 1)'
      );
    });

    test('reports none after the last heading', async () => {
      tiptapClient.createDocument(DOC_ID, OUTLINE);
      expect(await navigate({ operation: 'get_next', fromLine: 7 })).toBe('No next heading found');
    });

    test('reports none for a level that does not exist', async () => {
      tiptapClient.createDocument(DOC_ID, OUTLINE);
      expect(await navigate({ operation: 'get_next', fromLine: 1, level: 4 })).toBe(
        'No next heading found at level 4'
      );
    });

    test('reports none in an empty document', async () => {
      tiptapClient.createDocument(DOC_ID, '');
      expect(await navigate({ operation: 'get_next', fromLine: 1 })).toBe('No next heading found');
    });
  });

  describe('get_previous', () => {
    test('finds the previous heading', async () => {
      tiptapClient.createDocument(DOC_ID, OUTLINE);
      expect(await navigate({ operation: 'get_previous', fromLine: 7 })).toBe(
        'Previous heading: "C" at line 5 (level 2)'
      );
    });

    test('filters by level', async () => {
      tiptapClient.createDocument(DOC_ID, OUTLINE);
      expect(await navigate({ operation: 'get_previous', fromLine: 7, level: 1 })).toBe(
        'Previous heading: "A" at line 1 (level 1)'
      );
    });

    test('reports none on the first line', async () => {
      tiptapClient.createDocument(DOC_ID, OUTLINE);
      expect(await navigate({ operation: 'get_previous', fromLine: 1 })).toBe(
        'No previous heading found'
      );
    });

    test('reports none with level in an empty document', async () => {
      tiptapClient.createDocument(DOC_ID, '');
      expect(await navigate({ operation: 'get_previous', fromLine: 1, level: 2 })).toBe(
        'No previous heading found at level 2'
      );
    });
  });

  describe('get_parent', () => {
    test('finds the parent heading', async () => {
      tiptapClient.createDocument(DOC_ID, OUTLINE);
      expect(await navigate({ operation: 'get_parent', fromLine: 4 })).toBe(
        'Parent heading: "A" at line 1 (level 1)'
      );
    });

    test('reports top level when there is no parent', async () => {
      tiptapClient.createDocument(DOC_ID, OUTLINE);
      expect(await navigate({ operation: 'get_parent', fromLine: 1 })).toBe(
        'No parent heading found (at top level)'
      );
    });
  });

  describe('get_siblings', () => {
    test('lists sibling headings', async () => {
      tiptapClient.createDocument(DOC_ID, OUTLINE);
      expect(await navigate({ operation: 'get_siblings', fromLine: 3 })).toBe(
        'Found 2 sibling headings:\n  Line 3: B (h2)\n  Line 5: C (h2)'
      );
    });

    test('reports none in a document without headings', async () => {
      tiptapClient.createDocument(DOC_ID, 'plain\ntext');
      expect(await navigate({ operation: 'get_siblings', fromLine: 1 })).toBe(
        'No sibling headings found'
      );
    });
  });

  describe('get_boundaries', () => {
    test('returns the block range of a heading', async () => {
      tiptapClient.createDocument(DOC_ID, OUTLINE);
      expect(await navigate({ operation: 'get_boundaries', startLine: 3 })).toBe(
        'Block boundaries: lines 3-4'
      );
    });

    test('rejects a line beyond the document', async () => {
      tiptapClient.createDocument(DOC_ID, OUTLINE);
      await expect(navigate({ operation: 'get_boundaries', startLine: 99 })).rejects.toThrow(
        /out of range/
      );
    });
  });

  describe('get_block', () => {
    test('returns the block text', async () => {
      tiptapClient.createDocument(DOC_ID, OUTLINE);
      expect(await navigate({ operation: 'get_block', headingText: 'B' })).toBe('## B\ntext b');
    });

    test('reports a missing heading', async () => {
      tiptapClient.createDocument(DOC_ID, OUTLINE);
      expect(await navigate({ operation: 'get_block', headingText: 'Zed' })).toBe(
        'Block "Zed" not found'
      );
    });

    test('reports a missing heading at a level', async () => {
      tiptapClient.createDocument(DOC_ID, OUTLINE);
      expect(await navigate({ operation: 'get_block', headingText: 'B', level: 1 })).toBe(
        'Block "B" (level 1) not found'
      );
    });
  });

  describe('move_block', () => {
    test('moves a block to the target line', async () => {
      tiptapClient.createDocument(DOC_ID, OUTLINE);
      expect(await navigate({ operation: 'move_block', headingText: 'D', targetLine: 3 })).toBe(
        'Moved block "D" to line 3'
      );
      expect(await lines()).toEqual([
        '# A',
        'text a',
        '# D',
        'last',
        '## B',
        'text b',
        '## C',
        'x'
      ]);
    });

    test('fails for an unknown heading', async () => {
      tiptapClient.createDocument(DOC_ID, OUTLINE);
      await expect(
        navigate({ operation: 'move_block', headingText: 'Zed', targetLine: 1 })
      ).rejects.toThrow(UserError);
    });
  });

  describe('select_paragraph', () => {
    test('selects the paragraph containing the line', async () => {
      tiptapClient.createDocument(DOC_ID, OUTLINE);
      expect(await navigate({ operation: 'select_paragraph', line: 2 })).toMatch(
        /^Selected paragraph: lines \d+-\d+$/
      );
    });

    test('rejects a line out of range', async () => {
      tiptapClient.createDocument(DOC_ID, OUTLINE);
      await expect(navigate({ operation: 'select_paragraph', line: 99 })).rejects.toThrow(
        'out of range'
      );
    });
  });

  describe('select_word', () => {
    test('selects the word at a position', async () => {
      tiptapClient.createDocument(DOC_ID, OUTLINE);
      expect(
        await navigate({ operation: 'select_word', position: { line: 2, column: 2 } })
      ).toMatch(/^Selected word: \d+:\d+ to \d+:\d+$/);
    });

    test('rejects a line out of range', async () => {
      tiptapClient.createDocument(DOC_ID, OUTLINE);
      await expect(
        navigate({ operation: 'select_word', position: { line: 99, column: 1 } })
      ).rejects.toThrow(UserError);
    });
  });

  describe('expand_selection', () => {
    test('expands a range', async () => {
      tiptapClient.createDocument(DOC_ID, OUTLINE);
      const range = { from: { line: 2, column: 1 }, to: { line: 2, column: 2 } };
      expect(await navigate({ operation: 'expand_selection', range })).toMatch(
        /^Expanded selection: \d+:\d+ to \d+:\d+$/
      );
    });
  });

  describe('error handling', () => {
    const MISSING_PARAMS: Array<[string, Record<string, unknown>, string]> = [
      ['get_next', {}, 'requires: fromLine'],
      ['get_previous', {}, 'requires: fromLine'],
      ['get_parent', {}, 'requires: fromLine'],
      ['get_siblings', {}, 'requires: fromLine'],
      ['get_boundaries', {}, 'requires: startLine'],
      ['get_block', {}, 'requires: headingText'],
      ['move_block', { targetLine: 1 }, 'requires: headingText'],
      ['move_block', { headingText: 'A' }, 'requires: targetLine'],
      ['select_paragraph', {}, 'requires: line'],
      ['select_word', {}, 'requires: position'],
      ['expand_selection', {}, 'requires: range']
    ];

    test.each(MISSING_PARAMS)('%s rejects missing params', async (operation, extra, message) => {
      tiptapClient.createDocument(DOC_ID, OUTLINE);
      const promise = navigate({ operation, ...extra });
      await expect(promise).rejects.toThrow(UserError);
      await expect(navigate({ operation, ...extra })).rejects.toThrow(message);
    });

    test('rejects an unknown operation', async () => {
      tiptapClient.createDocument(DOC_ID, OUTLINE);
      await expect(navigate({ operation: 'bogus' })).rejects.toThrow('Unknown operation: bogus');
    });

    test('rejects a missing document', async () => {
      await expect(navigate({ operation: 'get_next', fromLine: 1 }, 'nope')).rejects.toThrow(
        UserError
      );
    });
  });
});
