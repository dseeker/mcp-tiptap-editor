/**
 * Unit tests for TipTap Client
 */

import { describe, test, expect, beforeEach, afterEach } from 'bun:test';
import { tiptapClient, TipTapError, PositionError } from '../tiptap/client';

describe('TipTap Client', () => {
  const testDocId = 'test-doc';

  afterEach(() => {
    // Cleanup after each test
    try {
      tiptapClient.deleteDocument(testDocId);
    } catch {
      // Ignore if document doesn't exist
    }
  });

  describe('Document Management', () => {
    test('should create a new document', () => {
      tiptapClient.createDocument(testDocId, 'Hello world');
      const content = tiptapClient.getContent(testDocId, 'text');
      expect(content).toBe('Hello world');
    });

    test('should throw error when creating duplicate document', () => {
      tiptapClient.createDocument(testDocId, 'Test');
      expect(() => {
        tiptapClient.createDocument(testDocId, 'Duplicate');
      }).toThrow(TipTapError);
    });

    test('should create document with empty content', () => {
      tiptapClient.createDocument(testDocId);
      const content = tiptapClient.getContent(testDocId, 'text');
      expect(content).toBe('');
    });

    test('should get document content in different formats', () => {
      tiptapClient.createDocument(testDocId, 'Test content');

      const text = tiptapClient.getContent(testDocId, 'text');
      expect(text).toBe('Test content');

      const html = tiptapClient.getContent(testDocId, 'html');
      expect(typeof html).toBe('string');
      expect(html).toContain('Test content');

      const json = tiptapClient.getContent(testDocId, 'json');
      expect(typeof json).toBe('object');
    });

    test('should get document info', () => {
      tiptapClient.createDocument(testDocId, 'Line 1\nLine 2\nLine 3');
      const info = tiptapClient.getDocumentInfo(testDocId);

      expect(info.lineCount).toBe(3);
      expect(info.wordCount).toBe(6); // "Line 1 Line 2 Line 3"
      expect(info.characterCount).toBeGreaterThan(0);
    });

    test('should list all active documents', () => {
      tiptapClient.createDocument('doc1', 'Test 1');
      tiptapClient.createDocument('doc2', 'Test 2');

      const docs = tiptapClient.listDocuments();
      expect(docs).toContain('doc1');
      expect(docs).toContain('doc2');

      tiptapClient.deleteDocument('doc1');
      tiptapClient.deleteDocument('doc2');
    });

    test('should delete document', () => {
      tiptapClient.createDocument(testDocId, 'Test');
      tiptapClient.deleteDocument(testDocId);

      expect(() => {
        tiptapClient.getContent(testDocId);
      }).toThrow(TipTapError);
    });
  });

  describe('Position Conversion', () => {
    beforeEach(() => {
      tiptapClient.createDocument(testDocId, 'Line 1\nLine 2\nLine 3');
    });

    test('should convert position to line:column', () => {
      // Position 0 = start of document
      const pos1 = tiptapClient.positionToLineColumn(testDocId, 0);
      expect(pos1).toEqual({ line: 1, column: 1 });

      // Position 9 = start of "Line 2" (after paragraph boundary)
      const pos2 = tiptapClient.positionToLineColumn(testDocId, 9);
      expect(pos2).toEqual({ line: 2, column: 1 });

      // Position 17 = start of "Line 3"
      const pos3 = tiptapClient.positionToLineColumn(testDocId, 17);
      expect(pos3).toEqual({ line: 3, column: 1 });
    });

    test('should convert line:column to position', () => {
      // Start of document
      const pos1 = tiptapClient.lineColumnToPosition(testDocId, { line: 1, column: 1 });
      expect(pos1).toBe(1);

      // Start of line 2 (after paragraph boundary)
      const pos2 = tiptapClient.lineColumnToPosition(testDocId, { line: 2, column: 1 });
      expect(pos2).toBe(9);

      // Start of line 3
      const pos3 = tiptapClient.lineColumnToPosition(testDocId, { line: 3, column: 1 });
      expect(pos3).toBe(17);
    });

    test('should throw error for invalid line', () => {
      expect(() => {
        tiptapClient.lineColumnToPosition(testDocId, { line: 0, column: 1 });
      }).toThrow(PositionError);

      expect(() => {
        tiptapClient.lineColumnToPosition(testDocId, { line: 999, column: 1 });
      }).toThrow(PositionError);
    });

    test('should throw error for invalid column', () => {
      expect(() => {
        tiptapClient.lineColumnToPosition(testDocId, { line: 1, column: 0 });
      }).toThrow(PositionError);

      expect(() => {
        tiptapClient.lineColumnToPosition(testDocId, { line: 1, column: 999 });
      }).toThrow(PositionError);
    });

    test('should handle round-trip conversion', () => {
      const original = { line: 2, column: 3 };
      const offset = tiptapClient.lineColumnToPosition(testDocId, original);
      const converted = tiptapClient.positionToLineColumn(testDocId, offset);

      expect(converted).toEqual(original);
    });
  });

  describe('Text Editing', () => {
    beforeEach(() => {
      tiptapClient.createDocument(testDocId, 'Hello world');
    });

    test('should insert text at position', () => {
      tiptapClient.insertText(testDocId, { line: 1, column: 7 }, 'beautiful ');
      const content = tiptapClient.getContent(testDocId, 'text');
      expect(content).toContain('Hello beautiful world');
    });

    test('should delete range', () => {
      tiptapClient.deleteRange(testDocId, {
        from: { line: 1, column: 7 },
        to: { line: 1, column: 12 }
      });
      const content = tiptapClient.getContent(testDocId, 'text');
      expect(content).toBe('Hello ');
    });

    test('should get text in range', () => {
      const text = tiptapClient.getTextInRange(testDocId, {
        from: { line: 1, column: 1 },
        to: { line: 1, column: 6 } // Range is [inclusive, exclusive), so column 6 excludes the space
      });
      expect(text).toBe('Hello');
    });

    test('should replace range', () => {
      tiptapClient.replaceRange(
        testDocId,
        { from: { line: 1, column: 1 }, to: { line: 1, column: 6 } },
        'Goodbye'
      );
      const content = tiptapClient.getContent(testDocId, 'text');
      expect(content).toContain('Goodbye');
    });
  });

  describe('Clipboard Operations', () => {
    beforeEach(() => {
      tiptapClient.createDocument(testDocId, 'Hello world');
    });

    test('should copy text to clipboard', () => {
      const copied = tiptapClient.copyText(testDocId, {
        from: { line: 1, column: 1 },
        to: { line: 1, column: 6 }
      });
      expect(copied).toBe('Hello');

      // Original text should remain
      const content = tiptapClient.getContent(testDocId, 'text');
      expect(content).toBe('Hello world');
    });

    test('should cut text to clipboard', () => {
      const cut = tiptapClient.cutText(testDocId, {
        from: { line: 1, column: 1 },
        to: { line: 1, column: 6 }
      });
      expect(cut).toBe('Hello');

      // Text should be deleted
      const content = tiptapClient.getContent(testDocId, 'text');
      expect(content).toBe(' world');
    });

    test('should paste clipboard content', () => {
      // First copy something
      tiptapClient.copyText(testDocId, {
        from: { line: 1, column: 1 },
        to: { line: 1, column: 6 }
      });

      // Paste at different position
      tiptapClient.pasteText(testDocId, { line: 1, column: 12 });

      const content = tiptapClient.getContent(testDocId, 'text');
      expect(content).toContain('Hello');
    });

    test('should throw error when pasting empty clipboard', () => {
      expect(() => {
        tiptapClient.pasteText(testDocId, { line: 1, column: 1 });
      }).toThrow(TipTapError);
    });

    test('should maintain separate clipboards per document', () => {
      tiptapClient.createDocument('doc2', 'Second document');

      // Copy in first document
      tiptapClient.copyText(testDocId, {
        from: { line: 1, column: 1 },
        to: { line: 1, column: 6 }
      });

      // Clipboard should be empty in second document
      expect(() => {
        tiptapClient.pasteText('doc2', { line: 1, column: 1 });
      }).toThrow(TipTapError);

      tiptapClient.deleteDocument('doc2');
    });
  });

  describe('Search Operations', () => {
    beforeEach(() => {
      tiptapClient.createDocument(testDocId, 'The quick brown fox\nThe lazy dog\nThe end');
    });

    test('should find all occurrences', () => {
      const positions = tiptapClient.findText(testDocId, 'The');
      expect(positions.length).toBe(3);
      expect(positions[0]).toEqual({ line: 1, column: 1 });
      expect(positions[1]).toEqual({ line: 2, column: 1 });
      expect(positions[2]).toEqual({ line: 3, column: 1 });
    });

    test('should find with case sensitivity', () => {
      const caseInsensitive = tiptapClient.findText(testDocId, 'the', false);
      expect(caseInsensitive.length).toBe(3);

      const caseSensitive = tiptapClient.findText(testDocId, 'the', true);
      expect(caseSensitive.length).toBe(0); // No lowercase 'the'
    });

    test('should return empty array for no matches', () => {
      const positions = tiptapClient.findText(testDocId, 'nonexistent');
      expect(positions.length).toBe(0);
    });

    test('should find partial words', () => {
      const positions = tiptapClient.findText(testDocId, 'fox');
      expect(positions.length).toBe(1);
      expect(positions[0]).toEqual({ line: 1, column: 17 });
    });
  });

  describe('Multiline Operations', () => {
    beforeEach(() => {
      tiptapClient.createDocument(testDocId, 'Line 1\nLine 2\nLine 3\nLine 4');
    });

    test('should handle multiline text insertion', () => {
      tiptapClient.insertText(testDocId, { line: 2, column: 7 }, '\nInserted\n');
      const content = tiptapClient.getContent(testDocId, 'text');
      expect(content).toContain('Inserted');
    });

    test('should handle multiline range operations', () => {
      const text = tiptapClient.getTextInRange(testDocId, {
        from: { line: 2, column: 1 },
        to: { line: 3, column: 7 }
      });
      expect(text).toContain('Line 2');
      expect(text).toContain('Line 3');
    });

    test('should delete across multiple lines', () => {
      tiptapClient.deleteRange(testDocId, {
        from: { line: 2, column: 1 },
        to: { line: 3, column: 7 }
      });
      const content = tiptapClient.getContent(testDocId, 'text');
      expect(content).not.toContain('Line 2');
      expect(content).toContain('Line 1');
      expect(content).toContain('Line 4');
    });
  });

  describe('Edge Cases', () => {
    test('should handle empty document', () => {
      tiptapClient.createDocument(testDocId, '');
      const info = tiptapClient.getDocumentInfo(testDocId);
      expect(info.lineCount).toBeGreaterThanOrEqual(0);
      expect(info.wordCount).toBe(0);
    });

    test('should handle single character document', () => {
      tiptapClient.createDocument(testDocId, 'X');
      const content = tiptapClient.getContent(testDocId, 'text');
      expect(content).toBe('X');
    });

    test('should handle document with only newlines', () => {
      tiptapClient.createDocument(testDocId, '\n\n\n');
      const info = tiptapClient.getDocumentInfo(testDocId);
      expect(info.lineCount).toBeGreaterThan(1);
    });

    test('should handle special characters', () => {
      const specialText = 'Hello\tworld\r\nTest™';
      tiptapClient.createDocument(testDocId, specialText);
      const content = tiptapClient.getContent(testDocId, 'text');
      expect(content).toContain('Hello');
      expect(content).toContain('world');
    });
  });

  describe('Cleanup', () => {
    test('should cleanup all documents', () => {
      tiptapClient.createDocument('doc1', 'Test 1');
      tiptapClient.createDocument('doc2', 'Test 2');
      tiptapClient.createDocument('doc3', 'Test 3');

      tiptapClient.cleanup();

      const docs = tiptapClient.listDocuments();
      expect(docs.length).toBe(0);
    });
  });
});
