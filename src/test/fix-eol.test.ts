/**
 * Regression tests: literal-block detection and CRLF line endings
 */

import { describe, test, expect, afterEach } from 'bun:test';
import { dataTool } from '../tools/data';
import { sectionTool } from '../tools/section';
import { structureTool } from '../tools/structure';
import { formatTool } from '../tools/format';
import { tiptapClient } from '../tiptap/client';

const ID = 'fix-eol';
type Tool = { handler: (args: never) => Promise<unknown> };
const call = async (tool: Tool, args: Record<string, unknown>): Promise<string> => {
  const out = (await tool.handler({ documentId: ID, ...args } as never)) as {
    content: { text: string }[];
  };
  return out.content[0].text;
};
const open = (content: string) => {
  tiptapClient.cleanup();
  tiptapClient.createDocument(ID, content);
};
const text = () => tiptapClient.getContent(ID, 'text');
const run = async (source: string, tool: Tool, args: Record<string, unknown>) => {
  open(source);
  await call(tool, args);
  return text();
};
const crlf = (s: string) => s.replace(/\n/g, '\r\n');
const toc = () => tiptapClient.getTableOfContents(ID).map((h) => h.text);

afterEach(() => tiptapClient.cleanup());

describe('literal block detection', () => {
  test("1: prose starting with '$$' is not a math block", async () => {
    const doc = '## A\n\n$$ means expensive.\n\n## B\n\nkeep me\n';
    open(doc);
    expect(toc()).toEqual(['A', 'B']);
    expect(await run(doc, sectionTool, { operation: 'delete', path: 'A' })).toBe(
      '## B\n\nkeep me\n'
    );
  });

  test('1: math blocks still hide their content; unterminated blocks are reported', async () => {
    open('$$\n# x\n\n# y\n$$\n\n$$ a\n# z $$\n# H\n');
    expect(toc()).toEqual(['H']);
    open('a\n\n$$\n# x\n');
    expect(await call(structureTool, { operation: 'validate' })).toContain('Unclosed math block');
    open('a\n<!-- c\n# x\n');
    expect(await call(structureTool, { operation: 'validate' })).toContain('Unclosed comment');
  });

  test('5: a heading after a list ends the list', async () => {
    const doc = '- a\n## H\n\n    x = 1   \n';
    expect(await run(doc, formatTool, { operation: 'trim_trailing' })).toBe(doc);
    const rule = '- a\n***\n\n    x = 1   \n';
    expect(await run(rule, formatTool, { operation: 'trim_trailing' })).toBe(rule);
  });

  test("6: an unclosed or blank-followed '---' is not front matter", () => {
    open('---\n\n# Title\n\n## Sub\ntext\n');
    expect(toc()).toEqual(['Title', 'Sub']);
    open('---\n# Title\n');
    expect(toc()).toEqual(['Title']);
    open('---\n\n# Title\n\n---\n');
    expect(toc()).toEqual(['Title']);
  });
});

describe('CRLF documents', () => {
  const convert = (listType: string) => ({
    operation: 'to_list',
    startLine: 1,
    endLine: 2,
    listType
  });

  test('2: list conversion replaces markers', async () => {
    const out = await run('- b\r\n- a\r\n\r\ntail\r\n', formatTool, convert('numbered'));
    expect(out).toBe('1. b\r\n2. a\r\n\r\ntail\r\n');
    const nested = '- a\r\n  - b\r\n';
    expect(await run(nested, formatTool, convert('bullet'))).toBe(nested);
    const toggled = await run(nested, formatTool, {
      operation: 'toggle_list_type',
      startLine: 1,
      endLine: 2
    });
    expect(toggled).toBe('1. a\r\n   1. b\r\n');
  });

  test('3: data list operations find lists', async () => {
    const list = '- b\r\n- a\r\n\r\ntail\r\n';
    expect(await run(list, dataTool, { operation: 'list_sort' })).toBe(
      '- a\r\n- b\r\n\r\ntail\r\n'
    );
    expect(await run('- b\r\n- a', dataTool, { operation: 'list_sort' })).toBe('- a\r\n- b');
    expect(await run('x\r\n- a', dataTool, { operation: 'list_add_item', text: 'n' })).toBe(
      'x\r\n- a\r\n- n'
    );
    const task = { operation: 'list_toggle_task', text: 'x' };
    expect(await run('- [ ] x\r\n- [ ] y\r\n', dataTool, task)).toBe('- [x] x\r\n- [ ] y\r\n');
  });

  test('4: reference definitions are extracted', () => {
    open('[a]: http://x\r\n');
    expect(tiptapClient.extractLinks(ID)).toEqual([
      { line: 1, text: 'a', url: 'http://x', type: 'reference' }
    ]);
  });

  const table = '| n | v |\n|---|---|\n| b | 2 |\n| a | 1 |';
  const padded = '| n    | v |\n|------|---|\n| b    | 2 |\n| a    | 1 |';

  test('7: table edits keep the line ending, like LF', async () => {
    const ops = [
      { operation: 'set_cell', row: 2, col: 1, value: 'longer value' },
      { operation: 'add_row', values: ['c', '3'] },
      { operation: 'sort_by', col: 1 },
      { operation: 'delete_row', row: 2 }
    ];
    for (const source of [table, padded, `${table}\n`, `${padded}\n\ntail\n`]) {
      for (const op of ops) {
        const lf = await run(source, dataTool, op);
        expect(await run(crlf(source), dataTool, op)).toBe(crlf(lf));
      }
    }
  });

  test('7: format, section, structure edits keep the line ending, like LF', async () => {
    const cases: Array<[string, Tool, Record<string, unknown>]> = [
      ['a  \n\n\n\nb\n\n\n', formatTool, { operation: 'normalize_whitespace' }],
      ['a\n  \n  ', formatTool, { operation: 'normalize_whitespace' }],
      ['a  \n\nb \n', formatTool, { operation: 'trim_trailing' }],
      ['# A\n\nold\n\n# B\n', sectionTool, { operation: 'replace_body', path: 'A', text: 'n\nm' }],
      ['# Z\n# A', sectionTool, { operation: 'replace_body', path: 'A', text: 'n\nm' }],
      ['# A\nx\nB\n-\n', sectionTool, { operation: 'replace_body', path: 'A', text: 'n' }],
      ['# A\n\n# B\n', structureTool, { operation: 'update_toc', insertLine: 1 }],
      ['# A\nx', structureTool, { operation: 'update_toc', insertLine: 3 }],
      ['T\n=\n\nx\n', formatTool, { operation: 'convert_levels', fromLevel: 1, toLevel: 3 }],
      ['T\n=\n\nx\n', formatTool, { operation: 'apply_heading', line: 1, format: 'h3' }],
      ['x  \n# A  \n\n\n\ny', structureTool, { operation: 'validate', autofix: true }],
      ['a\n\n\n', structureTool, { operation: 'validate', autofix: true }]
    ];
    for (const [source, tool, args] of cases) {
      const lf = await run(source, tool, args);
      expect([args.operation, await run(crlf(source), tool, args)]).toEqual([
        args.operation,
        crlf(lf)
      ]);
    }
  });
});
