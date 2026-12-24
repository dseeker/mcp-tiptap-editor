/**
 * Tests for every operation of the data tool
 */

import { describe, test, expect, afterEach } from 'bun:test';
import { dataTool } from '../tools/data';
import { historyTool } from '../tools/history';
import { tiptapClient } from '../tiptap/client';

const A = 'data-a';
const run = (args: Record<string, unknown>) =>
  dataTool.handler({ documentId: A, ...args } as never) as Promise<{ content: { text: string }[] }>;
const msg = async (args: Record<string, unknown>) => (await run(args)).content[0].text;
const text = () => tiptapClient.getContent(A, 'text').replace(/\n+$/, '');
const make = (...lines: string[]) => tiptapClient.createDocument(A, lines.join('\n'));

const COMPACT = ['# T', '| Name | Qty |', '|---|:-:|', '| b | 10 |', '| a | 9 |', '| c | 100 |'];
const PADDED = ['| Name | Qty |', '| ---- | --: |', '| bob  | 10  |', '| al   | 9   |'];

describe('data tool: tables', () => {
  afterEach(() => tiptapClient.cleanup());

  test('table_get lists rows with numbers', async () => {
    make(...COMPACT);
    const out = await msg({ operation: 'table_get' });
    expect(out).toContain('#|Name|Qty');
    expect(out).toContain('1|b|10');
    expect(out).toContain('3|c|100');
  });

  test('set_cell by header name keeps alignment row and other rows', async () => {
    make(...COMPACT);
    const out = await msg({ operation: 'set_cell', row: 2, col: 'qty', value: '5' });
    expect(out).toBe("set_cell r2 c2 '5' (table 1, L2-6)");
    expect(text()).toBe(COMPACT.join('\n').replace('| a | 9 |', '| a | 5 |'));
  });

  test('pipes are escaped', async () => {
    make(...COMPACT);
    await run({ operation: 'set_cell', row: 1, col: 1, value: 'x|y' });
    expect(text()).toContain('| x\\|y | 10 |');
    expect(await msg({ operation: 'table_get' })).toContain('1|x\\|y|10');
  });

  test('add_row by array, by object, at position', async () => {
    make(...COMPACT);
    await run({ operation: 'add_row', values: ['d', '1'] });
    await run({ operation: 'add_row', values: { qty: '7', NAME: 'e' }, at: 1 });
    const lines = text().split('\n');
    expect(lines[3]).toBe('| e | 7 |');
    expect(lines[lines.length - 1]).toBe('| d | 1 |');
    expect(lines[2]).toBe('|---|:-:|');
  });

  test('delete_row and out-of-range error', async () => {
    make(...COMPACT);
    await run({ operation: 'delete_row', row: 1 });
    expect(text()).not.toContain('| b | 10 |');
    await expect(run({ operation: 'delete_row', row: 9 })).rejects.toThrow('row 9 not found');
  });

  test('sort_by text and numeric desc', async () => {
    make(...COMPACT);
    await run({ operation: 'sort_by', col: 'Name' });
    expect(text().split('\n').slice(3)).toEqual(['| a | 9 |', '| b | 10 |', '| c | 100 |']);
    await run({ operation: 'sort_by', col: 2, numeric: true, desc: true });
    expect(text().split('\n').slice(3)).toEqual(['| c | 100 |', '| b | 10 |', '| a | 9 |']);
  });

  test('unknown column names the columns', async () => {
    make(...COMPACT);
    await expect(run({ operation: 'set_cell', row: 1, col: 'zzz', value: 'x' })).rejects.toThrow(
      'column not found: zzz (columns: Name, Qty)'
    );
  });

  test('tables in fenced code are ignored; nth and within select', async () => {
    make(
      '```',
      '| x | y |',
      '|---|---|',
      '| 1 | 2 |',
      '```',
      '# A',
      ...PADDED,
      '# B',
      ...COMPACT.slice(1)
    );
    expect(await msg({ operation: 'table_get' })).toContain('table 1 L7-10');
    expect(await msg({ operation: 'table_get', nth: 2 })).toContain('1|b|10');
    expect(await msg({ operation: 'table_get', within: 'B' })).toContain('1|b|10');
    await expect(run({ operation: 'table_get', nth: 3 })).rejects.toThrow('table 3 not found');
    expect(await msg({ operation: 'table_get', line: 12 })).toContain('1|b|10');
  });

  test('padded table stays aligned after edits (re-padded to new widths)', async () => {
    make('| Name  | Qty |', '| ----- | --: |', '| bob   |  10 |', '| al    |   9 |');
    await run({ operation: 'set_cell', row: 2, col: 'Name', value: 'alexander' });
    expect(text()).toBe(
      [
        '| Name      | Qty |',
        '| --------- | --: |',
        '| bob       |  10 |',
        '| alexander |   9 |'
      ].join('\n')
    );
    await run({ operation: 'add_row', values: ['x', '1234'] });
    expect(text().split('\n').slice(-1)[0]).toBe('| x         | 1234 |');
    expect(text().split('\n')[1]).toBe('| --------- | ---: |');
  });

  test('each op is one undo step', async () => {
    make(...COMPACT);
    const before = text();
    await run({ operation: 'sort_by', col: 'Name' });
    await historyTool.handler({ documentId: A, operation: 'undo' } as never);
    expect(text()).toBe(before);
  });
});

