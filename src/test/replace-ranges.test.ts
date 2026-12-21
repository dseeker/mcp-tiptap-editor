import { describe, test, expect } from 'bun:test';
import { tiptapClient, PositionError } from '../tiptap/client';

const r = (l1: number, c1: number, l2: number, c2: number) => ({
  from: { line: l1, column: c1 },
  to: { line: l2, column: c2 }
});

describe('replaceRanges', () => {
  test('applies all edits in one revision and one undo step', () => {
    const id = 'rr1';
    tiptapClient.createDocument(id, 'aaa\nbbb\nccc');
    const rev = tiptapClient.getRevision(id);
    tiptapClient.replaceRanges(id, [
      { range: r(3, 1, 3, 4), text: 'C\nC' },
      { range: r(1, 1, 1, 4), text: 'A' }
    ]);
    expect(tiptapClient.getRevision(id)).toBe(rev + 1);
    expect(tiptapClient.getContent(id, 'text')).toBe('A\nbbb\nC\nC');
    tiptapClient.undo(id);
    expect(tiptapClient.getContent(id, 'text')).toBe('aaa\nbbb\nccc');
    tiptapClient.deleteDocument(id);
  });

  test('rejects overlap, no-op on empty', () => {
    const id = 'rr2';
    tiptapClient.createDocument(id, 'abcdef');
    expect(() =>
      tiptapClient.replaceRanges(id, [
        { range: r(1, 1, 1, 4), text: 'x' },
        { range: r(1, 3, 1, 5), text: 'y' }
      ])
    ).toThrow(PositionError);
    const rev = tiptapClient.getRevision(id);
    tiptapClient.replaceRanges(id, []);
    expect(tiptapClient.getRevision(id)).toBe(rev);
    tiptapClient.deleteDocument(id);
  });
});
