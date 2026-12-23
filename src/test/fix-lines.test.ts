/**
 * Regression tests for line-range operations (bounds, whole-document rewrites, mapped mode)
 */

import { describe, test, expect, afterEach } from 'bun:test';
import { documentTool } from '../tools/document';
import { editTool } from '../tools/edit';
import { formatTool } from '../tools/format';
import { navigateTool } from '../tools/navigate';
import { sequenceTool } from '../tools/sequence';
import { structureTool } from '../tools/structure';
import { tiptapClient } from '../tiptap/client';

const id = 'fix-lines';
type Tool = { handler: (args: never) => Promise<{ content: { text: string }[] }> };
const call = async (tool: unknown, operation: string, params: Record<string, unknown> = {}) =>
  (await (tool as Tool).handler({ documentId: id, operation, ...params } as never)).content[0].text;
const make = (text: string, format: 'text' | 'html' = 'text') =>
  tiptapClient.createDocument(id, text, format);
const text = () => tiptapClient.getContent(id, 'text') as string;
const html = () => tiptapClient.getContent(id, 'html') as string;
const range = (startLine: number, endLine: number) => ({ startLine, endLine });
const move = (startLine: number, endLine: number, targetLine: number) =>
  call(editTool, 'move_lines', { startLine, endLine, targetLine });
const patch = (operations: unknown[]) =>
  call(documentTool, 'apply_patch', { patch: { operations } });

afterEach(() => tiptapClient.cleanup());

describe('line bounds', () => {
  const bad: [string, () => Promise<string>][] = [
    ['delete 0-0', () => call(editTool, 'delete_lines', range(0, 0))],
    ['delete -1--1', () => call(editTool, 'delete_lines', range(-1, -1))],
    ['delete 3-1', () => call(editTool, 'delete_lines', range(3, 1))],
    ['delete 9-12', () => call(editTool, 'delete_lines', range(9, 12))],
    ['delete 1.5-2', () => call(editTool, 'delete_lines', range(1.5, 2))],
    ['insert 0', () => call(editTool, 'insert_lines', { line: 0, lines: ['X'] })],
    ['insert 99', () => call(editTool, 'insert_lines', { line: 99, lines: ['X'] })],
    ['move to 0', () => move(1, 1, 0)],
    ['move 0-1', () => move(0, 1, 3)],
    ['move to 99', () => move(1, 1, 99)],
    ['move into itself', () => move(1, 3, 2)],
    ['indent 0-1', () => call(formatTool, 'indent', range(0, 1))],
    ['indent 3-1', () => call(formatTool, 'indent', range(3, 1))],
    ['sort 0-2', () => call(formatTool, 'sort_lines', range(0, 2))],
    ['dedupe 5-6', () => call(formatTool, 'deduplicate_lines', range(5, 6))],
    ['toggle_comment 0-2', () => call(formatTool, 'toggle_comment', range(0, 2))],
    ['update_toc 0', () => call(structureTool, 'update_toc', { insertLine: 0 })]
  ];
  test.each(bad)('%s is rejected without a change', async (_name, run) => {
    make('a\nb\nc\nd');
    const rev = tiptapClient.getRevision(id);
    await expect(run()).rejects.toThrow(/line/i);
    expect(text()).toBe('a\nb\nc\nd');
    expect(tiptapClient.getRevision(id)).toBe(rev);
  });

  test('move to a line bordering the range is a reported no-op', async () => {
    make('a\nb\nc');
    expect(await move(1, 2, 3)).toContain('unchanged');
    expect(text()).toBe('a\nb\nc');
  });

  test('insert_lines splits entries containing newlines', async () => {
    make('one\ntwo');
    expect(await call(editTool, 'insert_lines', { line: 1, lines: ['x\ny'] })).toContain('2 lines');
    await call(editTool, 'delete_lines', range(2, 2));
    expect(text()).toBe('x\none\ntwo');
  });
});