describe('data tool: lists', () => {
  afterEach(() => tiptapClient.cleanup());

  test('list_add_item appends, inserts at, adds task', async () => {
    make('intro', '', '- a', '- b', '', 'end');
    await run({ operation: 'list_add_item', text: 'c' });
    await run({ operation: 'list_add_item', text: 'z', at: 1, task: true });
    expect(text()).toBe(['intro', '', '- [ ] z', '- a', '- b', '- c', '', 'end'].join('\n'));
  });

  test('list_add_item after names the item by its text, in any list', async () => {
    make('- x', '', 'mid', '', '- item 1', '- item 10', '- [ ] todo');
    await run({ operation: 'list_add_item', text: 'new', after: 'item 1' });
    await run({ operation: 'list_add_item', text: 'last', after: '- [ ] TODO' });
    expect(text()).toBe(
      ['- x', '', 'mid', '', '- item 1', '- new', '- item 10', '- [ ] todo', '- last'].join('\n')
    );
  });

  test('list_add_item after refuses an unclear anchor and changes nothing', async () => {
    const lines = ['- a', '  - inner', '- b', '', 'mid', '', '1. a', '2. c'];
    make(...lines);
    const add = (params: object) => run({ operation: 'list_add_item', text: 'n', ...params });
    await expect(add({ after: 'zzz' })).rejects.toThrow("no item matching 'zzz'");
    await expect(add({ after: 'a' })).rejects.toThrow('2 items match');
    await expect(add({ after: 'inner' })).rejects.toThrow('nested item (line 2)');
    await expect(add({ after: 'b', at: 1 })).rejects.toThrow('not both');
    await expect(add({ after: ' ' })).rejects.toThrow('must name an item');
    expect(text()).toBe(lines.join('\n'));
    await add({ after: 'a', line: 7 });
    expect(text()).toEndWith('1. a\n2. n\n3. c');
  });

  test('ordered lists are renumbered', async () => {
    make('1. x', '2. y');
    await run({ operation: 'list_add_item', text: 'w', at: 1 });
    expect(text()).toBe('1. w\n2. x\n3. y');
  });

  test('list_toggle_task by index and text, both directions', async () => {
    make('- [ ] one', '- [x] two');
    expect(await msg({ operation: 'list_toggle_task', item: 1 })).toContain('-> [x]');
    await run({ operation: 'list_toggle_task', text: 'TWO' });
    expect(text()).toBe('- [x] one\n- [ ] two');
    await expect(run({ operation: 'list_toggle_task', text: 'nope' })).rejects.toThrow(
      "no item matching 'nope'"
    );
  });

  test('toggle on non-task errors', async () => {
    make('- plain');
    await expect(run({ operation: 'list_toggle_task', item: 1 })).rejects.toThrow('not a task');
  });

  test('nested items keep indent: add, toggle, sort within top level', async () => {
    make('- b', '  - [ ] b2', '  - b1', '- a', '    code under a');
    await run({ operation: 'list_add_item', text: 'c' });
    await run({ operation: 'list_sort' });
    expect(text()).toBe(
      ['- a', '    code under a', '- b', '  - [ ] b2', '  - b1', '- c'].join('\n')
    );
    await run({ operation: 'list_toggle_task', line: 4, text: 'b2' });
    expect(text()).toContain('- b\n  - [x] b2\n  - b1');
  });

  test('list_sort sorts items; fenced lists ignored', async () => {
    make('```', '- q', '```', '- b', '- a');
    await run({ operation: 'list_sort' });
    expect(text()).toBe(['```', '- q', '```', '- a', '- b'].join('\n'));
    await run({ operation: 'list_sort', desc: true });
    expect(text().split('\n').slice(3)).toEqual(['- b', '- a']);
  });
});
