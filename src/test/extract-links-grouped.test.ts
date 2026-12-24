import { afterEach, expect, test } from 'bun:test';
import { structureTool } from '../tools/structure';
import { tiptapClient } from '../tiptap/client';

const ID = 'links-grouped';

afterEach(() => tiptapClient.cleanup());

test('a long link list is grouped by target, with every line', async () => {
  const lines = Array.from({ length: 12 }, (_, i) => `[n${i}](#${i % 2 ? 'odd' : 'even'})`);
  tiptapClient.createDocument(ID, lines.join('\n'));
  const out = await structureTool.handler({ documentId: ID, operation: 'extract_links' } as never);
  expect(out.content[0].text).toBe(
    'Found 12 links:\n  #even: L1,3,5,7,9,11\n  #odd: L2,4,6,8,10,12'
  );
});