describe('html documents keep untouched content', () => {
  const doc = '<p>keep <strong>bold</strong></p><p>a</p><p>b</p><ul><li><p>i</p></li></ul>';
  const list = '<ul><li><p>i</p></li></ul>';

  test('move_lines moves nodes', async () => {
    make(doc, 'html');
    await move(3, 3, 1);
    expect(html()).toBe(`<p>b</p><p>keep <strong>bold</strong></p><p>a</p>${list}`);
  });

  test('out-of-range delete changes nothing', async () => {
    make(doc, 'html');
    const before = html();
    await expect(call(editTool, 'delete_lines', range(9, 9))).rejects.toThrow(/line/i);
    expect(html()).toBe(before);
  });

  test('a range spanning a list is rejected', async () => {
    make('<p>a</p><ul><li><p>i</p></li></ul><p>b</p>', 'html');
    const before = html();
    await expect(call(editTool, 'delete_lines', range(1, 2))).rejects.toThrow(/list/i);
    await expect(move(1, 2, 3)).rejects.toThrow(/list/i);
    expect(html()).toBe(before);
  });

  test('indent keeps marks', async () => {
    make(doc, 'html');
    await call(formatTool, 'indent', range(1, 3));
    expect(html()).toContain('<strong>bold</strong>');
    expect(html()).toContain(list);
  });
});

describe('whole-document rewrites add no trailing line', () => {
  const cases: [string, string, Record<string, unknown>, string][] = [
    ['sort_lines', 'b\na', range(1, 2), 'a\nb'],
    ['indent', 'a', range(1, 1), '  a'],
    ['dedent', 'a', range(1, 1), 'a'],
    ['toggle_comment', 'a', range(1, 1), '// a'],
    ['to_list', 'a', { ...range(1, 1), listType: 'bullet' }, '- a'],
    ['toggle_list_type', '- a', range(1, 1), '1. a'],
    ['wrap_quote', 'a', range(1, 1), '> a'],
    ['extract_quote', '> a', range(1, 1), 'a'],
    ['deduplicate_lines', 'a\na', range(1, 2), 'a']
  ];
  test.each(cases)('%s', async (operation, before, params, after) => {
    make(before);
    await call(formatTool, operation, params);
    expect(text()).toBe(after);
  });

  test('auto_format_code only changes the fence opener', async () => {
    make('```\nconst a = 1;\n```');
    await call(structureTool, 'auto_format_code');
    expect(text()).toBe('```javascript\nconst a = 1;\n```');
  });
});

describe('apply_patch operations', () => {
  const del = (line: number) => ({ type: 'delete', line });
  const ins = (line: number, content: string) => ({ type: 'insert', line, content });
  const rep = (line: number, content: string) => ({ type: 'replace', line, content });

  test.each([
    [[del(0)]],
    [[del(99), rep(1, 'Z')]],
    [[rep(99, 'N')]],
    [[ins(-1, 'N')]],
    [[rep(2, 'x'), del(2)]]
  ])('rejects %j and changes nothing', async (operations) => {
    make('a\nb\nc');
    await expect(patch(operations)).rejects.toThrow(/operation \d/i);
    expect(text()).toBe('a\nb\nc');
  });

  test('replace on a one-line document', async () => {
    make('a');
    await patch([rep(1, 'A')]);
    expect(text()).toBe('A');
  });

  test.each([
    [[ins(2, 'I'), del(2)], '1\nI\n3'],
    [[del(2), ins(2, 'I')], '1\nI\n3'],
    [[ins(2, 'I'), rep(2, 'R')], '1\nI\nR\n3'],
    [[ins(2, 'A'), ins(2, 'B')], '1\nA\nB\n2\n3'],
    [[ins(4, 'E'), del(3)], '1\n2\nE']
  ])('line numbers refer to the original: %j', async (operations, after) => {
    make('1\n2\n3');
    await patch(operations);
    expect(text()).toBe(after);
  });
});

