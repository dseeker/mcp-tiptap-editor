/** Regressions found by the property suite's audit: values accepted and then not used. */
import { afterEach, describe, expect, test } from 'bun:test';
import { tiptapClient } from '../tiptap/client.js';
import { toolRegistry, wrapHandler } from '../tools/index.js';

type Result = { content: Array<{ text: string }> };
async function call(name: string, args: Record<string, unknown>): Promise<string> {
  const tool = toolRegistry[name];
  const run = wrapHandler(tool.handler, tool.confirmation);
  return ((await run({ documentId: 'ignored', ...args })) as Result).content[0].text;
}
const open = () => tiptapClient.createDocument('ignored', '# A\none\ntwo\nthree\n# B\nfour\n');

afterEach(() => {
  tiptapClient.listDocuments().forEach((d) => tiptapClient.deleteDocument(d));
});

describe('no value is dropped silently', () => {
  test('read with heading honours endLine, relative to the heading', async () => {
    open();
    const read = (extra: Record<string, unknown>) =>
      call('document', { operation: 'read', heading: 'A', ...extra });
    expect(await read({ endLine: 2 })).toBe('L1: # A\nL2: one\n[rev 0]');
    expect(await read({ startLine: 2, endLine: 3 })).toBe('L2: one\nL3: two\n[rev 0]');
    expect(await read({ endLine: 99 })).not.toContain('# B');
    await expect(read({ startLine: 3, endLine: 2 })).rejects.toThrow('Invalid range');
  });

  test('find_heading refuses two different titles', async () => {
    open();
    const find = (text: string, searchText: string) =>
      call('search', { operation: 'find_heading', text, searchText });
    await expect(find('A', 'B')).rejects.toThrow('not both');
    expect(await find('B', 'B')).toContain('B');
  });

  test('update_toc says when insertLine was not used', async () => {
    open();
    const toc = (insertLine: number) => call('structure', { operation: 'update_toc', insertLine });
    expect(await toc(1)).not.toContain('not used');
    expect(await toc(5)).toContain('insertLine not used');
  });
});
