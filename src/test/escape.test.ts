/**
 * Tests that plain-text lines containing HTML-like characters round-trip unchanged
 */

import { describe, test, expect, afterEach } from 'bun:test';
import { tiptapClient } from '../tiptap/client';

const testDocId = 'escape-test-doc';
const specialLines = [
  'a<b && c>d',
  'List<string> x = new List<string>();',
  '<script>alert(1)</script>'
];
const specialText = specialLines.join('\n');

describe('Plain text escaping', () => {
  afterEach(() => {
    try {
      tiptapClient.deleteDocument(testDocId);
    } catch {
      // Ignore if document doesn't exist
    }
  });

  test('createDocument keeps <, >, & as literal text', () => {
    tiptapClient.createDocument(testDocId, specialText);
    expect(tiptapClient.getContent(testDocId, 'text')).toBe(specialText);
  });

  test('setContent keeps <, >, & as literal text', () => {
    tiptapClient.createDocument(testDocId, 'placeholder');
    tiptapClient.setContent(testDocId, specialText, 'text');
    expect(tiptapClient.getContent(testDocId, 'text')).toBe(specialText);
  });

  test('escapes quotes and ampersand entities literally', () => {
    const text = 'say "hi" & it\'s &amp; done';
    tiptapClient.createDocument(testDocId, text);
    expect(tiptapClient.getContent(testDocId, 'text')).toBe(text);
  });
});

describe('Escaping on edit paths', () => {
  afterEach(() => {
    try {
      tiptapClient.deleteDocument(testDocId);
    } catch {
      // already deleted
    }
  });

  test('content starting with "<" stays text', () => {
    tiptapClient.createDocument(testDocId, '<b>x</b>\nnext');
    expect(tiptapClient.getContent(testDocId, 'text')).toBe('<b>x</b>\nnext');
    tiptapClient.setContent(testDocId, '<em>y</em>');
    expect(tiptapClient.getContent(testDocId, 'text')).toBe('<em>y</em>');
  });

  test('insertText keeps markup-like text', () => {
    tiptapClient.createDocument(testDocId, 'ab');
    tiptapClient.insertText(testDocId, { line: 1, column: 2 }, '<em>x</em> & ');
    expect(tiptapClient.getContent(testDocId, 'text')).toBe('a<em>x</em> & b');
  });
});
