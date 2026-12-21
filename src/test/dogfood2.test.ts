import { afterEach, describe, expect, test } from 'bun:test';
import { toolRegistry, wrapHandler } from '../tools/index';
import { tiptapClient } from '../tiptap/client';
import { autofixMarkdown } from '../tools/structure';

// Second dogfooding round: styles must change the text, bulk edits must stay fast.
const call = (name: string, args: Record<string, unknown>) =>
  wrapHandler(toolRegistry[name].handler)({ documentId: 'd', ...args }) as Promise<{
    content: Array<{ text: string }>;
  }>;
const text = () => tiptapClient.getContent('d', 'text') as string;
const range = (line: number, from: number, to: number, toLine = line) => ({
  from: { line, column: from },
  to: { line: toLine, column: to }
});
const style = (r: ReturnType<typeof range>, format: string) =>
  call('format', { operation: 'apply_style', range: r, format });
const timed = async (fn: () => Promise<unknown>) => {
  const start = performance.now();
  await fn();
  return performance.now() - start;
};

describe('dogfood round 2', () => {
  afterEach(() => tiptapClient.cleanup());

  describe('apply_style writes markdown markers', () => {
    test.each([
      ['bold', 'a **word** b'],
      ['italic', 'a *word* b'],
      ['strike', 'a ~~word~~ b'],
      ['code', 'a `word` b']
    ])('%s wraps the range', async (format, expected) => {
      tiptapClient.createDocument('d', 'a word b');
      await style(range(1, 3, 7), format);
      expect(text()).toBe(expected);
    });

    test('toggles off when the range is already wrapped (inside or including markers)', async () => {
      tiptapClient.createDocument('d', 'a **word** b\nc **word** d');
      await style(range(1, 5, 9), 'bold');
      await style(range(2, 3, 11), 'bold');
      expect(text()).toBe('a word b\nc word d');
    });

    test('italic on bold text wraps instead of unwrapping the bold', async () => {
      tiptapClient.createDocument('d', '**word**');
      await style(range(1, 3, 7), 'italic');
      expect(text()).toBe('***word***');
    });

    test('heading formats set the line prefix', async () => {
      tiptapClient.createDocument('d', '# Title');
      await style(range(1, 1, 8), 'h2');
      expect(text()).toBe('## Title');
    });

    test('rejects multi-line and empty ranges', async () => {
      tiptapClient.createDocument('d', 'one\ntwo');
      await expect(style(range(1, 1, 3, 2), 'bold')).rejects.toThrow(/across lines/);
      await expect(style(range(1, 2, 2), 'bold')).rejects.toThrow(/empty range/);
      expect(text()).toBe('one\ntwo');
    });
  });

  test('format_matches wraps every match in one undo step', async () => {
    tiptapClient.createDocument('d', 'cat dog cat\ncat');
    const r = await call('search', {
      operation: 'format_matches',
      searchText: 'cat',
      format: 'italic'
    });
    expect(r.content[0].text).toContain('Applied italic formatting to 3 occurrences of "cat"');
    expect(text()).toBe('*cat* dog *cat*\n*cat*');
    await call('history', { operation: 'undo' });
    expect(text()).toBe('cat dog cat\ncat');
  });

  test('replace_all and delete_matches handle multi-line search text', async () => {
    tiptapClient.createDocument('d', 'a\nb a\nb');
    await call('edit', { operation: 'replace_all', searchText: 'a\nb', replaceText: 'X' });
    expect(text()).toBe('X X');
    await call('search', { operation: 'delete_matches', searchText: 'X' });
    expect(text()).toBe(' ');
  });

  describe('bulk operations are fast', () => {
    const manyLines = Array.from({ length: 10000 }, (_, i) => `line ${i} cat (x)`).join('\n');

    test('replace_all with 10k matches < 3s', async () => {
      tiptapClient.createDocument('d', manyLines);
      const ms = await timed(() =>
        call('edit', { operation: 'replace_all', searchText: 'cat', replaceText: 'dog' })
      );
      expect(text().split('dog').length - 1).toBe(10000);
      expect(ms).toBeLessThan(3000);
    });

    test('delete_matches with 3k matches < 2s', async () => {
      tiptapClient.createDocument('d', manyLines.split('\n').slice(0, 3000).join('\n'));
      const ms = await timed(() =>
        call('search', { operation: 'delete_matches', searchText: 'cat' })
      );
      expect(text()).not.toContain('cat');
      expect(ms).toBeLessThan(2000);
    });

    test('format_matches with 3k matches on one line < 2s', async () => {
      tiptapClient.createDocument('d', 'cat '.repeat(3000));
      const ms = await timed(() =>
        call('search', { operation: 'format_matches', searchText: 'cat', format: 'bold' })
      );
      expect(text().startsWith('**cat** **cat**')).toBe(true);
      expect(ms).toBeLessThan(2000);
    });

    test('validate on 30k lines and autofix on 10k lines < 1s', async () => {
      tiptapClient.createDocument('d', manyLines.replace(/\n/g, '\n\n\n'));
      expect(await timed(() => call('structure', { operation: 'validate' }))).toBeLessThan(1000);
      tiptapClient.createDocument('t', manyLines.replace(/^line/gm, '* line') + '  ');
      const ms = await timed(() =>
        call('structure', { operation: 'validate', documentId: 't', autofix: true })
      );
      expect(ms).toBeLessThan(1000);
    });

    test.each([
      ['navigate', { operation: 'outline' }],
      ['structure', { operation: 'get_toc' }],
      ['search', { operation: 'find_text', searchText: 'cat' }],
      ['navigate', { operation: 'select_word', position: { line: 9000, column: 2 } }],
      ['navigate', { operation: 'select_paragraph', line: 9000 }]
    ])('%s %o on 10k lines < 500ms', async (tool, args) => {
      tiptapClient.createDocument('d', manyLines);
      expect(await timed(() => call(tool, args))).toBeLessThan(500);
    });
  });

  test.each(['a\n\n\n\nb', '\n\n\nx\n#  H\ny', 'a  \n\n\n\n', '* a\n\n\n\n# T\nb'])(
    'autofix result matches autofixMarkdown for %j',
    async (input) => {
      tiptapClient.createDocument('d', input);
      await call('structure', { operation: 'validate', autofix: true });
      expect(text()).toBe(autofixMarkdown(input).text);
    }
  );

  test('select_word returns the word on the requested line', async () => {
    tiptapClient.createDocument('d', 'first line\nsecond word here');
    const r = await call('navigate', {
      operation: 'select_word',
      position: { line: 2, column: 9 }
    });
    expect(r.content[0].text).toContain('2:8');
  });

  test('validate ignores lone #tag lines but flags #Title Words', async () => {
    tiptapClient.createDocument('d', '#todo\n#work-item\n#Title Words');
    const r = await call('structure', { operation: 'validate' });
    expect(r.content[0].text).toContain('Found 1 validation error');
    expect(r.content[0].text).toContain('Line 3: Heading should have space after #');
  });
});
