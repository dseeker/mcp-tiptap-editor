/**
 * Regressions: multi-line ranges, case-insensitive offsets, unicode case transforms, select_word
 */

import { describe, test, expect, afterEach } from 'bun:test';
import { clipboardTool } from '../tools/clipboard';
import { editTool } from '../tools/edit';
import { formatTool } from '../tools/format';
import { navigateTool } from '../tools/navigate';
import { searchTool } from '../tools/search';
import { tiptapClient } from '../tiptap/client';

const ID = 'fix-text-doc';

type Handler = (args: never) => Promise<unknown>;
const run = async (tool: { handler: Handler }, args: Record<string, unknown>) =>
  (await tool.handler({ documentId: ID, ...args } as never)) as { content: { text: string }[] };

const setup = (content: string) => tiptapClient.createDocument(ID, content);
const textOf = () => tiptapClient.getContent(ID, 'text');
const range = (l1: number, c1: number, l2: number, c2: number) => ({
  from: { line: l1, column: c1 },
  to: { line: l2, column: c2 }
});
const transform = (content: string, operation: string, r: ReturnType<typeof range>) => {
  setup(content);
  return run(formatTool, { operation, range: r }).then(textOf);
};

afterEach(() => tiptapClient.cleanup());

describe('multi-line ranges keep newlines', () => {
  test('get_text_range', async () => {
    setup('hello\nworld');
    const r = await run(editTool, { operation: 'get_text_range', range: range(1, 1, 2, 6) });
    expect(r.content[0].text).toBe('hello\nworld');
  });

  test('cut_text then paste_text round-trips', async () => {
    setup('alpha\nbeta\ngamma');
    await run(clipboardTool, { operation: 'cut_text', range: range(1, 1, 3, 1) });
    expect(textOf()).toBe('gamma');
    await run(clipboardTool, { operation: 'paste_text', position: { line: 1, column: 1 } });
    expect(textOf()).toBe('alpha\nbeta\ngamma');
  });

  test('failed inverted cut_text keeps the clipboard', async () => {
    setup('abcdef');
    await run(clipboardTool, { operation: 'copy_text', range: range(1, 1, 1, 4) });
    await expect(
      run(clipboardTool, { operation: 'cut_text', range: range(1, 6, 1, 2) })
    ).rejects.toThrow('end is before start');
    await run(clipboardTool, { operation: 'paste_text', position: { line: 1, column: 7 } });
    expect(textOf()).toBe('abcdefabc');
  });

  test.each([
    ['uppercase', 'AB\nCD\nEF'],
    ['reverse', 'ba\ndc\nfe'],
    ['titlecase', 'Ab\nCd\nEf'],
    ['camelcase', 'ab\ncd\nef'],
    ['snakecase', 'ab\ncd\nef'],
    ['slugify', 'ab\ncd\nef']
  ])('%s works line by line', async (operation, expected) => {
    expect(await transform('ab\ncd\nef', operation, range(1, 1, 3, 3))).toBe(expected);
  });

  test('transforms only the selected part and keeps heading blocks', async () => {
    setup('x');
    tiptapClient.setContent(ID, '<p>one two</p><h2>three four</h2>', 'html');
    await run(formatTool, { operation: 'uppercase', range: range(1, 5, 2, 6) });
    expect(tiptapClient.getContent(ID, 'html')).toBe('<p>one TWO</p><h2>THREE four</h2>');
  });
});

describe('case-insensitive matching uses original offsets', () => {
  const content = 'İİİ keep foo bar';

  test.each([
    [
      editTool,
      { operation: 'replace_all', searchText: 'FOO', replaceText: 'X', caseSensitive: false },
      'İİİ keep X bar'
    ],
    [searchTool, { operation: 'delete_matches', searchText: 'foo' }, 'İİİ keep  bar'],
    [
      searchTool,
      { operation: 'format_matches', searchText: 'foo', format: 'bold' },
      'İİİ keep **foo** bar'
    ]
  ])('%#', async (tool, args, expected) => {
    setup(content);
    await run(tool, args);
    expect(textOf()).toBe(expected);
  });

  test('regex characters stay literal', async () => {
    setup('a.b (c) axb');
    await run(editTool, {
      operation: 'replace_all',
      searchText: 'A.B (',
      replaceText: '',
      caseSensitive: false
    });
    expect(textOf()).toBe('c) axb');
  });
});

describe('unicode text', () => {
  test.each([
    ['reverse', 'über 😀 e\u0301', 'e\u0301 😀 rebü'],
    ['titlecase', 'über café', 'Über Café'],
    ['camelcase', 'über café', 'überCafé'],
    ['snakecase', 'grün Über', 'grün_über'],
    ['kebabcase', 'grün Über', 'grün-über'],
    ['slugify', 'Über café, 😀!', 'über-café']
  ])('%s', async (operation, input, expected) => {
    expect(await transform(input, operation, range(1, 1, 1, input.length + 1))).toBe(expected);
  });

  test.each([
    ['naïve café', 1, 1, 6],
    ['naïve café', 8, 7, 11],
    ['a, 𝐀𝐁 z', 2, 4, 8],
    ['end café', 9, 5, 9],
    ['hi !!', 4, 6, 6]
  ])('select_word %s at %i', async (content, column, from, to) => {
    setup(content);
    const r = await run(navigateTool, {
      operation: 'select_word',
      position: { line: 1, column }
    });
    const nums = r.content[0].text.match(/\d+/g)!.map(Number);
    expect(nums).toEqual([1, from, 1, to]);
  });
});
