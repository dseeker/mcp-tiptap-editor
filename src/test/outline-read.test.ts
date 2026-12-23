/**
 * Tests for navigate.outline and document.read
 */

import { afterEach, beforeEach, describe, expect, test } from 'bun:test';
import { documentTool } from '../tools/document';
import { navigateTool } from '../tools/navigate';
import { tiptapClient } from '../tiptap/client';

const id = 'outline-read-doc';
const text = (r: { content: Array<{ text: string }> }) => r.content[0].text;
const read = (extra: Record<string, unknown>) =>
  documentTool.handler({ operation: 'read', documentId: id, ...extra } as never);

const SOURCE = '# Title\nintro words here\n## Alpha\nsecret alpha body\n## Beta\nbeta body';

describe('navigate.outline', () => {
  beforeEach(() => tiptapClient.createDocument(id, SOURCE));
  afterEach(() => tiptapClient.deleteDocument(id));

  test('lists headings with words and hash, no body text', async () => {
    const out = text(await navigateTool.handler({ operation: 'outline', documentId: id } as never));
    expect(out).toContain('L1 # Title');
    expect(out).toMatch(/L3\s+## Alpha {2}\(words 3, sec-hash [0-9a-f]{6}\)/);
    expect(out).not.toContain('secret alpha body');
    expect(out).toContain('lines');
  });

  test('maxDepth hides deeper headings', async () => {
    const out = text(
      await navigateTool.handler({ operation: 'outline', documentId: id, maxDepth: 1 } as never)
    );
    expect(out).not.toContain('Alpha');
  });
});

describe('document.read', () => {
  beforeEach(() => tiptapClient.createDocument(id, SOURCE));
  afterEach(() => tiptapClient.deleteDocument(id));

  test('prefixes line numbers and honors ranges', async () => {
    const out = text(await read({ startLine: 3, endLine: 4 }));
    expect(out).toBe('L3: ## Alpha\nL4: secret alpha body\n[rev 0]');
  });

  test('heading selects its section', async () => {
    const out = text(await read({ heading: 'Alpha' }));
    expect(out).toContain('secret alpha body');
    expect(out).not.toContain('beta body');
  });

  test('truncates at budget and continues with cursor', async () => {
    const lines = Array.from({ length: 40 }, (_, i) => `line number ${i + 1} xxxxxxxxxx`);
    tiptapClient.setContent(id, lines.join('\n'), 'text');
    const first = text(await read({ maxTokens: 50 }));
    const match = first.match(/\[truncated; next cursor=(\d+)\]/);
    expect(match).not.toBeNull();
    const cursor = Number(match![1]);
    const second = text(await read({ maxTokens: 50, cursor }));
    expect(second).toContain(`L${cursor}:`);
    expect(first).not.toContain(`L${cursor}:`);
  });

  test('invalid range is a UserError', async () => {
    await expect(read({ startLine: 99 })).rejects.toThrow('Invalid range');
    await expect(read({ startLine: 4, endLine: 2 })).rejects.toThrow('Invalid range');
    await expect(read({ heading: 'Nope' })).rejects.toThrow('not found');
  });
});

describe('read heading sections', () => {
  beforeEach(() => {
    tiptapClient.createDocument(id, '# T\n## Alpha\na1\na2\na3\n## alpha\nb1');
  });
  afterEach(() => tiptapClient.deleteDocument(id));

  test('ambiguous heading lists lines', async () => {
    await expect(read({ heading: 'ALPHA' })).rejects.toThrow('ambiguous (lines 2, 6)');
  });

  test('section-relative startLine/cursor and end of section', async () => {
    tiptapClient.deleteDocument(id);
    tiptapClient.createDocument(id, '# T\n## Only\na1\na2\n## Z\nz');
    expect(text(await read({ heading: 'only', startLine: 2 }))).toBe('L3: a1\nL4: a2\n[rev 0]');
    expect(text(await read({ heading: 'only', cursor: 99 }))).toBe('[end of section]\n[rev 0]');
  });
});
