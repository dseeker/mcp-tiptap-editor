import { describe, test, expect } from 'bun:test';
import { tiptapClient } from '../tiptap/client';

describe('heading detection', () => {
  test('ignores # inside fences and strips closing hashes', () => {
    const id = 'toc-fence';
    const text = '# A\n```\n# not heading\n```\n## B ##\n~~~\n# no\n~~~\n### C';
    tiptapClient.createDocument(id, text);
    const toc = tiptapClient.getTableOfContents(id);
    expect(toc.map((h) => h.text)).toEqual(['A', 'B', 'C']);
    expect(tiptapClient.findHeading(id, 'not heading')).toBeNull();
    expect(tiptapClient.getBlockBoundaries(id, 1).end).toBe(9);
    tiptapClient.deleteDocument(id);
  });
});

describe('parent and siblings ignore fenced comments', () => {
  test('# inside a code fence is not a heading', () => {
    const id = 'fence-nav';
    tiptapClient.createDocument(
      id,
      ['# Top', '## A', '```bash', '# not a heading', '```', 'text', '## B'].join('\n')
    );
    expect(tiptapClient.getParentHeading(id, 6)?.text).toBe('Top');
    expect(tiptapClient.getSiblingHeadings(id, 2).map((h) => h.text)).toEqual(['A', 'B']);
    tiptapClient.deleteDocument(id);
  });
});
