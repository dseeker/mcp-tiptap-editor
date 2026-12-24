import { afterEach, describe, expect, test } from 'bun:test';
import { tiptapClient } from '../tiptap/client.js';

const doc = () => tiptapClient.createDocument('c', '# a\nb\nc');
afterEach(() => tiptapClient.cleanup());

const bad: Array<[string, (line: number) => unknown]> = [
  ['getLines', (n) => tiptapClient.getLines('c', n, 2)],
  ['selectParagraphAtLine', (n) => tiptapClient.selectParagraphAtLine('c', n)],
  ['getBlockBoundaries', (n) => tiptapClient.getBlockBoundaries('c', n)],
  ['getNextHeading', (n) => tiptapClient.getNextHeading('c', n)],
  ['getPreviousHeading', (n) => tiptapClient.getPreviousHeading('c', n)],
  ['getParentHeading', (n) => tiptapClient.getParentHeading('c', n)],
  ['getSiblingHeadings', (n) => tiptapClient.getSiblingHeadings('c', n)],
  ['lineColumnToPosition', (n) => tiptapClient.lineColumnToPosition('c', { line: n, column: 1 })],
  ['insertLines', (n) => tiptapClient.insertLines('c', n, ['x'])],
  ['deleteLines', (n) => tiptapClient.deleteLines('c', n, 2)]
];

describe('every line entry point rejects a line that is no positive integer', () => {
  test.each(bad)('%s', (_name, call) => {
    doc();
    for (const line of [0, -1, 1.5]) expect(() => call(line)).toThrow(/range/);
    expect(tiptapClient.getContent('c', 'text')).toBe('# a\nb\nc');
  });
});
