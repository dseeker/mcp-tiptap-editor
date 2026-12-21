import { describe, test, expect, afterEach } from 'bun:test';
import { tiptapClient, TipTapError } from '../tiptap/client';

const KEYS = ['TIPTAP_MAX_DOCUMENTS', 'TIPTAP_MAX_DOCUMENT_BYTES'] as const;

afterEach(() => {
  for (const k of KEYS) delete process.env[k];
  tiptapClient.cleanup();
});

describe('resource limits', () => {
  test('rejects documents beyond max count', () => {
    process.env.TIPTAP_MAX_DOCUMENTS = '2';
    tiptapClient.createDocument('a');
    tiptapClient.createDocument('b');
    expect(() => tiptapClient.createDocument('c')).toThrow(TipTapError);
  });

  test('rejects oversized initial content', () => {
    process.env.TIPTAP_MAX_DOCUMENT_BYTES = '10';
    expect(() => tiptapClient.createDocument('a', 'x'.repeat(11))).toThrow(TipTapError);
  });

  test('rejects oversized setContent but keeps doc usable', () => {
    process.env.TIPTAP_MAX_DOCUMENT_BYTES = '10';
    tiptapClient.createDocument('a', 'ok');
    expect(() => tiptapClient.setContent('a', 'é'.repeat(6))).toThrow(TipTapError);
    tiptapClient.setContent('a', 'fine');
  });

  test('defaults allow normal use', () => {
    for (let i = 0; i < 5; i++) tiptapClient.createDocument(`d${i}`, 'hello '.repeat(1000));
    tiptapClient.setContent('d0', 'new content');
  });

  test('env override raises the limit', () => {
    process.env.TIPTAP_MAX_DOCUMENTS = '60';
    for (let i = 0; i < 55; i++) tiptapClient.createDocument(`d${i}`);
  });
});

describe('size limit on edits', () => {
  test('insertText past the cap is rejected', () => {
    process.env.TIPTAP_MAX_DOCUMENT_BYTES = '200';
    try {
      tiptapClient.createDocument('big', 'small');
      expect(() =>
        tiptapClient.insertText('big', { line: 1, column: 1 }, 'x'.repeat(500))
      ).toThrow();
      expect(tiptapClient.getContent('big', 'text')).toBe('small');
    } finally {
      delete process.env.TIPTAP_MAX_DOCUMENT_BYTES;
      tiptapClient.cleanup();
    }
  });
});
