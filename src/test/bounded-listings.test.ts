/**
 * Listings stay small on huge documents; outline hashes only on request
 */

import { afterEach, describe, expect, test } from 'bun:test';
import { documentTool } from '../tools/document';
import { editTool } from '../tools/edit';
import { navigateTool } from '../tools/navigate';
import { searchTool } from '../tools/search';
import { structureTool } from '../tools/structure';
import { tiptapClient } from '../tiptap/client';

const id = 'bounded-doc';
type Tool = { handler: (args: never) => Promise<unknown> };
const call = async (tool: Tool, args: Record<string, unknown>) => {
  const result = await tool.handler({ documentId: id, ...args } as never);
  return (result as { content: Array<{ text: string }> }).content[0].text;
};

const LISTINGS: Array<[string, Tool, Record<string, unknown>]> = [
  ['outline', navigateTool, { operation: 'outline' }],
  ['select', navigateTool, { operation: 'select', selector: 'line', maxResults: 100000 }],
  ['get_toc', structureTool, { operation: 'get_toc' }],
  ['get_hierarchy', structureTool, { operation: 'get_hierarchy' }],
  ['extract_code', structureTool, { operation: 'extract_code' }],
  ['extract_links', structureTool, { operation: 'extract_links' }],
  ['extract_images', structureTool, { operation: 'extract_images' }],
  ['get_lines', editTool, { operation: 'get_lines', startLine: 1, endLine: 1 }],
  ['read', documentTool, { operation: 'read' }],
  ['find_text', searchTool, { operation: 'find_text', searchText: 'a', maxResults: 100000 }],
  ['find_text regex', searchTool, { operation: 'find_text', searchText: '.+', regex: true }]
];

const HEADINGS = Array.from(
  { length: 5000 },
  (_, i) => `## Heading ${i} [a](u${i}) ![a](i${i})\n\`\`\`js\na()\n\`\`\``
).join('\n');
const LONG_LINE = `# ${'a [a](b) ![a](c) '.repeat(120_000)}`;

afterEach(() => tiptapClient.deleteDocument(id));

describe.each([
  ['a 5,000-heading document', HEADINGS],
  ['a 2 MB single line', LONG_LINE]
])('%s', (_name, source) => {
  test.each(LISTINGS)('%s returns under 10k chars', async (_op, tool, args) => {
    tiptapClient.createDocument(id, source);
    const out = await call(tool, args);
    expect(out.length).toBeLessThan(10_000);
  });
});

describe('truncation notes', () => {
  test('get_lines says where to continue', async () => {
    tiptapClient.createDocument(id, HEADINGS);
    const out = await call(editTool, { operation: 'get_lines', startLine: 1, endLine: 9000 });
    expect(out.length).toBeLessThan(10_000);
    expect(out).toMatch(/\[truncated; continue with startLine=\d+\]$/);
  });

  test('a long line is windowed by column', async () => {
    tiptapClient.createDocument(id, LONG_LINE);
    const out = await call(documentTool, { operation: 'read' });
    expect(out).toContain(`columns 1-8000 of ${LONG_LINE.length}`);
  });

  test('outline says how to narrow and adds hashes only on request', async () => {
    tiptapClient.createDocument(id, HEADINGS);
    const plain = await call(navigateTool, { operation: 'outline' });
    expect(plain).toContain('L1 ## Heading 0');
    expect(plain).toContain('[truncated; +');
    expect(plain).toContain('maxDepth');
    expect(plain).not.toContain('sec-hash');
    const hashed = await call(navigateTool, { operation: 'outline', hashes: true });
    expect(hashed).toMatch(/\(\d+w, sec-hash [0-9a-f]{6}\)/);
  });
});

describe('what a truncated listing leaves out', () => {
  const rows = (n: number) => Array.from({ length: n }, (_, i) => `needle ${i} ${'x'.repeat(60)}`);

  test.each([
    ['find_text', searchTool, { operation: 'find_text', searchText: 'needle' }, rows(600)],
    [
      'select',
      navigateTool,
      { operation: 'select', selector: 'paragraph' },
      rows(600).flatMap((r) => [r, ''])
    ]
  ] as Array<[string, Tool, Record<string, unknown>, string[]]>)(
    '%s counts every hidden match',
    async (_name, tool, args, lines) => {
      tiptapClient.createDocument(id, lines.join('\n'));
      const out = await call(tool, { ...args, maxResults: 300 });
      const shown = out.split('\n').filter((l) => /^L\d/.test(l)).length;
      expect(out).toContain(`+${600 - shown} more`);
      expect(await call(tool, { ...args, maxResults: 3 })).toContain('[+597 more] [truncated;');
    }
  );

  test('get_changes never cuts a line number', async () => {
    tiptapClient.createDocument(id, ['same', ...rows(2999)].join('\n'));
    await editTool.handler({
      documentId: id,
      operation: 'replace_all',
      searchText: 'needle',
      replaceText: 'pin'
    } as never);
    const out = await call(searchTool, { operation: 'get_changes' });
    const [list, more] = out.replace('Changed lines: ', '').split(' [truncated; +');
    const numbers = list.split(', ').map(Number);
    expect(numbers).toEqual(numbers.map((_, i) => i + 2));
    expect(more).toBe(`${2999 - numbers.length} more lines; use document changes]`);
  });
});
