import { afterAll, afterEach, describe, expect, test } from 'bun:test';
import { mkdirSync, rmSync, writeFileSync } from 'fs';
import path from 'path';
import { toolRegistry, wrapHandler } from '../tools/index';
import { autofixMarkdown } from '../tools/structure';
import { tiptapClient, parseHeadings } from '../tiptap/client';

// Regressions found by dogfooding the server as a real MCP client on real markdown.
const tool = (name: string) => wrapHandler(toolRegistry[name].handler);
const call = (name: string, args: Record<string, unknown>) =>
  tool(name)(args) as Promise<{ content: Array<{ text: string }> }>;
const text = (id: string) => tiptapClient.getContent(id, 'text') as string;
const TMP_DIR = path.join('src', 'test', 'tmp-dogfood');

describe('dogfood regressions', () => {
  afterEach(() => tiptapClient.cleanup());
  afterAll(() => rmSync(TMP_DIR, { recursive: true, force: true }));

  test('undo after load_from_file never reverts the load itself', async () => {
    mkdirSync(TMP_DIR, { recursive: true });
    const file = path.join(TMP_DIR, 'a.md');
    writeFileSync(file, 'a\nb\nc\n');
    await call('document', { operation: 'load_from_file', documentId: 'd', filePath: file });
    await call('edit', { operation: 'insert_lines', documentId: 'd', line: 2, lines: ['x'] });
    await call('history', { operation: 'undo', documentId: 'd' });
    expect(text('d')).toBe('a\nb\nc\n');
  });

  test('one tool call is one undo step, even with many non-adjacent changes', async () => {
    tiptapClient.createDocument('d', 'cat one\nx\ncat two\ny\ncat three');
    await call('edit', {
      operation: 'replace_all',
      documentId: 'd',
      searchText: 'cat',
      replaceText: 'dog'
    });
    await call('history', { operation: 'undo', documentId: 'd' });
    expect(text('d')).toBe('cat one\nx\ncat two\ny\ncat three');
  });

  test('two quick tool calls are two undo steps', async () => {
    tiptapClient.createDocument('d', 'a\nb');
    await call('edit', {
      operation: 'insert_text',
      documentId: 'd',
      position: { line: 1, column: 2 },
      text: '1'
    });
    await call('edit', {
      operation: 'insert_text',
      documentId: 'd',
      position: { line: 1, column: 3 },
      text: '2'
    });
    await call('history', { operation: 'undo', documentId: 'd' });
    expect(text('d')).toBe('a1\nb');
  });

  test('a column inside a surrogate pair is rejected instead of splitting the emoji', async () => {
    tiptapClient.createDocument('d', 'x😀y');
    await expect(
      call('edit', {
        operation: 'insert_text',
        documentId: 'd',
        position: { line: 1, column: 3 },
        text: '|'
      })
    ).rejects.toThrow(/surrogate/);
    expect(text('d')).toBe('x😀y');
  });

  test('mapped sequence lands on the right line when the doc has a bold mark', async () => {
    tiptapClient.createDocument('d', 'a\nb\nc\nd\ne\nf\ng\nhello');
    await call('format', {
      operation: 'apply_style',
      documentId: 'd',
      range: { from: { line: 8, column: 1 }, to: { line: 8, column: 3 } },
      format: 'bold'
    });
    await call('execute_sequence', {
      documentId: 'd',
      mode: 'mapped',
      operations: [
        { tool: 'edit', operation: 'delete_lines', params: { startLine: 1, endLine: 1 } },
        { tool: 'edit', operation: 'insert_lines', params: { line: 5, lines: ['M'] } }
      ]
    });
    expect(text('d')).toBe('b\nc\nd\nM\ne\nf\ng\nhello');
    expect(tiptapClient.getContent('d', 'html')).toContain('<strong>he</strong>');
  });

  test('headings inside HTML comments and front matter are not headings', () => {
    const lines = '---\n# yaml comment\n---\n# Real\n<!--\n# hidden\n-->\n## Two'.split('\n');
    expect(parseHeadings(lines).map((h) => h.text)).toEqual(['Real', 'Two']);
  });

  test('validate autofix leaves HTML comments and front matter untouched', () => {
    const src = '---\nk: v  \n---\n\n# A\n\n<!--\n# hidden\ntrail  \n-->\n';
    expect(autofixMarkdown(src).text).toBe(src);
  });
});
