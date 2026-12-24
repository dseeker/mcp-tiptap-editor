/**
 * Setext headings (`Title` over `===` / `---`): detection, false positives, and every consumer
 */

import { describe, test, expect, afterEach } from 'bun:test';
import { parseHeadings, tiptapClient } from '../tiptap/client';
import { sectionTool } from '../tools/section';
import { literalFlags } from '../tiptap/literal';
import { structureTool, autofixMarkdown } from '../tools/structure';
import { navigateTool } from '../tools/navigate';
import { formatTool } from '../tools/format';
import { searchTool } from '../tools/search';
import { editTool } from '../tools/edit';
import { documentTool } from '../tools/document';

const ID = 'setext';
const DOC = [
  'Guide',
  '=====',
  '',
  'intro',
  '',
  'Setup',
  '-----',
  '',
  'setup text',
  '',
  '### Install',
  '',
  'npm i',
  '',
  'Usage',
  '-----',
  '',
  'use  it ',
  '',
  '# Notes',
  'note'
].join('\n');

type Tool = { handler: (args: never) => Promise<{ content: Array<{ text: string }> }> };
const call = async (tool: unknown, args: Record<string, unknown>): Promise<string> =>
  (await (tool as Tool).handler({ documentId: ID, ...args } as never)).content[0].text;
const text = () => tiptapClient.getContent(ID, 'text');
const create = (content = DOC) => tiptapClient.createDocument(ID, content);
const found = (content: string) =>
  parseHeadings(content.split('\n')).map((h) => [h.index, h.endIndex, h.level, h.text]);

afterEach(() => tiptapClient.cleanup());

describe('setext detection', () => {
  test('mixed document', () => {
    expect(found(DOC)).toEqual([
      [0, 1, 1, 'Guide'],
      [5, 6, 2, 'Setup'],
      [10, 10, 3, 'Install'],
      [14, 15, 2, 'Usage'],
      [19, 19, 1, 'Notes']
    ]);
  });

  test.each([
    ['single dash', 'Title\n-', [[0, 1, 2, 'Title']]],
    ['single equals', 'Title\n=', [[0, 1, 1, 'Title']]],
    ['indented, trailing spaces', '  Title \n   ===  ', [[0, 1, 1, 'Title']]],
    ['text containing a pipe', 'Title | Site\n===', [[0, 1, 1, 'Title | Site']]],
    ['two-line paragraph', 'one\ntwo\n---', [[0, 2, 2, 'one two']]],
    [
      'right after an ATX heading',
      '# A\nB\n---',
      [
        [0, 0, 1, 'A'],
        [1, 2, 2, 'B']
      ]
    ],
    ['right after a thematic break', '***\nB\n---', [[1, 2, 2, 'B']]],
    ['unindented text after a list', '- x\n\nB\n---', [[2, 3, 2, 'B']]],
    ['after front matter', '---\na: 1\n---\nB\n===', [[3, 4, 1, 'B']]],
    ['year that looks like a list number', 'In\n2024. Text\n===', [[0, 2, 1, 'In 2024. Text']]],
    ['inline html', '<b>B</b> x\n===', [[0, 1, 1, '<b>B</b> x']]]
  ])('detects: %s', (_name, content, expected) => {
    expect(found(content)).toEqual(expected as ReturnType<typeof found>);
  });

  test.each([
    ['bullet item then ---', '- x\n---'],
    ['numbered item then ---', '1. x\n---'],
    ['lazy list continuation', '- x\nmore\n---'],
    ['indented text in a list', '- x\n\n  more\n  ---'],
    ['blockquote', '> x\n---'],
    ['lazy blockquote', '> x\nmore\n==='],
    ['table delimiter', '| a | b |\n|---|---|\n| 1 | 2 |\n---'],
    ['table without outer pipes', 'a | b\n--- | ---\n1 | 2\n---'],
    ['one-column table', '| a |\n---'],
    ['thematic break after blank', 'text\n\n---\n\nmore'],
    ['thematic break at start', '\n---\ntext'],
    ['front matter', '---\ntitle: x\n---'],
    ['code fence', '```\nTitle\n===\n```'],
    ['fence closer then ---', '```\nx\n```\n---'],
    ['html comment', '<!--\nTitle\n===\n-->'],
    ['one-line comment', '<!-- toc -->\n---'],
    ['html block', '<div>\nTitle\n===\n</div>'],
    ['another underline', '===\n==='],
    ['indented code', '    x\n---'],
    ['link definition', '[a]: http://x.y\n---'],
    ['mixed characters', 'Title\n=-='],
    ['spaced rule', 'Title\n- - -']
  ])('ignores: %s', (_name, content) => {
    expect(found(content)).toEqual([]);
  });

  test.each(['\u2028', '\u2029', '\r'])('a list item containing %j stays a list item', (char) => {
    expect(found(`- a${char}b\n---`)).toEqual([]);
    expect(literalFlags([`- x${char}`, '', '    code'])).toEqual([false, false, false]);
  });
});

