/** A quote that misses only on whitespace or quote characters is reported, never applied. */
import { afterEach, describe, expect, test } from 'bun:test';
import { toolRegistry, wrapHandler } from '../tools/index';
import { nearQuote } from '../tools/anchor';
import { tiptapClient } from '../tiptap/client';

const ID = 'quote-miss';
const DOC =
  '# T\n\n## A\n\nShe said \u201chello\u201d, it\u2019s\u00a0fine.\n\n## B\n\ntwo  spaces here\n';
const create = (text = DOC) => tiptapClient.createDocument(ID, text);
const text = () => tiptapClient.getContent(ID, 'text');

async function call(tool: string, args: Record<string, unknown>): Promise<string> {
  try {
    const r = (await wrapHandler(toolRegistry[tool].handler)({ documentId: ID, ...args })) as {
      content: { text: string }[];
    };
    return r.content[0].text;
  } catch (error) {
    return (error as Error).message;
  }
}

/** The text the message says to send */
const offered = (message: string): string =>
  JSON.parse(/send exactly (".*")/.exec(message)![1]) as string;

afterEach(() => tiptapClient.cleanup());

describe('quote-miss diagnosis', () => {
  test.each([
    ['straight quotes', 'She said "hello"', '5:1', 'She said \u201chello\u201d'],
    ['a non-breaking space', "it's fine", '5:19', 'it\u2019s\u00a0fine'],
    ['doubled spaces', 'two spaces here', '9:1', 'two  spaces here'],
    ['a line break for a space', 'two\nspaces', '9:1', 'two  spaces']
  ])('%s: exact text and position, nothing changed', async (_, find, position, there) => {
    create();
    const said = await call('edit', { operation: 'replace_unique', find, with: 'x' });
    expect(said).toContain(`differ from the text at ${position}`);
    expect(offered(said)).toBe(there);
    expect(text()).toBe(DOC);
    await call('edit', { operation: 'replace_unique', find: offered(said), with: 'x' });
    expect(text()).toBe(DOC.replace(there, 'x'));
  });

  test.each([
    ['clipboard', { operation: 'cut_text', find: 'two spaces', after: 'fine' }],
    ['clipboard', { operation: 'copy_text', find: '# T', after: 'two spaces' }],
    ['clipboard', { operation: 'cut_text', find: '## B', through: 'two spaces' }],
    ['edit', { operation: 'insert_after', find: 'two spaces', text: '!' }],
    ['edit', { operation: 'replace_all', searchText: 'two spaces', replaceText: 'x' }],
    ['edit', { operation: 'bulk', pattern: 'two spaces', replacement: 'x', dryRun: false }],
    ['edit', { operation: 'bulk', pattern: 'two spaces', replacement: 'x', within: 'B' }]
  ])('%s %j says it and applies nothing', async (tool, args) => {
    create();
    expect(await call(tool, args)).toContain('send exactly "two  spaces');
    expect(text()).toBe(DOC);
  });

  test('silent for two candidates, another scope, other differences and regex', async () => {
    create('a  b\na\tb\n');
    expect(nearQuote(text(), 'a b')).toBe('');
    tiptapClient.cleanup();
    tiptapClient.cleanup();
    create();
    expect(
      await call('edit', { operation: 'insert_after', find: 'two spaces', within: 'A', text: '!' })
    ).not.toContain('differ');
    expect(nearQuote(DOC, 'two spaces there')).toBe('');
    expect(nearQuote(DOC, '   ')).toBe('');
    expect(
      await call('edit', {
        operation: 'bulk',
        pattern: 'two spaces',
        replacement: 'x',
        regex: true
      })
    ).toBe('0 matches');
    expect(text()).toBe(DOC);
  });

  test('a long match is named by its range', () => {
    const long = 'word  '.repeat(100);
    expect(nearQuote(long, 'word '.repeat(100))).toContain('at 1:1 to 1:');
  });
});
