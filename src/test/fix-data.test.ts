/**
 * Regression tests: data tool never changes bytes outside what was asked
 */

import { describe, test, expect, afterEach } from 'bun:test';
import { dataTool } from '../tools/data';
import { tiptapClient } from '../tiptap/client';

const A = 'fix-data';
const run = (args: Record<string, unknown>) =>
  dataTool.handler({ documentId: A, ...args } as never) as Promise<{ content: { text: string }[] }>;
const text = () => tiptapClient.getContent(A, 'text').replace(/\n+$/, '');
const join = (...lines: string[]) => lines.join('\n');

async function after(source: string[], args: Record<string, unknown>) {
  tiptapClient.createDocument(A, join(...source));
  await run(args);
  return text();
}

const sort = { operation: 'list_sort' };
const add = (at?: number) => ({ operation: 'list_add_item', text: 'new', at });
const set = (row: number, value = '9') => ({ operation: 'set_cell', row, col: 1, value });

afterEach(() => tiptapClient.cleanup());

describe('ordered list numbering', () => {
  test('sort keeps the start number', async () => {
    expect(await after(['1. c', '2. a', '3. b'], sort)).toBe(join('1. a', '2. b', '3. c'));
    tiptapClient.cleanup();
    expect(await after(['3. b', '4. a'], sort)).toBe(join('3. a', '4. b'));
  });

  test('toggle renumbers nothing', async () => {
    const out = await after(['1. [ ] a', '1. [ ] b'], { operation: 'list_toggle_task', item: 2 });
    expect(out).toBe(join('1. [ ] a', '1. [x] b'));
  });

  test('gap and lazy numbering is left alone', async () => {
    expect(await after(['1. a', '5. b', '9. c'], add())).toBe(
      join('1. a', '5. b', '9. c', '10. new')
    );
    tiptapClient.cleanup();
    expect(await after(['1. b', '1. a'], add())).toBe(join('1. b', '1. a', '1. new'));
    tiptapClient.cleanup();
    expect(await after(['1. c', '5. a', '9. b'], sort)).toBe(join('1. a', '5. b', '9. c'));
  });
});

describe('list extent', () => {
  test.each([
    ['fence', ['- run:', '  ```', '- not an item', '', '  ```']],
    ['deep fence', ['- run:', '', '      ```', '      - x', '      ```']],
    ['paragraph', ['- b', '', '  more about b']],
    ['lazy line', ['- b', 'wraps lazily']]
  ])('%s stays with its item', async (_, item) => {
    expect(await after([...item, '- a'], add(2))).toBe(join(...item, '- new', '- a'));
    tiptapClient.cleanup();
    expect(await after([...item, '- a'], sort)).toBe(join('- a', ...item));
  });

  test('loose lists stay one loose list', async () => {
    const loose = ['- c', '', '- a', '', '- b', '', 'end'];
    expect(await after(loose, sort)).toBe(join('- a', '', '- b', '', '- c', '', 'end'));
    tiptapClient.cleanup();
    expect(await after(loose, add())).toBe(
      join('- c', '', '- a', '', '- b', '', '- new', '', 'end')
    );
  });

  test.each(['* * *', '- - -'])('thematic break %s is not an item', async (rule) => {
    expect(await after(['- b', '- a', rule, '- c'], sort)).toBe(join('- a', '- b', rule, '- c'));
  });

  test.each([
    ['1. b', '2. a'],
    ['* b', '* a']
  ])('a different marker (%s) starts another list', async (...other) => {
    expect(await after(['- z', '- y', ...other], sort)).toBe(join('- y', '- z', ...other));
  });

  test.each([
    ['front matter', ['---', 'tags:', '- z', '- y', '---']],
    ['comment', ['<!--', '- z', '- y', '-->']],
    ['indented code', ['text', '', '    - z', '    - y']]
  ])('lists in %s are ignored', async (_, hidden) => {
    expect(await after([...hidden, '', '- b', '- a'], sort)).toBe(
      join(...hidden, '', '- a', '- b')
    );
  });

  test('tables in indented code are ignored', async () => {
    const code = ['text', '', '    | x |', '    |---|', '    | 2 |'];
    const table = ['| h |', '|---|', '| 1 |'];
    const out = await after([...code, '', ...table], set(1));
    expect(out).toBe(join(...code, '', '| h |', '|---|', '| 9 |'));
  });
});

describe('table bytes', () => {
  test('padded tables keep surplus cells', async () => {
    const odd = '| `a|b` | pipe |';
    const table = ['| head | tail |', '| ---- | ---- |', odd, '| xxxx | yyyy |'];
    expect(await after(table, set(2))).toBe(join(...table.slice(0, 3), '| 9    | yyyy |'));
    await expect(run(set(1))).rejects.toThrow('more cells than the header');
  });

  test.each([
    [['|a|b|', '|-|-|', '|1|2|', '|3|4|'], '|9|4|'],
    [['a | b', '--|--', '1 | 2', '3 | 4'], '9 | 4'],
    [['  | a | b |', '  |---|---|', '  | 1 | 2 |', '  | 3 | 4 |'], '  | 9 | 4 |'],
    [
      ['  | aaaa | b   |', '  | ---- | --- |', '  | 1    | 2   |', '  | 3    | 4   |'],
      '  | 9    | 4   |'
    ]
  ])('edited row keeps the table style (%#)', async (table, edited) => {
    expect(await after(table, set(2))).toBe(join(...table.slice(0, 3), edited).trimEnd());
  });

  test('added rows follow the indentation', async () => {
    const table = ['- item', '', '  | a |', '  |---|', '  | 1 |'];
    const out = await after(table, { operation: 'add_row', values: ['2'] });
    expect(out).toBe(join(...table, '  | 2 |'));
  });

  test.each(['- note a | b', '> x | y', '# h | i', '<div>a | b</div>'])(
    'table ends before %s',
    async (next) => {
      const table = ['| h |', '|---|', '| 2 |', '| 1 |'];
      const out = await after([...table, next], { operation: 'sort_by', col: 1 });
      expect(out).toBe(join('| h |', '|---|', '| 1 |', '| 2 |', next));
    }
  );
});

describe('list_toggle_task by text', () => {
  const doc = ['- [ ] one', '', 'text', '', '- [ ] two', '- [ ] twofold'];
  const toggle = (t: string) => ({ operation: 'list_toggle_task', text: t });

  test('searches every list', async () => {
    expect(await after(doc, toggle('twofold'))).toBe(join(...doc.slice(0, 5), '- [x] twofold'));
  });

  test('reports line numbers of several matches', async () => {
    tiptapClient.createDocument(A, join(...doc));
    await expect(run(toggle('two'))).rejects.toThrow("2 items match 'two' (lines 5, 6)");
  });

  test('lists candidates with line and heading path', async () => {
    tiptapClient.createDocument(A, join('# P', '## A', '- [ ] go now', '## B', '- [ ] go later'));
    await expect(run(toggle('go'))).rejects.toThrow(
      'L3 [P > A] - [ ] go now\n  L5 [P > B] - [ ] go later'
    );
  });
});
