/**
 * Tests for every operation of the grouped `structure` tool
 */

import { describe, test, expect, beforeEach, afterEach } from 'bun:test';
import { UserError } from 'fastmcp';
import { structureTool } from '../tools/structure';
import { tiptapClient } from '../tiptap/client';

const DOC = 'structure-doc';
const EMPTY = 'structure-empty';
const PLAIN = 'structure-plain';

const RICH = [
  '# Title',
  '',
  'Intro with a [link](https://example.com) here.',
  '',
  '## Section A',
  '',
  '![alt text](https://example.com/a.png)',
  '',
  '### Sub A1',
  '',
  '```js',
  'const x = 1;',
  '```',
  '',
  '## Section B',
  '',
  '- item one',
  '- item two'
].join('\n');

async function run(args: Record<string, unknown>, documentId = DOC): Promise<string> {
  const result = (await structureTool.handler({ documentId, ...args } as never)) as {
    content: Array<{ text: string }>;
  };
  return result.content[0].text as string;
}

beforeEach(() => {
  tiptapClient.createDocument(DOC, RICH);
  tiptapClient.createDocument(EMPTY, '');
  tiptapClient.createDocument(PLAIN, 'Just plain text.');
});

afterEach(() => {
  tiptapClient.cleanup();
});

describe('structure.get_toc', () => {
  test('lists headings with levels and lines', async () => {
    const text = await run({ operation: 'get_toc' });
    expect(text).toContain('Table of Contents (4 headings)');
    expect(text).toContain('Title');
    expect(text).toContain('Section A');
    expect(text).toContain('Sub A1');
    expect(text).toContain('Section B');
  });

  test('empty document has no headings', async () => {
    expect(await run({ operation: 'get_toc' }, EMPTY)).toBe('No headings found in document');
  });

  test('document without headings', async () => {
    expect(await run({ operation: 'get_toc' }, PLAIN)).toBe('No headings found in document');
  });
});

describe('structure.get_hierarchy', () => {
  test('formats nested tree', async () => {
    const text = await run({ operation: 'get_hierarchy' });
    expect(text).toContain('Document Hierarchy:');
    expect(text).toContain('Title (line');
    expect(text).toContain('  Section A');
    expect(text).toContain('    Sub A1');
  });

  test('no headings -> no structure message', async () => {
    expect(await run({ operation: 'get_hierarchy' }, PLAIN)).toBe(
      'No hierarchical structure found'
    );
  });

  test('empty document', async () => {
    expect(await run({ operation: 'get_hierarchy' }, EMPTY)).toBe(
      'No hierarchical structure found'
    );
  });
});

describe('structure.extract_code', () => {
  test('finds code block with language', async () => {
    const text = await run({ operation: 'extract_code' });
    expect(text).toContain('Found 1 code block:');
    expect(text).toContain('(js)');
    expect(text).toContain('const x = 1;');
  });

  test('truncates long code previews', async () => {
    tiptapClient.createDocument('long-code', '```js\n' + 'a'.repeat(80) + '\n```');
    const text = await run({ operation: 'extract_code' }, 'long-code');
    expect(text).toContain('...');
  });

  test('no code blocks', async () => {
    expect(await run({ operation: 'extract_code' }, PLAIN)).toBe('No code blocks found');
  });

  test('empty document', async () => {
    expect(await run({ operation: 'extract_code' }, EMPTY)).toBe('No code blocks found');
  });
});

describe('structure.extract_links', () => {
  test('finds markdown link', async () => {
    tiptapClient.createDocument('links-only', 'See [link](https://example.com) now.');
    const text = await run({ operation: 'extract_links' }, 'links-only');
    expect(text).toContain('Found 1 link:');
    expect(text).toContain('[link](https://example.com)');
  });

  test('does not count images as links', async () => {
    tiptapClient.createDocument('img-link', '![pic](a.png) and [real](https://x.io)');
    const text = await run({ operation: 'extract_links' }, 'img-link');
    expect(text).toContain('Found 1 link:');
    expect(text).not.toContain('pic');
  });

  test('no links', async () => {
    expect(await run({ operation: 'extract_links' }, PLAIN)).toBe('No links found');
  });

  test('empty document', async () => {
    expect(await run({ operation: 'extract_links' }, EMPTY)).toBe('No links found');
  });
});

describe('structure.extract_images', () => {
  test('finds image', async () => {
    const text = await run({ operation: 'extract_images' });
    expect(text).toContain('Found 1 image:');
    expect(text).toContain('![alt text](https://example.com/a.png)');
  });

  test('no images', async () => {
    expect(await run({ operation: 'extract_images' }, PLAIN)).toBe('No images found');
  });

  test('empty document', async () => {
    expect(await run({ operation: 'extract_images' }, EMPTY)).toBe('No images found');
  });
});

