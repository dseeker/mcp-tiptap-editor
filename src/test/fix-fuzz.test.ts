/**
 * Regression tests for findings of the seeded fuzzer
 */

import { describe, test, expect, afterEach } from 'bun:test';
import { toolRegistry, wrapHandler } from '../tools';
import { tiptapClient } from '../tiptap/client';

const ID = 'fix-fuzz';

const call = async (tool: string, args: Record<string, unknown>): Promise<string> => {
  const { handler, confirmation } = toolRegistry[tool];
  const out = (await wrapHandler(handler, confirmation)({ documentId: ID, ...args })) as {
    content: { text: string }[];
  };
  return out.content[0].text;
};
const open = (content: string, format: 'text' | 'html' = 'text') => {
  tiptapClient.cleanup();
  tiptapClient.createDocument(ID, content, format);
};
const text = () => tiptapClient.getContent(ID, 'text');
const html = () => tiptapClient.getContent(ID, 'html');

afterEach(() => tiptapClient.cleanup());

describe('revision footer of a sequence', () => {
  test('covers lines shifted by later steps', async () => {
    open('Beta\n   ');
    const out = await call('execute_sequence', {
      operations: [
        { tool: 'edit', operation: 'delete_lines', params: { startLine: 2, endLine: 2 } },
        { tool: 'edit', operation: 'insert_lines', params: { line: 1, lines: [''] } }
      ]
    });
    expect(out).toContain('lines 1-2 | Δlines +0');
  });
});

describe('html documents keep blocks that are not lines', () => {
  const src = '<p># A</p><hr><p># B</p><ul><li><p>x</p></li></ul>';
  const blocks = ['<hr>', '<ul><li><p>x</p></li></ul>'];

  test.each([
    ['section', { operation: 'rename', path: 'A', newTitle: 'C' }],
    ['section', { operation: 'delete', path: 'A' }],
    ['section', { operation: 'move', path: 'A', atEnd: true }],
    ['section', { operation: 'swap', path: 'A', with: 'B' }],
    ['section', { operation: 'replace_body', path: 'A', text: 'n' }],
    ['format', { operation: 'convert_levels', fromLevel: 1, toLevel: 2 }],
    ['format', { operation: 'ensure_newline' }]
  ])('%s %j', async (tool, args) => {
    open(src, 'html');
    const before = html();
    await call(tool, args);
    for (const block of blocks) expect(html()).toContain(block);
    await call('history', { operation: 'undo' });
    expect(html()).toBe(before);
  });

  test('a move_block that cannot finish changes nothing', async () => {
    open('<p></p><ul><li><p>x</p></li></ul><p></p><hr><p># A</p>', 'html');
    const before = html();
    await expect(
      call('navigate', {
        operation: 'move_block',
        headingText: 'A',
        targetLine: 1
      })
    ).rejects.toThrow('non-line block');
    expect(html()).toBe(before);
  });

  test('mismatched and unclosed headings parse like a browser', () => {
    open('<h3>A</h1><ul><li><p>x</p></li></ul><h2>B<p>c</p>', 'html');
    expect(text()).toBe('A\nB\nc');
    expect(html()).toContain('</h3><ul>');
  });
});

describe('CRLF documents', () => {
  test('case transforms and styles leave the line ending alone', async () => {
    open('ab cd\r\nef\r\n');
    await call('format', {
      operation: 'camelcase',
      range: { from: { line: 1, column: 1 }, to: { line: 2, column: 4 } }
    });
    expect(text()).toBe('abCd\r\nef\r\n');
    await call('format', {
      operation: 'apply_style',
      range: { from: { line: 2, column: 1 }, to: { line: 2, column: 4 } },
      format: 'code'
    });
    expect(text()).toBe('abCd\r\n`ef`\r\n');
  });

  test('ensure_newline ends the last line with CRLF', async () => {
    open('a\r\nb');
    await call('format', { operation: 'ensure_newline' });
    expect(text()).toBe('a\r\nb\r\n');
  });

  test('sorting or moving the unterminated last line keeps endings in place', async () => {
    open('b\r\na');
    await call('format', { operation: 'sort_lines', startLine: 1, endLine: 2 });
    expect(text()).toBe('a\r\nb');
    await call('edit', { operation: 'move_lines', startLine: 2, endLine: 2, targetLine: 1 });
    expect(text()).toBe('b\r\na');
  });

  test('swapping into the unterminated last line leaves no bare newline', async () => {
    open('# A\r\na\r\n# B\r\nb');
    await call('section', { operation: 'swap', path: 'A', with: 'B' });
    expect(text()).toMatch(/^# B\r\nb\r\n(\r\n)?# A\r\na$/);
  });

  test('the blank line a section move adds is CRLF too', async () => {
    open('A\r\n-\r\n### B\r\n');
    await call('section', { operation: 'move', path: 'B', before: 'A' });
    expect(text()).toBe('### B\r\n\r\nA\r\n-\r\n');
  });

  test('validate autofix completes a lone trailing carriage return', async () => {
    open('a\r');
    await call('structure', { operation: 'validate', autofix: true });
    expect(text()).toBe('a\r\n');
  });
});
