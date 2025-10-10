/**
 * Simple smoke tests for TipTap integration
 */

import { describe, test, expect, afterEach } from 'bun:test';
import { tiptapClient } from '../tiptap/client';
import { tiptapTools } from '../tools/tiptap';

describe('TipTap Simple Integration', () => {
  const testDocId = 'smoke-test';

  afterEach(() => {
    tiptapClient.cleanup();
  });

  test('should create and retrieve simple document', () => {
    tiptapClient.createDocument(testDocId, 'Hello world');
    const content = tiptapClient.getContent(testDocId, 'text');

    expect(content).toContain('Hello world');
  });

  test('should handle multiline content', () => {
    tiptapClient.createDocument(testDocId, 'Line 1\nLine 2\nLine 3');
    const content = tiptapClient.getContent(testDocId, 'text');

    expect(content).toContain('Line 1');
    expect(content).toContain('Line 2');
    expect(content).toContain('Line 3');
  });

  test('should get document info', () => {
    tiptapClient.createDocument(testDocId, 'Line 1\nLine 2\nLine 3');
    const info = tiptapClient.getDocumentInfo(testDocId);

    expect(info.lineCount).toBeGreaterThan(0);
    expect(info.wordCount).toBeGreaterThan(0);
  });

  test('should list documents', () => {
    tiptapClient.createDocument('doc1', 'Test 1');
    tiptapClient.createDocument('doc2', 'Test 2');

    const docs = tiptapClient.listDocuments();
    expect(docs.length).toBe(2);
    expect(docs).toContain('doc1');
    expect(docs).toContain('doc2');
  });

  test('MCP create_document tool should work', async () => {
    const result = await tiptapTools.create_document.handler({
      documentId: testDocId,
      content: 'Test content'
    });

    expect(result.content[0].text).toContain('Created document');
  });

  test('MCP get_document_content tool should work', async () => {
    await tiptapTools.create_document.handler({
      documentId: testDocId,
      content: 'Test content'
    });

    const result = await tiptapTools.get_document_content.handler({
      documentId: testDocId,
      format: 'text'
    });

    expect(result.content[0].text).toContain('Test content');
  });

  test('should find text', () => {
    tiptapClient.createDocument(testDocId, 'The quick brown fox\nThe lazy dog');
    const positions = tiptapClient.findText(testDocId, 'The');

    expect(positions.length).toBeGreaterThan(0);
  });

  test('should handle empty document', () => {
    tiptapClient.createDocument(testDocId, '');
    const content = tiptapClient.getContent(testDocId, 'text');

    expect(typeof content).toBe('string');
  });

  test('should delete document', () => {
    tiptapClient.createDocument(testDocId, 'Test');
    tiptapClient.deleteDocument(testDocId);

    const docs = tiptapClient.listDocuments();
    expect(docs).not.toContain(testDocId);
  });

  test('should handle HTML content', () => {
    tiptapClient.createDocument(testDocId, '<p>Hello</p><p>World</p>');
    const html = tiptapClient.getContent(testDocId, 'html');

    expect(typeof html).toBe('string');
    expect(html).toContain('Hello');
    expect(html).toContain('World');
  });
});
