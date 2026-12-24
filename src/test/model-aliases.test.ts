import { afterEach, describe, expect, test } from 'bun:test';
import { toolRegistry, wrapHandler } from '../tools/index.js';
import { tiptapClient } from '../tiptap/client.js';

type Result = { content: Array<{ text: string }> };

async function call(name: string, args: Record<string, unknown>): Promise<string> {
  const run = wrapHandler(toolRegistry[name].handler);
  return ((await run({ documentId: 'd', ...args })) as Result).content[0].text;
}

const DOC = '# Book\n\n## One\n\na\nb\nc\n\n## Two\n\nd';
const create = (content = DOC) => tiptapClient.createDocument('d', content);
const text = () => tiptapClient.getContent('d', 'text');
const range = (from: number, to: number) => ({
  from: { line: from, column: 1 },
  to: { line: to, column: 2 }
});

describe('errors and params for what real models send', () => {
  afterEach(() => tiptapClient.listDocuments().forEach((id) => tiptapClient.deleteDocument(id)));

  test.each([
    ['wrap_quote', { range: range(5, 6) }],
    ['to_list', { range: range(5, 6), listType: 'bullet' }],
    ['toggle_list_type', { line: 5 }]
  ])('format.%s %j is refused with the params to send', async (operation, args) => {
    create();
    await expect(call('format', { operation, ...args })).rejects.toThrow(
      /does not use: (range|line) .*send startLine and endLine; nothing applied/
    );
    expect(text()).toBe(DOC);
  });

  test('navigate.get_block by line returns the enclosing section', async () => {
    create();
    const block = { operation: 'get_block' };
    expect(await call('navigate', { ...block, line: 6 })).toBe('## One\n\na\nb\nc\n');
    expect(await call('navigate', { ...block, line: 9 })).toBe('## Two\n\nd');
    expect(await call('navigate', { ...block, line: 6, level: 1 })).toBe(DOC);
    await expect(call('navigate', { ...block, line: 99 })).rejects.toThrow(/99/);
    await expect(call('navigate', { ...block, line: 6, level: 3 })).rejects.toThrow(
      /no heading section of level 3 contains line 6/
    );
    await expect(call('navigate', block)).rejects.toThrow(/requires: headingText or line/);
  });

  test('section.concat with toDocumentId says which id is the target', async () => {
    create();
    const args = { operation: 'concat', toDocumentId: 'x', fromDocumentIds: ['d'] };
    await expect(call('section', args)).rejects.toThrow(/documentId is the target/);
    expect(text()).toBe(DOC);
  });
});
