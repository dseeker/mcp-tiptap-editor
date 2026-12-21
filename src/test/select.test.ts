import { describe, test, expect, afterEach } from 'bun:test';
import { UserError } from 'fastmcp';
import { navigateTool } from '../tools/navigate';
import { tiptapClient } from '../tiptap/client';

const DOC = [
  '# Title', //1
  'intro TODO here', //2
  '', //3
  '## Code', //4
  '```ts', //5
  '# not heading', //6
  '- not list', //7
  'const a = 1;', //8
  '```', //9
  '- one', //10
  '- two', //11
  '', //12
  '> quote', //13
  '', //14
  '~~~py', //15
  'x = 1', //16
  '~~~', //17
  '## Last',
  '1. a',
  '2. b'
].join('\n');

const select = async (selector: string, extra: Record<string, unknown> = {}): Promise<string> => {
  tiptapClient.cleanup();
  tiptapClient.createDocument('s', DOC);
  const r = await navigateTool.handler({
    documentId: 's',
    operation: 'select',
    selector,
    ...extra
  });
  return r.content[0].text;
};

describe('navigate.select', () => {
  afterEach(() => tiptapClient.cleanup());

  test('heading forms and filters', async () => {
    expect(await select('heading')).toContain('L1 heading[1] (1 line) | # Title');
    expect(await select('heading:nth(2)')).toContain('L4 heading[2]');
    expect(await select('heading[level=2]')).not.toContain('Title');
    expect(await select("heading[level=2][text~='last']")).toBe(
      'L18 heading[2] (1 line) | ## Last'
    );
  });

  test('fenced content is not misparsed', async () => {
    const out = await select('heading');
    expect(out).not.toContain('not heading');
    expect(await select('list:first')).toContain('L10-11 list (2 lines)');
  });

  test('codeblock selectors', async () => {
    expect(await select('codeblock[lang=ts]:nth(1)')).toContain('L5-9 codeblock[ts] (5 lines)');
    expect(await select('codeblock:last')).toContain('L15-17 codeblock[py]');
    expect(await select('codeblock')).toContain('L5-9');
  });

  test('list, blockquote, paragraph, line', async () => {
    expect(await select('list:last')).toContain('L19-20 list');
    expect(await select('list:nth(1)')).toContain('L10-11');
    expect(await select('blockquote:nth(1)')).toContain('L13 blockquote');
    expect(await select("paragraph:containing('TODO')")).toContain('L2 paragraph');
    expect(await select("line:containing('x = 1')")).toContain('L16 line');
  });

  test('nested list with indented continuation is one list block', async () => {
    tiptapClient.createDocument('n', '- a\n  - nested\n\n    more\n- b\n\npara');
    const r = await navigateTool.handler({
      documentId: 'n',
      operation: 'select',
      selector: 'list'
    });
    expect(r.content[0].text).toContain('L1-5 list (5 lines)');
  });

  test('no match', async () => {
    expect(await select('codeblock:nth(9)')).toBe('No match for codeblock:nth(9)');
  });

  test('bad grammar', async () => {
    await expect(select('table')).rejects.toBeInstanceOf(UserError);
    await expect(select('heading:bogus')).rejects.toThrow('Selector:');
  });

  test('maxResults', async () => {
    const out = await select('line', { maxResults: 2 });
    expect(out.split('\n').length).toBe(3);
    expect(out).toContain('[+');
  });

  describe('review fixes', () => {
    const sel = async (doc: string, selector: string, extra = {}) => {
      tiptapClient.cleanup();
      tiptapClient.createDocument('r', doc);
      const r = await navigateTool.handler({
        documentId: 'r',
        operation: 'select',
        selector,
        ...extra
      });
      return r.content[0].text;
    };

    test('fence needs matching closer length; inline fence text is no fence', async () => {
      const doc = '````md\n```\ninner\n```\n````\n\n```x``` text\n\nafter';
      expect(await sel(doc, 'codeblock')).toContain('L1-5 codeblock[md]');
      expect(await sel(doc, 'codeblock')).not.toContain('L7');
    });

    test('loose list is one block; thematic breaks are not lists', async () => {
      expect(await sel('- a\n\n- b\n\n- c\n\npara', 'list')).toBe('L1-5 list (5 lines) | - a');
      expect(await sel('- - -\n***\n___', 'list')).toContain('No match');
    });

    test('filter values may contain ] and escaped quotes', async () => {
      expect(await sel("# a]b\n# it's", "heading[text='a]b']")).toContain('L1');
      expect(await sel("# a]b\n# it's", "heading[text='it\\'s']")).toContain('L2');
    });

    test('maxResults must be a positive integer', () => {
      expect(
        navigateTool.inputSchema.safeParse({
          documentId: 'x',
          operation: 'select',
          maxResults: 1.5
        }).success
      ).toBe(false);
    });
  });
});