describe('mapped mode line operations', () => {
  const run = (operations: unknown[]) =>
    sequenceTool.handler({ documentId: id, operations, mode: 'mapped' } as never);
  const step = (tool: string, operation: string, params: Record<string, unknown>) => ({
    tool,
    operation,
    params
  });
  const del = (a: number, b = a) => step('edit', 'delete_lines', range(a, b));
  const indent = (a: number, b = a) => step('format', 'indent', range(a, b));
  const moveStep = (a: number, b: number, targetLine: number) =>
    step('edit', 'move_lines', { ...range(a, b), targetLine });
  const doc = 'L1\nL2\nL3\nL4\nL5\nL6';

  test.each([
    ['delete twice', [del(3), del(3)]],
    ['delete inside deleted', [del(2, 3), del(3)]],
    ['indent deleted', [del(3), indent(3)]],
    ['delete moved', [moveStep(1, 1, 7), del(1)]],
    ['indent moved', [moveStep(4, 5, 1), indent(4)]],
    [
      'indent sorted',
      [step('format', 'sort_lines', { ...range(1, 2), descending: true }), indent(1)]
    ]
  ])('%s throws and rolls back', async (_name, operations) => {
    make(doc);
    await expect(run(operations)).rejects.toThrow(/deleted/);
    expect(text()).toBe(doc);
  });

  test('partly deleted range clamps to survivors', async () => {
    make(doc);
    await run([del(2), indent(1, 3)]);
    expect(text()).toBe('  L1\n  L3\nL4\nL5\nL6');
  });

  test('unmoved and rewritten lines stay addressable', async () => {
    make(doc);
    await run([moveStep(1, 1, 7), indent(3), indent(3), del(6)]);
    expect(text()).toBe('L2\n    L3\nL4\nL5\nL1');
  });

  test('insert point at a deleted line stays valid', async () => {
    make(doc);
    await run([del(6), step('edit', 'insert_lines', { line: 6, lines: ['X'] })]);
    expect(text()).toBe('L1\nL2\nL3\nL4\nL5\nX');
  });
});

describe('move_block', () => {
  test('rejects an out-of-range target', async () => {
    make('# A\nx\n# B\ny');
    await expect(
      call(navigateTool, 'move_block', { headingText: 'A', targetLine: 99 })
    ).rejects.toThrow(/line/i);
    expect(text()).toBe('# A\nx\n# B\ny');
  });
});

describe('one-step rewrites of many lines', () => {
  const numbered = (n: number) => Array.from({ length: n }, (_, i) => `item ${i + 1}`).join('\n');

  test('indent over many lines is one undo step and redoes', async () => {
    const doc = numbered(500);
    make(doc);
    await call(formatTool, 'indent', range(1, 500));
    const indented = text();
    expect(indented.split('\n').every((line) => line.startsWith('  item'))).toBe(true);
    tiptapClient.undo(id);
    expect(text()).toBe(doc);
    tiptapClient.redo(id);
    expect(text()).toBe(indented);
  });

  test('mapped mode keeps positions between the edits of a large bulk step', async () => {
    make(numbered(500));
    const step = (tool: string, operation: string, params: Record<string, unknown>) => ({
      tool,
      operation,
      params
    });
    const operations = [
      step('edit', 'bulk', { pattern: 'item', replacement: 'entry!!', dryRun: false }),
      step('edit', 'insert_text', { position: { line: 300, column: 6 }, text: '#' }),
      step('edit', 'delete_lines', range(2, 2))
    ];
    await sequenceTool.handler({ documentId: id, mode: 'mapped', operations } as never);
    const lines = text().split('\n');
    expect(lines).toHaveLength(499);
    expect(lines[0]).toBe('entry!! 1');
    expect(lines[298]).toBe('entry!! #300');
  });

  test('deduplicate_lines then undo restores a document with a lone CR', async () => {
    const doc = '```js\nTitle\nTitle\ntrail  \n\na\rb\n1. one\n\na\rb';
    make(doc);
    await call(formatTool, 'deduplicate_lines', range(1, 9));
    expect(text()).toBe('```js\nTitle\ntrail  \n\na\rb\n1. one');
    tiptapClient.undo(id);
    expect(text()).toBe(doc);
  });
});
