/**
 * history.revert is one undoable step (called through wrapHandler, like a real tool call)
 */

import { describe, test, expect, beforeEach, afterEach } from 'bun:test';
import { toolRegistry, wrapHandler } from '../tools/index';
import { clearCheckpoints } from '../tools/history';
import { tiptapClient } from '../tiptap/client';

const ID = 'revert-undo';
const ORIGINAL = '# A\n\n  two  spaces\tand tab \n\nend';

const call = async (tool: string, args: Record<string, unknown>): Promise<string> => {
  const result = await wrapHandler(toolRegistry[tool].handler)({ documentId: ID, ...args });
  return (result as { content: Array<{ text: string }> }).content[0].text;
};
const history = (operation: string, name?: string) => call('history', { operation, name });
const insert = (text: string) =>
  call('edit', { operation: 'insert_text', position: { line: 1, column: 1 }, text });
const text = () => tiptapClient.getContent(ID, 'text');

describe('history.revert', () => {
  beforeEach(() => tiptapClient.createDocument(ID, ORIGINAL));
  afterEach(() => {
    clearCheckpoints();
    tiptapClient.cleanup();
  });

  test('restores the checkpoint byte-exact, undo and redo cross it', async () => {
    await history('checkpoint', 'a');
    await insert('x');
    await insert('y\n');
    const edited = text();
    await history('revert', 'a');
    expect(text()).toBe(ORIGINAL);
    await history('undo');
    expect(text()).toBe(edited);
    await history('redo');
    expect(text()).toBe(ORIGINAL);
  });

  test('undo past the revert reaches the earlier edits one by one', async () => {
    await history('checkpoint', 'a');
    await insert('x');
    await insert('y');
    await history('revert', 'a');
    await insert('z');
    const states: string[] = [];
    for (let i = 0; i < 5; i++) {
      await history('undo');
      states.push(text());
    }
    expect(states).toEqual([ORIGINAL, `yx${ORIGINAL}`, `x${ORIGINAL}`, ORIGINAL, ORIGINAL]);
  });

  test('two reverts are two steps; reverting to the current state is none', async () => {
    await history('checkpoint', 'a');
    await insert('x');
    await history('checkpoint', 'b');
    await history('revert', 'a');
    await history('revert', 'b');
    const rev = tiptapClient.getRevision(ID);
    await history('revert', 'b');
    expect(tiptapClient.getRevision(ID)).toBe(rev);
    await history('undo');
    expect(text()).toBe(ORIGINAL);
    await history('undo');
    expect(text()).toBe(`x${ORIGINAL}`);
  });

  test('checkpoints survive revert and undo', async () => {
    await history('checkpoint', 'a');
    await insert('x');
    await history('checkpoint', 'b');
    const list = await history('list_checkpoints');
    await history('revert', 'a');
    await history('undo');
    expect(await history('list_checkpoints')).toBe(list);
  });

  test('bumps rev once and reports the changed lines', async () => {
    await history('checkpoint', 'a');
    await insert('x\n');
    const rev = tiptapClient.getRevision(ID);
    expect(await history('revert', 'a')).toMatch(
      new RegExp(`\\[rev ${rev + 1} \\| lines \\d+-\\d+ \\| Δlines -1 \\|`)
    );
  });

  test('is its own undo step without the tool wrapper too', () => {
    const snapshot = tiptapClient.getSnapshot(ID);
    tiptapClient.insertText(ID, { line: 1, column: 1 }, 'x');
    tiptapClient.restoreSnapshot(ID, snapshot);
    tiptapClient.undo(ID);
    expect(text()).toBe(`x${ORIGINAL}`);
  });

  test('respects the document size limit', async () => {
    await history('checkpoint', 'a');
    await call('document', { operation: 'set_content', content: 'x' });
    const previous = process.env.TIPTAP_MAX_DOCUMENT_BYTES;
    process.env.TIPTAP_MAX_DOCUMENT_BYTES = '10';
    try {
      await expect(history('revert', 'a')).rejects.toThrow(/size limit/);
    } finally {
      if (previous === undefined) delete process.env.TIPTAP_MAX_DOCUMENT_BYTES;
      else process.env.TIPTAP_MAX_DOCUMENT_BYTES = previous;
    }
    expect(text()).toBe('x');
  });
});
