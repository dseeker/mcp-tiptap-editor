import { describe, test, expect, afterEach } from 'bun:test';
import { historyTool, clearCheckpoints, compactDiff } from '../tools/history';
import { tiptapClient } from '../tiptap/client';

const ID = 'cp-doc';
const h = async (operation: string, name?: string): Promise<string> =>
  (await historyTool.handler({ documentId: ID, operation, name })).content[0].text;
const text = () => tiptapClient.getContent(ID, 'text');
const edit = (t: string) => tiptapClient.setContent(ID, t, 'text');

describe('checkpoints', () => {
  afterEach(() => {
    clearCheckpoints();
    tiptapClient.cleanup();
  });

  test('checkpoint, modify, revert round trip', async () => {
    tiptapClient.createDocument(ID, 'one\ntwo');
    await h('checkpoint', 'a');
    edit('changed');
    expect(await h('revert', 'a')).toContain('Reverted');
    expect(text()).toBe('one\ntwo');
  });

  test('diff shows changed hunks only', async () => {
    tiptapClient.createDocument(ID, 'a\nb\nc\nd\ne');
    await h('checkpoint', 'a');
    edit('a\nb\nX\nd\ne');
    const out = await h('diff', 'a');
    expect(out).toContain('-L3 c');
    expect(out).toContain('+L3 X');
    expect(out).not.toContain('L1 a');
  });

  test('diff with no changes', async () => {
    tiptapClient.createDocument(ID, 'a');
    await h('checkpoint', 'a');
    expect(await h('diff', 'a')).toContain('No changes');
  });

  test('unknown name lists available names', async () => {
    tiptapClient.createDocument(ID, 'a');
    await h('checkpoint', 'alpha');
    await h('checkpoint', 'beta');
    await expect(h('revert', 'nope')).rejects.toThrow(/alpha, beta/);
  });

  test('cap of 20 and overwrite allowed', async () => {
    tiptapClient.createDocument(ID, 'a');
    for (let i = 0; i < 20; i++) await h('checkpoint', `n${i}`);
    await expect(h('checkpoint', 'extra')).rejects.toThrow(/limit/);
    await h('checkpoint', 'n0');
    expect((await h('list_checkpoints')).split('\n')).toHaveLength(20);
  });

  test('requires name', async () => {
    tiptapClient.createDocument(ID, 'a');
    await expect(h('checkpoint')).rejects.toThrow(/requires: name/);
  });

  test('revert warns that undo is not guaranteed', async () => {
    tiptapClient.createDocument(ID, 'orig');
    await h('checkpoint', 'a');
    edit('later');
    expect(await h('revert', 'a')).toContain('Undo after revert is not guaranteed');
  });

  test('large doc with few changes diffs fast', () => {
    const base = Array.from({ length: 20000 }, (_, i) => `line ${i}`);
    const changed = [...base];
    changed[5000] = 'X';
    changed[5010] = 'Y';
    const start = Date.now();
    const out = compactDiff(base.join('\n'), changed.join('\n'));
    expect(Date.now() - start).toBeLessThan(2000);
    expect(out).toContain('-L5001 line 5000');
    expect(out).toContain('+L5011 Y');
  });

  test('fully changed large doc falls back without matrix', () => {
    const a = Array.from({ length: 20000 }, (_, i) => `a${i}`).join('\n');
    const b = Array.from({ length: 20000 }, (_, i) => `b${i}`).join('\n');
    const out = compactDiff(a, b);
    expect(out).toContain('[large change, hunks not minimised]');
    expect(out).toContain('-L1 a0');
    expect(out.split('\n').length).toBeLessThan(20);
  });

  test('global byte cap refuses and frees on overwrite/clear', async () => {
    const prev = process.env.TIPTAP_MAX_CHECKPOINT_BYTES;
    process.env.TIPTAP_MAX_CHECKPOINT_BYTES = '400';
    try {
      tiptapClient.createDocument(ID, 'x'.repeat(100));
      await h('checkpoint', 'a');
      await h('checkpoint', 'a'); // overwrite frees old bytes
      await expect(h('checkpoint', 'b')).rejects.toThrow(/memory limit/);
      clearCheckpoints(ID);
      await h('checkpoint', 'b');
    } finally {
      if (prev === undefined) delete process.env.TIPTAP_MAX_CHECKPOINT_BYTES;
      else process.env.TIPTAP_MAX_CHECKPOINT_BYTES = prev;
    }
  });
});
