import { afterEach, describe, expect, test } from 'bun:test';
import { toolRegistry, wrapHandler } from '../tools/index.js';
import { tiptapClient } from '../tiptap/client.js';

type Result = { content: Array<{ text: string }> };

const DOC = `# Book

intro

## Setup

first one
goes on

second

\`\`\`js
a

b
\`\`\`

third

### Notes

only

## Terms

Used here.

- b
- a

## Empty
`;

const run = (tool: string) => wrapHandler(toolRegistry[tool].handler);
async function call(args: Record<string, unknown>, tool = 'format'): Promise<string> {
  return ((await run(tool)({ documentId: 'd', ...args })) as Result).content[0].text;
}
const create = (content = DOC) => tiptapClient.createDocument('d', content);
const text = () => tiptapClient.getContent('d', 'text');
const range = (from: [number, number], to: [number, number]) => ({
  from: { line: from[0], column: from[1] },
  to: { line: to[0], column: to[1] }
});

afterEach(() => tiptapClient.listDocuments().forEach((id) => tiptapClient.deleteDocument(id)));

describe('format by heading and block', () => {
  test.each([
    [1, undefined, 'first one\ngoes on', 'FIRST ONE\nGOES ON'],
    [2, undefined, 'second', 'SECOND'],
    // a fence is one block, blank lines included
    [3, undefined, '```js\na\n\nb\n```', '```JS\nA\n\nB\n```'],
    [1, 2, 'first one\ngoes on\n\nsecond', 'FIRST ONE\nGOES ON\n\nSECOND']
  ])('uppercase block %p to %p', async (block, toBlock, before, after) => {
    create();
    await call({ operation: 'uppercase', within: 'Setup', block, toBlock });
    expect(text()).toBe(DOC.replace(before, after));
  });

  test('the reply shows lines and start of the block, and the call is one undo step', async () => {
    create();
    const args = { operation: 'wrap_quote', within: 'Book > Setup', block: 1, toBlock: 2 };
    expect(await call(args)).toMatch(
      /^Wrapped lines 7-10 in blockquote, block "first one"\nL7: > first one\nL8: > goes on\nL10: > second\n\[rev/
    );
    expect(text()).toBe(
      DOC.replace('first one\ngoes on\n\nsecond', '> first one\n> goes on\n>\n> second')
    );
    await call({ operation: 'undo' }, 'history');
    expect(text()).toBe(DOC);
  });

  test('a heading with one block needs no block number', async () => {
    create();
    await call({ operation: 'uppercase', within: 'Notes' });
    expect(text()).toBe(DOC.replace('only', 'ONLY'));
  });

  test('a list operation finds the only list under the heading', async () => {
    create();
    await call({ operation: 'sort_lines', within: 'Terms' });
    expect(text()).toBe(DOC.replace('- b\n- a', '- a\n- b'));
    await call({ operation: 'toggle_list_type', within: 'Terms' });
    expect(text()).toBe(DOC.replace('- b\n- a', '1. a\n2. b'));
  });

  test.each([
    ['no block number', { within: 'Setup' }, /"Setup" has 4 blocks; send block.*\n {2}1: L7-8 fir/],
    ['two lists or none', { within: 'Setup', operation: 'sort_lines' }, /has 4 blocks/],
    ['a block past the end', { within: 'Setup', block: 5 }, /has 4 blocks/],
    ['a fraction', { within: 'Setup', block: 1.5 }, /has 4 blocks/],
    ['a reversed span', { within: 'Setup', block: 2, toBlock: 1 }, /has 4 blocks/],
    ['a heading without text', { within: 'Empty' }, /has 0 blocks/],
    ['an unknown heading', { within: 'Setpu', block: 1 }, /heading not found/],
    ['a block without a heading', { block: 1 }, /requires: within/],
    ['two targets', { within: 'Setup', block: 1, startLine: 1, endLine: 1 }, /send only one of/]
  ])('refuses %s and changes nothing', async (_, args, message) => {
    create();
    await expect(call({ operation: 'uppercase', ...args })).rejects.toThrow(message);
    expect(text()).toBe(DOC);
  });

  test('works as a step of a sequence, also a mapped one', async () => {
    create();
    const step = (operation: string, params: object) => ({ tool: 'format', operation, params });
    const operations = [
      { tool: 'edit', operation: 'insert_lines', params: { line: 1, lines: ['new', ''] } },
      step('uppercase', { within: 'Setup', block: 2 }),
      step('uppercase', { startLine: 26, endLine: 26 }),
      step('wrap_quote', { within: 'Notes' })
    ];
    await call({ operations, mode: 'mapped' }, 'execute_sequence');
    expect(text()).toBe(
      `new\n\n${DOC.replace('second', 'SECOND').replace('Used here.', 'USED HERE.').replace('only', '> only')}`
    );
  });
});

describe('case operations take whole lines and any end column', () => {
  test('startLine and endLine', async () => {
    create('one\ntwo\nthree\r\nfour');
    await call({ operation: 'uppercase', startLine: 2, endLine: 3 });
    expect(text()).toBe('one\nTWO\nTHREE\r\nfour');
    for (const args of [
      { startLine: 2 },
      { startLine: 3, endLine: 2 },
      { startLine: 1, endLine: 9 }
    ]) {
      await expect(call({ operation: 'lowercase', ...args })).rejects.toThrow(/endLine|line range/);
    }
    expect(text()).toBe('one\nTWO\nTHREE\r\nfour');
  });

  test('an end column past the line means its end, a start column does not', async () => {
    create('one\ntwo');
    const args = { operation: 'uppercase', range: range([1, 2], [1, 5000]) };
    expect(await call(args)).toContain('from 1:2 to 1:4');
    expect(text()).toBe('oNE\ntwo');
    await expect(call({ ...args, range: range([1, 50], [1, 5000]) })).rejects.toThrow(
      /Column 50 out of range/
    );
    // other tools keep refusing it
    const cut = { operation: 'cut_text', range: range([1, 2], [1, 5000]) };
    await expect(call(cut, 'clipboard')).rejects.toThrow(/Column 5000 out of range/);
  });
});

describe('quotes and list types', () => {
  test('empty lines are quoted without a trailing space, and unquoted again', async () => {
    const before = 'a\n\nb\n';
    create(before);
    const lines = { startLine: 1, endLine: 3 };
    await call({ operation: 'wrap_quote', ...lines });
    await call({ operation: 'wrap_quote', ...lines });
    expect(text()).toBe('> a\n>\n> b\n');
    await call({ operation: 'extract_quote', ...lines });
    expect(text()).toBe(before);
  });

  test('toggle_list_type takes the wanted type and says when there is no list item', async () => {
    create('- a\n1. b\n\ntext');
    const args = { operation: 'toggle_list_type', startLine: 1, endLine: 2, listType: 'numbered' };
    await call(args);
    expect(text()).toBe('1. a\n2. b\n\ntext');
    expect(await call({ ...args, startLine: 4, endLine: 4 })).toMatch(/^Unchanged: no list items/);
    expect(text()).toBe('1. a\n2. b\n\ntext');
  });
});
