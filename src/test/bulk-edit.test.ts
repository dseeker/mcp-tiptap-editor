import { describe, test, expect, beforeEach, afterEach } from 'bun:test';
import { toolRegistry, wrapHandler } from '../tools/index';
import { tiptapClient } from '../tiptap/client';

const DOC = 'bulk-doc';
const call = async (args: Record<string, unknown>): Promise<string> => {
  const wrapped = wrapHandler(toolRegistry['edit'].handler);
  const r = (await wrapped({ documentId: DOC, ...args })) as { content: { text: string }[] };
  return r.content[0].text;
};
const bulk = (args: Record<string, unknown>) => call({ operation: 'bulk', ...args });
const tokenOf = (out: string) => out.match(/token: (\w+)/)![1];
const text = () => tiptapClient.getContent(DOC, 'text') as string;

describe('edit.bulk', () => {
  beforeEach(() => tiptapClient.createDocument(DOC, '# A\nfoo bar foo\nFoo baz\n# B\nfoo end'));
  afterEach(() => {
    if (tiptapClient.listDocuments().includes(DOC)) tiptapClient.deleteDocument(DOC);
  });

  test('dry run counts, samples, and does not mutate', async () => {
    const before = text();
    const out = await bulk({ pattern: 'foo', replacement: 'X', caseSensitive: false });
    expect(out).toContain('4 matches in 3 lines');
    expect(out).toContain('L2: foo bar foo -> X bar foo');
    expect(out).toMatch(/token: \w{8}/);
    expect(text()).toBe(before);
  });

  test('maxPreview limits samples', async () => {
    const out = await bulk({ pattern: 'foo', replacement: 'X', maxPreview: 1 });
    expect(out.match(/^L\d+:/gm)?.length).toBe(1);
  });

  test('commit applies all replacements', async () => {
    const token = tokenOf(await bulk({ pattern: 'foo', replacement: 'X', caseSensitive: false }));
    const out = await call({ operation: 'bulk_commit', token });
    expect(out).toContain('replaced 4 in 3 lines');
    expect(text()).toContain('X bar X');
    expect(text()).toContain('X baz');
    expect(text()).not.toMatch(/foo/i);
  });

  test('commit undo behaviour', async () => {
    const before = text();
    const token = tokenOf(await bulk({ pattern: 'foo', replacement: 'X' }));
    await call({ operation: 'bulk_commit', token });
    tiptapClient.undo(DOC);
    expect(text()).toBe(before);
  });

  test('multi-line patterns rejected', async () => {
    await expect(bulk({ pattern: 'a\\nb', replacement: 'X', regex: true })).rejects.toThrow(
      'single-line'
    );
  });

  test('regex capture groups', async () => {
    const token = tokenOf(
      await bulk({ pattern: '(foo) (bar)', replacement: '$2-$1', regex: true })
    );
    await call({ operation: 'bulk_commit', token });
    expect(text()).toContain('bar-foo foo');
  });

  test('caseSensitive', async () => {
    const out = await bulk({ pattern: 'foo', replacement: 'X', caseSensitive: true });
    expect(out).toContain('3 matches');
  });

  test('within scopes to a section', async () => {
    const token = tokenOf(await bulk({ pattern: 'foo', replacement: 'X', within: 'B' }));
    await call({ operation: 'bulk_commit', token });
    expect(text()).toContain('foo bar foo');
    expect(text()).toContain('X end');
  });

  test('special characters are literal', async () => {
    tiptapClient.deleteDocument(DOC);
    tiptapClient.createDocument(DOC, 'a.b (c) $1 a.b');
    const token = tokenOf(await bulk({ pattern: 'a.b', replacement: '$1<b>' }));
    await call({ operation: 'bulk_commit', token });
    expect(text()).toBe('$1<b> (c) $1 $1<b>');
  });

  test('stale token refused after intervening edit', async () => {
    const token = tokenOf(await bulk({ pattern: 'foo', replacement: 'X' }));
    await call({ operation: 'insert_text', position: { line: 1, column: 1 }, text: 'z' });
    await expect(call({ operation: 'bulk_commit', token })).rejects.toThrow(
      /document changed since preview/
    );
  });

  test('unknown token', async () => {
    await expect(call({ operation: 'bulk_commit', token: 'nope' })).rejects.toThrow(
      /unknown or expired token/
    );
  });

  test('pathological regex gives UserError', async () => {
    await expect(bulk({ pattern: '(a+)+$', replacement: 'x', regex: true })).rejects.toThrow(
      /regex/
    );
  });

  test('over cap matches rejected', async () => {
    tiptapClient.deleteDocument(DOC);
    tiptapClient.createDocument(DOC, 'a'.repeat(10_001));
    await expect(bulk({ pattern: 'a', replacement: 'b' })).rejects.toThrow(/too many matches/);
  });

  test('dryRun false applies directly', async () => {
    const out = await bulk({ pattern: 'end', replacement: 'fin', dryRun: false });
    expect(out).toContain('replaced 1 in 1 lines');
  });
});