describe('setext consumers', () => {
  test('outline, toc, hierarchy', async () => {
    create();
    const outline = await call(navigateTool, { operation: 'outline' });
    expect(outline).toContain('L1 # Guide');
    expect(outline).toContain('L6 ## Setup (6w)');
    expect(await call(structureTool, { operation: 'get_toc' })).toContain('2. Line 15: Usage');
    expect(await call(structureTool, { operation: 'get_hierarchy' })).toContain(
      '  Setup (line 6, h2)\n    Install (line 11, h3)'
    );
    await call(structureTool, { operation: 'update_toc', insertLine: 1 });
    expect(text()).toContain('  - [Setup](#setup)');
  });

  test('outline hash covers the body, not the underline', async () => {
    const hash = async () =>
      /sec-hash (\w+)/.exec(await call(navigateTool, { operation: 'outline' }))?.[1];
    create('A\n---\nbody');
    const before = await hash();
    tiptapClient.setContent(ID, 'A\n------\nbody');
    expect(await hash()).toBe(before);
  });

  test('find_heading, read by heading, get_block, boundaries', async () => {
    create();
    expect(await call(searchTool, { operation: 'find_heading', text: 'Usage' })).toContain('15');
    const section = 'Usage\n-----\n\nuse  it \n';
    expect(await call(navigateTool, { operation: 'get_block', headingText: 'Usage' })).toBe(
      section
    );
    const read = await call(documentTool, { operation: 'read', heading: 'Usage' });
    expect(read).toContain('L15: Usage\nL16: -----');
    for (const startLine of [6, 7]) {
      expect(await call(navigateTool, { operation: 'get_boundaries', startLine })).toContain(
        'lines 6-14'
      );
    }
  });

  test('get_next, get_previous, get_parent, get_siblings treat the pair as one heading', async () => {
    create();
    const nav = (operation: string, fromLine: number) =>
      call(navigateTool, { operation, fromLine });
    expect(await nav('get_next', 6)).toContain('"Install"');
    expect(await nav('get_previous', 7)).toContain('"Guide"');
    expect(await nav('get_previous', 8)).toContain('"Setup"');
    expect(await nav('get_parent', 7)).toContain('"Guide"');
    expect(await nav('get_siblings', 7)).toContain('Line 15: Usage');
  });

  test('navigate.select', async () => {
    create();
    const select = (selector: string) => call(navigateTool, { operation: 'select', selector });
    expect(await select("heading[text='Setup']")).toBe('L6-7 heading[2] (2 lines) | Setup');
    expect((await select('heading[level=2]')).split('\n')).toHaveLength(2);
    expect(await select('paragraph:first')).toContain('L4 paragraph');
    tiptapClient.setContent(ID, '***\nB\n---');
    expect(await select('heading')).toContain('L2-3 heading[2]');
  });

  test('section get, move, delete keep the pair together', async () => {
    create();
    expect(await call(sectionTool, { operation: 'get', path: 'Guide > Usage' })).toBe(
      'Usage\n-----\n\nuse  it \n'
    );
    await call(sectionTool, { operation: 'move', path: 'Usage', before: 'Setup' });
    expect(text()).toContain('intro\n\nUsage\n-----\n\nuse  it \n\nSetup\n-----\n\nsetup text');
    await call(sectionTool, { operation: 'delete', path: 'Setup' });
    expect(text()).toBe('Guide\n=====\n\nintro\n\nUsage\n-----\n\nuse  it \n\n# Notes\nnote');
  });

  test('section replace_body, bodyOnly, rename, duplicate', async () => {
    create();
    const section = (operation: string, args: Record<string, unknown>) =>
      call(sectionTool, { operation, ...args });
    expect(await section('get', { path: 'Usage', bodyOnly: true })).toBe('\nuse  it \n');
    await section('replace_body', { path: 'Setup', text: 'new' });
    expect(text()).toContain('Setup\n-----\n\nnew\n\nUsage\n-----\n');
    await section('rename', { path: 'Usage', newTitle: 'How to' });
    expect(text()).toContain('\nHow to\n-----\n\nuse  it \n');
    await section('rename', { path: 'How to', newTitle: '- odd' });
    expect(text()).toContain('\n## - odd\n\nuse  it \n');
    await section('duplicate', { path: 'Setup', newTitle: 'Copy' });
    expect(text()).toContain('Setup\n-----\n\nnew\n\nCopy\n-----\n\nnew\n');
  });

  test('edit within excludes the underline', async () => {
    create('A\n-----\nx - y');
    await call(editTool, { operation: 'replace_unique', find: '-', with: '+', within: 'A' });
    expect(text()).toBe('A\n-----\nx + y');
  });

  test('convert_levels', async () => {
    create();
    const convert = (fromLevel: number, toLevel: number) =>
      call(formatTool, { operation: 'convert_levels', fromLevel, toLevel });
    await convert(1, 2);
    expect(text()).toStartWith('Guide\n-----\n');
    expect(text()).toEndWith('## Notes\nnote');
    tiptapClient.setContent(ID, DOC);
    await convert(2, 4);
    expect(text()).toBe(
      DOC.replace('Setup\n-----', '#### Setup').replace('Usage\n-----', '#### Usage')
    );
  });

  test('apply_heading and h1-h6 styles leave no stray underline', async () => {
    create('A\n===\nbody');
    await call(formatTool, { operation: 'apply_heading', line: 1, format: 'h3' });
    expect(text()).toBe('### A\nbody');
    tiptapClient.setContent(ID, 'A\n===\nbody');
    tiptapClient.applyFormattingToMatches(ID, 'A', 'h2', true);
    expect(text()).toBe('A\n---\nbody');
  });

  test('validate autofix spaces around the pair, never inside it', () => {
    const { text: fixed, summary } = autofixMarkdown('# A\nB\n---\nbody\n');
    expect(fixed).toBe('# A\n\nB\n---\n\nbody\n');
    expect(summary).toContain('heading-spacing 2');
    expect(autofixMarkdown('A\n===\n\n### C\n').summary).toContain('1 heading jump at L4');
  });

  test('untouched text is byte-exact', async () => {
    create();
    expect(text()).toBe(DOC);
    await call(sectionTool, { operation: 'swap', path: 'Setup', with: 'Usage' });
    await call(sectionTool, { operation: 'swap', path: 'Setup', with: 'Usage' });
    expect(text()).toBe(DOC);
  });
});
