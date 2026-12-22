import { afterEach, describe, expect, test } from 'bun:test';
import { toolRegistry, wrapHandler } from '../tools/index';
import { tiptapClient } from '../tiptap/client';

const call = async (name: string, args: Record<string, unknown>) => {
  const run = wrapHandler(toolRegistry[name].handler);
  const result = (await run({ documentId: 'd', ...args })) as { content: Array<{ text: string }> };
  return result.content[0].text;
};
const setup = (content: string) => tiptapClient.createDocument('d', content);
const text = () => tiptapClient.getContent('d', 'text') as string;
const formatMatches = (searchText: string, format: string) =>
  call('search', { operation: 'format_matches', searchText, format });
const lines = (operation: string, endLine: number, extra = {}) =>
  call('format', { operation, startLine: 1, endLine, ...extra });
const autofix = () => call('structure', { operation: 'validate', autofix: true });
const structure = (operation: string) => call('structure', { operation });

afterEach(() => tiptapClient.cleanup());

describe('format_matches', () => {
  test('57: skips matches that already carry the style and counts real changes', async () => {
    setup('**foo** and foo\n**a foo b**');
    const reply = await formatMatches('foo', 'bold');
    expect(text()).toBe('**foo** and **foo**\n**a foo b**');
    expect(reply).toContain('to 1 occurrence of');
    expect(reply).toContain('2 already styled');
  });

  test('58: never writes into code', async () => {
    const src = '```sh\nrun foo\n```\n\n    foo\n\n`a foo` b';
    setup(src);
    const reply = await formatMatches('foo', 'h2');
    expect(text()).toBe('```sh\nrun foo\n```\n\n    foo\n\n## `a foo` b');
    expect(reply).toContain('2 in code');
    tiptapClient.cleanup();
    setup(src);
    await formatMatches('foo', 'bold');
    expect(text()).toBe(src);
  });
});

describe('literal blocks', () => {
  test.each([
    ['fence in a numbered list', '1. a\n\n    ```\n    * b  \n\n\n    - c\n    ```\n'],
    ['indented code', 'text\n\n    - a  \n\n\n    * b  \n'],
    ['math', '- a\n\n$$\nx  \n\n\n+ b\n$$\n'],
    ['code right after a fence', '```\n```\n    * a  \n'],
    ['pre', '<pre>\na  \n\n\n# b\n</pre>\n'],
    ['quoted fence', '> ```\n> a  \n> ```\n']
  ])('68: autofix leaves %s untouched', async (_name, src) => {
    setup(src);
    await autofix();
    expect(text()).toBe(src);
  });

  test('75: whitespace ops keep code content', async () => {
    const src = '```\na   \n\n\nb\n```\nx  \ny \n\n\n \nz';
    setup(src);
    await call('format', { operation: 'trim_trailing' });
    expect(text()).toBe('```\na   \n\n\nb\n```\nx\ny\n\n\n\nz');
    await call('format', { operation: 'normalize_whitespace' });
    expect(text()).toBe('```\na   \n\n\nb\n```\nx\ny\n\nz');
  });
});

describe('list conversion', () => {
  test('74: to_list keeps nesting and numbers per level', async () => {
    setup('- a\n  - b\n    more\n- c\n\nd  ');
    await lines('to_list', 6, { listType: 'numbered' });
    expect(text()).toBe('1. a\n   1. b\n      more\n2. c\n\n3. d  ');
  });

  test('74: to_list leaves fenced code alone', async () => {
    setup('a\n```\nx\n```\nb');
    await lines('to_list', 5, { listType: 'numbered' });
    expect(text()).toBe('1. a\n```\nx\n```\n2. b');
  });

  test('74: toggle_list_type numbers nested items separately and round-trips', async () => {
    const src = '- a\n  - b\n  - c\n- d';
    setup(src);
    await lines('toggle_list_type', 4);
    expect(text()).toBe('1. a\n   1. b\n   2. c\n2. d');
    await lines('toggle_list_type', 4);
    expect(text()).toBe(src);
  });
});

describe('auto_format_code', () => {
  test.each([
    '````md\n```\nconst a\n```\n````',
    '~~~md\n```\nconst a\n```\n~~~',
    '```\n```\nconst a'
  ])('76: does not label inner or closing lines of %j', async (src) => {
    setup(src);
    await structure('auto_format_code');
    expect(text()).toBe(src);
  });

  test('76: still labels a real opener', async () => {
    setup('```\nconst a\n```');
    await structure('auto_format_code');
    expect(text()).toBe('```javascript\nconst a\n```');
  });
});

describe('validate and extract', () => {
  test('77/102: valid markdown has no errors', async () => {
    setup(
      [
        '- a) first item',
        '1) one',
        'a [multi',
        'line](http://x.io) link',
        '~~~',
        'foo(',
        '~~~',
        '',
        '    indented [',
        '',
        'smile :) and `arr[0` `[a](`',
        '````',
        '```',
        '````'
      ].join('\n')
    );
    expect(await structure('validate')).toBe('Document is valid markdown');
  });

  test('77: still reports malformed links and unclosed fences', async () => {
    setup('[a](http://x\n\n```\ny');
    const reply = await structure('validate');
    expect(reply).toContain('Line 1: Malformed link syntax');
    expect(reply).toContain('Unclosed code block');
  });

  test('77: extract_code finds tilde, indented and long fences', async () => {
    setup('~~~py\na\n~~~\n  ```js\n  b\n  ```\n````md\n```\n````');
    const reply = await structure('extract_code');
    expect(reply).toContain('Found 3 code blocks');
    expect(reply).toContain('(py): a');
    expect(reply).toContain('(js): b');
    expect(reply).toContain('(md): ```');
  });

  test('77: extract_links skips code and keeps parentheses', async () => {
    setup('```\n[no](a)\n```\n`[no](b)` [`yes`](http://x.io/A_(b)) ![i](c_(d).png)');
    expect(await structure('extract_links')).toBe(
      'Found 1 link:\n  Line 4 (inline): [`yes`](http://x.io/A_(b))'
    );
    expect(await structure('extract_images')).toContain('![i](c_(d).png)');
  });
});
