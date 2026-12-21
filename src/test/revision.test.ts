import { describe, test, expect, beforeEach, afterEach } from 'bun:test';
import { toolRegistry, wrapHandler } from '../tools/index';
import { tiptapClient } from '../tiptap/client';

const DOC = 'rev-doc';
const call = async (tool: string, args: Record<string, unknown>): Promise<string> => {
  const wrapped = wrapHandler(toolRegistry[tool].handler);
  const r = (await wrapped({ documentId: DOC, ...args })) as { content: { text: string }[] };
  return r.content[0].text;
};
const insert = (text: string, extra: Record<string, unknown> = {}) =>
  call('edit', {
    operation: 'insert_text',
    position: { line: 1, column: 1 },
    text,
    ...extra
  });

describe('revision tracking', () => {
  beforeEach(() => tiptapClient.createDocument(DOC, 'Hello\nWorld'));
  afterEach(() => {
    if (tiptapClient.listDocuments().includes(DOC)) tiptapClient.deleteDocument(DOC);
  });

  test('rev starts at 0 and increments on mutation with footer', async () => {
    expect(tiptapClient.getRevision(DOC)).toBe(0);
    const out = await insert('A');
    expect(tiptapClient.getRevision(DOC)).toBeGreaterThan(0);
    expect(out).toMatch(/\[rev \d+ \| lines \d+-\d+ \| Δlines [+-]?\d+ \| hash [0-9a-f]{12}\]/);
  });

  test('read-only call has no footer', async () => {
    const out = await call('edit', { operation: 'get_lines', startLine: 1, endLine: 1 });
    expect(out).not.toContain('[rev ');
  });

  test('expect.rev mismatch throws and does not mutate', async () => {
    const before = tiptapClient.getContent(DOC, 'text');
    await expect(insert('B', { expect: { rev: 99 } })).rejects.toThrow(
      /expect failed: document is at rev 0, expected 99/
    );
    expect(tiptapClient.getContent(DOC, 'text')).toBe(before);
  });

  test('expect.rev match and expect.text', async () => {
    await insert('Z', { expect: { rev: 0, text: 'World' } });
    await expect(insert('Y', { expect: { text: 'nope-xyz' } })).rejects.toThrow(/text not found/);
  });

  test('undo bumps rev', async () => {
    await insert('A');
    const rev = tiptapClient.getRevision(DOC);
    const out = await call('history', { operation: 'undo' });
    expect(tiptapClient.getRevision(DOC)).toBeGreaterThan(rev);
    expect(out).toContain('[rev ');
  });

  test('footer after execute_sequence', async () => {
    const out = await call('execute_sequence', {
      operations: [
        {
          tool: 'edit',
          operation: 'insert_text',
          params: { position: { line: 1, column: 1 }, text: 'Q' }
        }
      ]
    });
    expect(tiptapClient.getRevision(DOC)).toBeGreaterThan(0);
    expect(out).toContain('[rev ');
  });

  test('content hash is stable 12 hex', () => {
    expect(tiptapClient.getContentHash(DOC)).toMatch(/^[0-9a-f]{12}$/);
  });
});

describe('revision footer accuracy', () => {
  const wrapped = wrapHandler(toolRegistry['edit'].handler);
  const ID = 'rev-lines-doc';
  afterEach(() => {
    if (tiptapClient.listDocuments().includes(ID)) tiptapClient.deleteDocument(ID);
  });

  test('footer line numbers match line model with list/code blocks', async () => {
    tiptapClient.createDocument(
      ID,
      '<p>one</p><ul><li><p>item</p></li></ul><pre><code>code</code></pre><p>two</p><p>three</p>',
      'html'
    );
    const r = (await wrapped({
      documentId: ID,
      operation: 'insert_text',
      position: { line: 3, column: 1 },
      text: 'X'
    })) as { content: { text: string }[] };
    const lines = tiptapClient.getContent(ID, 'text').split('\n');
    const line = lines.findIndex((l) => l.startsWith('X')) + 1;
    expect(r.content[0].text).toContain(`lines ${line}-${line}`);
  });

  test('expect without a known documentId throws', async () => {
    await expect(
      wrapped({
        documentId: 'nope',
        operation: 'get_lines',
        startLine: 1,
        endLine: 1,
        expect: { rev: 0 }
      })
    ).rejects.toThrow(/expect requires an existing documentId/);
  });
});

describe('lazy wrapHandler + lifecycle', () => {
  test('200 read-only calls on a 50k-line doc are fast', async () => {
    const id = 'bench-doc';
    tiptapClient.createDocument(
      id,
      Array.from({ length: 50000 }, (_, i) => `line ${i}`).join('\n')
    );
    const read = wrapHandler(async () => ({ content: [{ type: 'text', text: 'ok' }] }));
    const start = performance.now();
    for (let i = 0; i < 200; i++) await read({ documentId: id });
    expect(performance.now() - start).toBeLessThan(3000);
    tiptapClient.deleteDocument(id);
  });

  test('recreating an id drops stale snapshots', async () => {
    const id = 'life-doc';
    tiptapClient.createDocument(id, 'x');
    const mutate = wrapHandler(async () => {
      tiptapClient.insertText(id, { line: 1, column: 1 }, 'y');
      return { content: [{ type: 'text', text: 'ok' }] };
    });
    await mutate({ documentId: id });
    const { revHistorySize } = await import('../tools/rev-history');
    expect(revHistorySize(id)).toBe(1);
    tiptapClient.deleteDocument(id);
    expect(revHistorySize(id)).toBe(0);
  });
});
