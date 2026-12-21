import { describe, test, expect, afterEach } from 'bun:test';
import { wrapHandler } from '../tools/index';
import { documentTool } from '../tools/document';
import { clearRevHistory, revHistorySize } from '../tools/rev-history';
import { tiptapClient } from '../tiptap/client';

const doc = wrapHandler(documentTool.handler);
const ID = 'chg';
const text = (r: unknown) => (r as { content: { text: string }[] }).content[0].text;
const rev = () => tiptapClient.getRevision(ID);
const edit = (content: string) => doc({ operation: 'set_content', documentId: ID, content });
const changes = (sinceRev: number) => doc({ operation: 'changes', documentId: ID, sinceRev });

afterEach(async () => {
  if (tiptapClient.listDocuments().includes(ID)) await doc({ operation: 'delete', documentId: ID });
  clearRevHistory(ID);
});

async function setup() {
  await doc({ operation: 'create', documentId: ID, content: 'one\ntwo\nthree' });
}

describe('document.changes', () => {
  test('shows hunks after a change', async () => {
    await setup();
    const r0 = rev();
    await edit('one\nTWO\nthree');
    const out = text(await changes(r0));
    expect(out).toContain(`rev ${r0} -> ${rev()}`);
    expect(out).toContain('TWO');
  });

  test('spans multiple edits', async () => {
    await setup();
    const r0 = rev();
    await edit('one\nTWO\nthree');
    await edit('one\nTWO\nTHREE');
    const out = text(await changes(r0));
    expect(out).toContain('TWO');
    expect(out).toContain('THREE');
  });

  test('no changes when rev is current', async () => {
    await setup();
    expect(text(await changes(rev()))).toContain('no changes');
  });

  test('unknown rev errors', async () => {
    await setup();
    await edit('x');
    await expect(changes(9999)).rejects.toThrow(/no longer available/);
  });

  test('evicts beyond 20 entries', async () => {
    await setup();
    const r0 = rev();
    for (let i = 0; i < 25; i++) await edit(`v${i}`);
    expect(revHistorySize(ID)).toBe(20);
    await expect(changes(r0)).rejects.toThrow(/oldest available/);
  });

  test('delete clears history', async () => {
    await setup();
    await edit('y');
    expect(revHistorySize(ID)).toBeGreaterThan(0);
    await doc({ operation: 'delete', documentId: ID });
    expect(revHistorySize(ID)).toBe(0);
  });

  test('read-only calls store nothing', async () => {
    await setup();
    await doc({ operation: 'get_content', documentId: ID });
    await doc({ operation: 'read', documentId: ID });
    expect(revHistorySize(ID)).toBe(0);
  });
});
