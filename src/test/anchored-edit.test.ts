import { describe, test, expect, afterEach } from 'bun:test';
import { editTool } from '../tools/edit';
import { tiptapClient } from '../tiptap/client';

const ID = 'anchored-doc';
const run = (args: Record<string, unknown>) =>
  editTool.handler({ documentId: ID, ...args }) as Promise<{ content: { text: string }[] }>;
const textOf = () => tiptapClient.getContent(ID, 'text').replace(/\n+$/, '');
const setup = (content: string) => tiptapClient.createDocument(ID, content);

describe('anchored edits', () => {
  afterEach(() => tiptapClient.cleanup());

  test('replace_unique replaces a unique match', async () => {
    setup('Hello world\nSecond line');
    const r = await run({ operation: 'replace_unique', find: 'world', with: 'there' });
    expect(r.content[0].text).toBe('replaced at 1:7');
    expect(textOf()).toBe('Hello there\nSecond line');
  });

  test('ambiguity lists matches', async () => {
    setup('cat one\ncat two');
    const p = run({ operation: 'replace_unique', find: 'cat', with: 'dog' });
    await expect(p).rejects.toThrow(/2 matches; pass occurrence/);
    await expect(p).rejects.toThrow(/1:1 {2}.*cat one/);
    await expect(p).rejects.toThrow(/2:1/);
  });

  test('occurrence picks nth', async () => {
    setup('cat one\ncat two');
    await run({ operation: 'replace_unique', find: 'cat', with: 'dog', occurrence: 2 });
    expect(textOf()).toBe('cat one\ndog two');
  });

  test('no match lists candidates', async () => {
    setup('the quick brown fox\nunrelated');
    const p = run({ operation: 'replace_unique', find: 'quick red fox', with: 'x' });
    await expect(p).rejects.toThrow(/no match for/);
    await expect(p).rejects.toThrow(/the quick brown fox/);
  });

  test('within scopes to a section', async () => {
    setup('# A\nfoo here\n# B\nfoo there');
    await run({ operation: 'replace_unique', find: 'foo', with: 'bar', within: 'B' });
    expect(textOf()).toBe('# A\nfoo here\n# B\nbar there');
  });

  test('within is case-insensitive and trimmed', async () => {
    setup('# A\nfoo here\n# Beta\nfoo there');
    await run({ operation: 'replace_unique', find: 'foo', with: 'bar', within: ' beta ' });
    expect(textOf()).toBe('# A\nfoo here\n# Beta\nbar there');
  });

  test('within with duplicate headings lists them; path disambiguates', async () => {
    setup('# X\n## Notes\nfoo\n# Y\n## Notes\nfoo');
    const p = run({ operation: 'replace_unique', find: 'foo', with: 'bar', within: 'Notes' });
    await expect(p).rejects.toThrow(/L2 Notes/);
    await expect(p).rejects.toThrow(/L5 Notes/);
    await run({ operation: 'replace_unique', find: 'foo', with: 'bar', within: 'Y > Notes' });
    expect(textOf()).toBe('# X\n## Notes\nfoo\n# Y\n## Notes\nbar');
  });

  test('within searches the body, not the heading line', async () => {
    setup('# foo\nbody foo');
    await run({ operation: 'replace_unique', find: 'foo', with: 'bar', within: 'foo' });
    expect(textOf()).toBe('# foo\nbody bar');
  });

  test('multi-line find', async () => {
    setup('one\ntwo\nthree');
    await run({ operation: 'replace_unique', find: 'one\ntwo', with: 'X' });
    expect(textOf()).toBe('X\nthree');
  });

  test('insert_before / insert_after at line start and end', async () => {
    setup('abc\ndef');
    const a = await run({ operation: 'insert_before', find: 'abc', text: '> ' });
    expect(a.content[0].text).toStartWith('inserted at 1:1\nL1: ');
    await run({ operation: 'insert_after', find: 'def', text: '!' });
    expect(textOf()).toBe('> abc\ndef!');
  });

  test('text containing < & > is literal', async () => {
    setup('a b');
    await run({ operation: 'insert_after', find: 'a', text: '<b>&</b>' });
    expect(textOf()).toBe('a<b>&</b> b');
  });

  test('special chars in find are literal', async () => {
    setup('cost (a+b)* [x] $5');
    await run({ operation: 'replace_unique', find: '(a+b)*', with: 'Z' });
    expect(textOf()).toBe('cost Z [x] $5');
  });

  test('undo reverts', async () => {
    setup('Hello world');
    await run({ operation: 'replace_unique', find: 'world', with: 'there' });
    tiptapClient.undo(ID);
    expect(textOf()).toBe('Hello world');
  });

  test('missing params rejected', async () => {
    setup('x');
    await expect(run({ operation: 'replace_unique', find: 'x' })).rejects.toThrow(/requires: with/);
  });
});