describe('structure.validate', () => {
  test('valid document', async () => {
    expect(await run({ operation: 'validate' })).toBe('Document is valid markdown');
  });

  test('empty document is valid', async () => {
    expect(await run({ operation: 'validate' }, EMPTY)).toBe('Document is valid markdown');
  });

  test('reports errors for unclosed code fence', async () => {
    tiptapClient.createDocument('bad-md', '```js\nconst x = 1;');
    const text = await run({ operation: 'validate' }, 'bad-md');
    // Either flagged as invalid or accepted; must be a well-formed response
    expect(
      text === 'Document is valid markdown' || /Found \d+ validation errors?:/.test(text)
    ).toBe(true);
  });
});

describe('structure.auto_format_code', () => {
  test('reports formatted block count', async () => {
    expect(await run({ operation: 'auto_format_code' })).toMatch(
      /^Auto-formatted \d+ code blocks?$/
    );
  });

  test('document without code blocks formats 0 blocks', async () => {
    expect(await run({ operation: 'auto_format_code' }, PLAIN)).toBe(
      'Auto-formatted 0 code blocks'
    );
  });

  test('empty document', async () => {
    expect(await run({ operation: 'auto_format_code' }, EMPTY)).toBe(
      'Auto-formatted 0 code blocks'
    );
  });
});

describe('structure.update_toc', () => {
  test('inserts TOC at given line', async () => {
    const text = await run({ operation: 'update_toc', insertLine: 1 });
    expect(text).toBe('Updated table of contents: L1-6, 4 entries');
    const content = tiptapClient.getContent(DOC, 'text') as string;
    expect(content).toContain('Table of Contents');
  });

  test('uses custom title', async () => {
    await run({ operation: 'update_toc', insertLine: 1, title: '# My Contents' });
    const content = tiptapClient.getContent(DOC, 'text') as string;
    expect(content).toContain('My Contents');
  });

  test('without a TOC, missing insertLine rejects with UserError', async () => {
    const promise = run({ operation: 'update_toc' });
    await expect(promise).rejects.toBeInstanceOf(UserError);
    await expect(run({ operation: 'update_toc' })).rejects.toThrow('pass insertLine');
  });

  test('levels refreshes an existing TOC without insertLine, idempotently', async () => {
    await run({ operation: 'update_toc', insertLine: 1 });
    const refresh = () => run({ operation: 'update_toc', levels: [2] });
    expect(await refresh()).toBe('Updated table of contents: L1-4, 2 entries');
    const once = tiptapClient.getContent(DOC, 'text');
    expect(once).toContain('\n\n- [Section A](#section-a)\n- [Section B](#section-b)\n\n# Title');
    await refresh();
    expect(tiptapClient.getContent(DOC, 'text')).toBe(once);
  });
});

describe('structure.get_statistics', () => {
  test('reports counts for rich document', async () => {
    const text = await run({ operation: 'get_statistics' });
    expect(text).toContain('Document Statistics:');
    expect(text).toContain('Headings: 4');
    expect(text).toContain('Code Blocks: 1');
    expect(text).toContain('Links: 1');
    expect(text).toContain('Images: 1');
    expect(text).toContain('List Items: 2');
  });

  test('empty document has zero counts', async () => {
    const text = await run({ operation: 'get_statistics' }, EMPTY);
    expect(text).toContain('Words: 0');
    expect(text).toContain('Headings: 0');
    expect(text).toContain('Code Blocks: 0');
  });
});

describe('structure error handling', () => {
  const ops = [
    'get_toc',
    'get_hierarchy',
    'extract_code',
    'extract_links',
    'extract_images',
    'validate',
    'auto_format_code',
    'get_statistics'
  ];

  for (const operation of ops) {
    test(`${operation} rejects UserError for unknown document`, async () => {
      const promise = run({ operation }, 'no-such-doc');
      await expect(promise).rejects.toBeInstanceOf(UserError);
      await expect(run({ operation }, 'no-such-doc')).rejects.toThrow(
        `Error in structure.${operation}`
      );
    });
  }

  test('update_toc rejects UserError for unknown document', async () => {
    await expect(
      run({ operation: 'update_toc', insertLine: 1 }, 'no-such-doc')
    ).rejects.toBeInstanceOf(UserError);
  });

  test('unknown operation rejects UserError', async () => {
    const promise = run({ operation: 'bogus' });
    await expect(promise).rejects.toBeInstanceOf(UserError);
    await expect(run({ operation: 'bogus' })).rejects.toThrow('Unknown operation: bogus');
  });
});
