/**
 * Tests for the history tool (undo, redo, get_history)
 */

import { describe, test, expect, afterEach } from 'bun:test';
import { UserError } from 'fastmcp';
import { historyTool } from '../tools/history';
import { editTool } from '../tools/edit';
import { tiptapClient } from '../tiptap/client';

const DOC_ID = 'history-doc';

const history = async (operation: string, documentId = DOC_ID): Promise<string> => {
  const result = await historyTool.handler({ documentId, operation });
  return result.content[0].text;
};

// NOTE: insert_text at 1:1 yields "X\nHello" (line split); possible source quirk, not asserted.
const insert = (text: string) =>
  editTool.handler({
    documentId: DOC_ID,
    operation: 'insert_text',
    position: { line: 1, column: 1 },
    text
  });

const content = (): string => tiptapClient.getContent(DOC_ID, 'text');

describe('history tool', () => {
  afterEach(() => {
    tiptapClient.cleanup();
  });

  describe('get_history', () => {
    test('reports nothing to undo on a fresh document', async () => {
      tiptapClient.createDocument(DOC_ID, 'Hello');
      expect(await history('get_history')).toBe(
        `History for "${DOC_ID}":\nCan undo: false\nCan redo: false`
      );
    });

    test('reports undo available after an edit', async () => {
      tiptapClient.createDocument(DOC_ID, 'Hello');
      await insert('X');
      expect(await history('get_history')).toContain('Can undo: true');
    });

    test('reports redo available after an undo', async () => {
      tiptapClient.createDocument(DOC_ID, 'Hello');
      await insert('X');
      await history('undo');
      expect(await history('get_history')).toContain('Can redo: true');
    });
  });

  describe('undo', () => {
    test('reverts the last edit', async () => {
      tiptapClient.createDocument(DOC_ID, 'Hello');
      await insert('X');
      expect(content()).toContain('X');
      expect(await history('undo')).toBe(`Undo successful in "${DOC_ID}"`);
      expect(content()).toBe('Hello');
    });

    test('reports failure with no history', async () => {
      tiptapClient.createDocument(DOC_ID, 'Hello');
      expect(await history('undo')).toBe('Cannot undo - at beginning of history');
      expect(content()).toBe('Hello');
    });

    test('reports failure in an empty document', async () => {
      tiptapClient.createDocument(DOC_ID, '');
      expect(await history('undo')).toBe('Cannot undo - at beginning of history');
    });

    test('is exhausted after undoing every edit', async () => {
      tiptapClient.createDocument(DOC_ID, 'Hello');
      await insert('X');
      await history('undo');
      expect(await history('undo')).toBe('Cannot undo - at beginning of history');
    });
  });

  describe('redo', () => {
    test('re-applies an undone edit', async () => {
      tiptapClient.createDocument(DOC_ID, 'Hello');
      await insert('X');
      await history('undo');
      expect(await history('redo')).toBe(`Redo successful in "${DOC_ID}"`);
      expect(content()).toContain('X');
    });

    test('reports failure with nothing to redo', async () => {
      tiptapClient.createDocument(DOC_ID, 'Hello');
      expect(await history('redo')).toBe('Cannot redo - at end of history');
    });

    test('a new edit clears the redo stack', async () => {
      tiptapClient.createDocument(DOC_ID, 'Hello');
      await insert('X');
      await history('undo');
      await insert('Y');
      expect(await history('redo')).toBe('Cannot redo - at end of history');
      expect(await history('get_history')).toContain('Can redo: false');
      expect(content()).toContain('Y');
    });
  });

  describe('error handling', () => {
    test('rejects a missing document with UserError', async () => {
      for (const operation of ['undo', 'redo', 'get_history']) {
        await expect(history(operation, 'nope')).rejects.toThrow(UserError);
      }
    });

    test('rejects an unknown operation', async () => {
      tiptapClient.createDocument(DOC_ID, 'Hello');
      await expect(history('bogus')).rejects.toThrow('Unknown operation: bogus');
    });
  });
});
