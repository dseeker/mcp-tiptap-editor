import { describe, test, expect, beforeEach, afterEach } from 'bun:test';
import { UserError } from 'fastmcp';
import { clipboardTool } from '../tools/clipboard';
import { tiptapClient } from '../tiptap/client';

const DOC = 'clip-doc';
const OTHER = 'clip-other';
const run = (args: Record<string, unknown>, documentId = DOC) =>
  clipboardTool.handler({ documentId, ...args });
type ToolResult = { content: Array<{ text: string }> };
const textOf = (result: ToolResult) => result.content[0].text as string;
const pos = (line: number, column: number) => ({ line, column });
const range = (a: [number, number], b: [number, number]) => ({
  from: pos(...a),
  to: pos(...b)
});
const docText = (id = DOC) => tiptapClient.getContent(id, 'text') as string;

describe('clipboard tool', () => {
  beforeEach(() => {
    tiptapClient.createDocument(DOC, 'Hello world\nSecond line');
  });
  afterEach(() => tiptapClient.cleanup());

  describe('text operations', () => {
    test('copy_text keeps the source intact', async () => {
      const text = textOf(await run({ operation: 'copy_text', range: range([1, 1], [1, 6]) }));
      expect(text).toBe('Copied text from 1:1 to 1:6 (5 characters)');
      expect(docText()).toContain('Hello world');
    });

    test('cut_text removes the range', async () => {
      const text = textOf(await run({ operation: 'cut_text', range: range([1, 1], [1, 7]) }));
      expect(text).toContain('(6 characters)');
      expect(docText()).toContain('world');
      expect(docText()).not.toContain('Hello');
    });

    test('copy then paste duplicates text', async () => {
      await run({ operation: 'copy_text', range: range([1, 1], [1, 6]) });
      const text = textOf(await run({ operation: 'paste_text', position: pos(2, 1) }));
      expect(text).toBe('Pasted text at 2:1');
      expect(docText()).toContain('HelloSecond line');
    });

    test('cut then paste moves text', async () => {
      await run({ operation: 'cut_text', range: range([1, 1], [1, 7]) });
      await run({ operation: 'paste_text', position: pos(2, 1) });
      expect(docText()).toContain('Hello Second line');
    });

    test('requires range and position', async () => {
      await expect(run({ operation: 'cut_text' })).rejects.toBeInstanceOf(UserError);
      await expect(run({ operation: 'copy_text' })).rejects.toBeInstanceOf(UserError);
      await expect(run({ operation: 'paste_text' })).rejects.toBeInstanceOf(UserError);
    });

    test('paste with empty clipboard rejects', async () => {
      await expect(run({ operation: 'paste_text', position: pos(1, 1) })).rejects.toBeInstanceOf(
        UserError
      );
    });

    test('invalid position rejects', async () => {
      await expect(
        run({ operation: 'copy_text', range: range([99, 1], [99, 5]) })
      ).rejects.toBeInstanceOf(UserError);
    });
  });

  describe('block operations', () => {
    beforeEach(() => {
      tiptapClient.createDocument(
        'blocks',
        '# Intro\n\nIntro body\n\n## Details\n\nDetail body\n\n# End\n\nEnd body'
      );
    });

    test('copy_block leaves the document unchanged', async () => {
      const before = docText('blocks');
      const text = textOf(await run({ operation: 'copy_block', headingText: 'Details' }, 'blocks'));
      expect(text).toContain('Copied block "Details"');
      expect(docText('blocks')).toBe(before);
    });

    test('cut_block removes the block', async () => {
      const text = textOf(
        await run({ operation: 'cut_block', headingText: 'Details', level: 2 }, 'blocks')
      );
      expect(text).toContain('Cut block "Details"');
      expect(docText('blocks')).not.toContain('Detail body');
      expect(docText('blocks')).toContain('End body');
    });

    test('cut_block then paste_block relocates it', async () => {
      await run({ operation: 'cut_block', headingText: 'Details' }, 'blocks');
      const text = textOf(await run({ operation: 'paste_block', line: 1 }, 'blocks'));
      expect(text).toBe('Pasted block at line 1\n4 lines pasted, nothing else changed');
      expect(docText('blocks')).toContain('Detail body');
    });

    test('unknown heading rejects', async () => {
      await expect(
        run({ operation: 'copy_block', headingText: 'Missing' }, 'blocks')
      ).rejects.toBeInstanceOf(UserError);
    });

    test('requires headingText and line', async () => {
      await expect(run({ operation: 'cut_block' }, 'blocks')).rejects.toBeInstanceOf(UserError);
      await expect(run({ operation: 'copy_block' }, 'blocks')).rejects.toBeInstanceOf(UserError);
      await expect(run({ operation: 'paste_block' }, 'blocks')).rejects.toBeInstanceOf(UserError);
    });

    test('paste_block with empty clipboard rejects', async () => {
      await expect(run({ operation: 'paste_block', line: 1 }, 'blocks')).rejects.toBeInstanceOf(
        UserError
      );
    });
  });

  describe('clipboard isolation', () => {
    test('each document has its own clipboard', async () => {
      tiptapClient.createDocument(OTHER, 'Other doc');
      await run({ operation: 'copy_text', range: range([1, 1], [1, 6]) });

      await expect(
        run({ operation: 'paste_text', position: pos(1, 1) }, OTHER)
      ).rejects.toBeInstanceOf(UserError);

      await run({ operation: 'copy_text', range: range([1, 1], [1, 6]) }, OTHER);
      await run({ operation: 'paste_text', position: pos(2, 1) });
      expect(docText()).toContain('HelloSecond line');
      expect(docText(OTHER)).toBe('Other doc');
    });
  });

  describe('errors', () => {
    test('missing document rejects', async () => {
      await expect(
        run({ operation: 'copy_text', range: range([1, 1], [1, 2]) }, 'nope')
      ).rejects.toBeInstanceOf(UserError);
    });

    test('unknown operation rejects', async () => {
      await expect(run({ operation: 'bogus' })).rejects.toBeInstanceOf(UserError);
    });
  });
});
