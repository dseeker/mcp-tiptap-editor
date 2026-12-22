/**
 * Regression tests for heading/fence parsing, block ops, siblings and TOC slugs
 */

import { describe, test, expect, afterEach } from 'bun:test';
import { sectionTool } from '../tools/section';
import { navigateTool } from '../tools/navigate';
import { searchTool } from '../tools/search';
import { clipboardTool } from '../tools/clipboard';
import { structureTool } from '../tools/structure';
import { formatTool } from '../tools/format';
import { tiptapClient } from '../tiptap/client';

const ID = 'fix-headings';

type Tool = { handler: (args: never) => Promise<unknown> };
const call = async (tool: Tool, args: Record<string, unknown>): Promise<string> => {
  const out = (await tool.handler({ documentId: ID, ...args } as never)) as {
    content: { text: string }[];
  };
  return out.content[0].text;
};
const open = (content: string) => tiptapClient.createDocument(ID, content);
const text = () => tiptapClient.getContent(ID, 'text') as string;

afterEach(() => tiptapClient.cleanup());

describe('heading parser', () => {
  test('indented heading ends the previous section', async () => {
    open('## A\n\na\n\n  ## B\n\nb\n');
    await call(sectionTool, { operation: 'delete', path: 'A' });
    expect(text()).toBe('  ## B\n\nb\n');
  });

  test('rename keeps indent and CR', async () => {
    open('  ## B\r\nb\r\n');
    await call(sectionTool, { operation: 'rename', path: 'B', newTitle: 'C' });
    expect(text()).toBe('  ## C\r\nb\r\n');
  });

  test('CRLF headings and fences in a mixed-EOL document', async () => {
    open('## A\n\na\n\n```\r\n# not\r\n```\r\n## B\r\n\r\nb\r\n');
    expect(tiptapClient.getTableOfContents(ID).map((h) => h.text)).toEqual(['A', 'B']);
    await call(sectionTool, { operation: 'delete', path: 'A' });
    expect(text()).toBe('## B\r\n\r\nb\r\n');
  });

  test('level conversion keeps indent and CR', async () => {
    open('  ## B\r\nb');
    tiptapClient.convertHeadingLevels(ID, 2, 3);
    expect(text()).toBe('  ### B\r\nb');
  });

  test('heading format on an indented heading replaces its markers', async () => {
    open('  ## B');
    await call(formatTool, { operation: 'apply_heading', line: 1, format: 'h3' });
    expect(text()).toBe('  ### B');
  });

  test('select matches ATX headings with closing hashes', async () => {
    open('## Foo ##\n\n## #tag');
    const select = (selector: string) => call(navigateTool, { operation: 'select', selector });
    expect(await select('heading[text=Foo]')).toContain('L1');
    expect(await select("heading[text='#tag']")).toContain('L3');
  });
});

describe('block ops', () => {
  const DOC = '# Setup advanced\nx\n# Setup\ny\n';

  test('exact heading wins over substring', async () => {
    open(DOC);
    await call(clipboardTool, { operation: 'cut_block', headingText: 'Setup' });
    expect(text()).toBe('# Setup advanced\nx\n');
  });

  test('ambiguous substring is an error listing candidates', async () => {
    open(DOC);
    await expect(
      call(clipboardTool, { operation: 'cut_block', headingText: 'Set' })
    ).rejects.toThrow(/Setup advanced.*Setup/s);
    expect(text()).toBe(DOC);
  });

  test('unique substring reports the real heading', async () => {
    open(DOC);
    const out = await call(searchTool, { operation: 'find_heading', text: 'advanced' });
    expect(out).toContain('"Setup advanced"');
  });

  test('cut of the last section keeps the final newline', async () => {
    open('# A\na\n# B\nb\n');
    await call(clipboardTool, { operation: 'cut_block', headingText: 'B' });
    expect(text()).toBe('# A\na\n');
  });

  const move = (headingText: string, targetLine: number) =>
    call(navigateTool, { operation: 'move_block', headingText, targetLine });

  test('move_block rejects targets inside the section or out of range', async () => {
    const doc = '# A\na1\na2\n# B\nb';
    open(doc);
    for (const target of [2, 0, -3, 999, 1.5]) {
      await expect(move('A', target)).rejects.toThrow();
    }
    await move('A', 1);
    await move('A', 4);
    expect(text()).toBe(doc);
  });

  test('move_block to the end keeps separator and final newline', async () => {
    for (const target of [6, 7]) {
      open('# A\na\n\n# B\nb\n');
      await move('A', target);
      expect(text()).toBe('# B\nb\n\n# A\na\n');
      tiptapClient.cleanup();
    }
  });

  test('move_block of the last section to the front keeps the separator', async () => {
    open('# A\na\n\n# B\nb\n');
    await move('B', 1);
    expect(text()).toBe('# B\nb\n\n# A\na\n');
  });

  test('get_siblings stays under the own parent', async () => {
    const siblings = (fromLine: number) =>
      tiptapClient.getSiblingHeadings(ID, fromLine).map((h) => h.text);
    open('# P1\n## a\n## b\n# P2\n## c\n## d');
    expect(siblings(5)).toEqual(['c', 'd']);
    tiptapClient.cleanup();
    open('# P\n### a\n## x\n### c\n### d');
    expect(siblings(4)).toEqual(['c', 'd']);
  });
});

describe('update_toc', () => {
  const update = () => call(structureTool, { operation: 'update_toc', insertLine: 1 });

  test('anchors match section.rename slugs', async () => {
    open('# Über uns\n# 日本語\n# Setup\n# Setup\n# [API](http://x.io) v1\n# A & B');
    await update();
    for (const entry of [
      '[Über uns](#über-uns)',
      '[日本語](#日本語)',
      '[Setup](#setup)',
      '[Setup](#setup-1)',
      '[API v1](#api-v1)',
      '[A & B](#a--b)'
    ]) {
      expect(text()).toContain(entry);
    }
    const out = await call(sectionTool, {
      operation: 'rename',
      path: 'Über uns',
      newTitle: 'Kontakt'
    });
    expect(out).toContain('1 links updated');
  });

  test('running again replaces the TOC in place and keeps prose', async () => {
    open('intro\n\n## Table of Contents\n\n- [Old](#old)\n\nkeep me\n\n## New\n');
    await update();
    expect(text()).toBe('intro\n\n## Table of Contents\n\n  - [New](#new)\n\nkeep me\n\n## New\n');
    const once = text();
    await update();
    expect(text()).toBe(once);
  });

  test('no headings is an error', async () => {
    open('plain');
    await expect(update()).rejects.toThrow(/no headings/i);
    expect(text()).toBe('plain');
  });
});
