/**
 * Tests for every operation of the format tool
 */

import { describe, test, expect, afterEach } from 'bun:test';
import { UserError } from 'fastmcp';
import { formatTool } from '../tools/format';
import { tiptapClient } from '../tiptap/client';

const ID = 'format-doc';

const range = (l1: number, c1: number, l2: number, c2: number) => ({
  from: { line: l1, column: c1 },
  to: { line: l2, column: c2 }
});

const run = (args: Record<string, unknown>) =>
  formatTool.handler({ documentId: ID, ...args }) as Promise<{ content: { text: string }[] }>;

const textOf = () => tiptapClient.getContent(ID, 'text').replace(/\n+$/, '');
const setup = (content: string) => tiptapClient.createDocument(ID, content);

describe('format tool', () => {
  afterEach(() => tiptapClient.cleanup());

  describe('apply_style', () => {
    test('html contains <strong>Hello</strong> after bold', async () => {
      setup('Hello world');
      await run({ operation: 'apply_style', range: range(1, 1, 1, 6), format: 'bold' });
      expect(tiptapClient.getContent(ID, 'html')).toContain('<strong>Hello</strong>');
    });

    test('apply_style bold reports success and keeps text', async () => {
      setup('Hello world');
      const r = await run({ operation: 'apply_style', range: range(1, 1, 1, 6), format: 'bold' });
      expect(r.content[0].text).toContain('Applied bold style');
      expect(textOf()).toBe('Hello world');
    });

    test('requires range and format', async () => {
      setup('abc');
      await expect(run({ operation: 'apply_style', format: 'bold' })).rejects.toThrow(
        /requires:.*\brange\b/
      );
      await expect(run({ operation: 'apply_style', range: range(1, 1, 1, 2) })).rejects.toThrow(
        /requires:.*\bformat\b/
      );
    });
  });

  describe('apply_heading', () => {
    test('adds heading markers', async () => {
      setup('Hello world\nx');
      await run({ operation: 'apply_heading', line: 1, format: 'h2' });
      expect(textOf()).toBe('## Hello world\nx');
    });

    test('replaces existing heading level', async () => {
      setup('# Hello\nx');
      await run({ operation: 'apply_heading', line: 1, format: 'h3' });
      expect(textOf()).toBe('### Hello\nx');
    });

    test('rejects invalid level', async () => {
      setup('x');
      await expect(run({ operation: 'apply_heading', line: 1, format: 'h7' })).rejects.toThrow(
        'format must be h1-h6'
      );
    });

    test('requires line', async () => {
      setup('x');
      await expect(run({ operation: 'apply_heading', format: 'h1' })).rejects.toThrow(
        /requires:.*\bline\b/
      );
    });

    test('line out of range rejects with UserError', async () => {
      setup('x');
      await expect(
        run({ operation: 'apply_heading', line: 5, format: 'h1' })
      ).rejects.toBeInstanceOf(UserError);
    });
  });

  describe('convert_levels', () => {
    test('converts matching headings only', async () => {
      setup('# A\n## B\n## C\n### D');
      await run({ operation: 'convert_levels', fromLevel: 2, toLevel: 3 });
      expect(textOf()).toBe('# A\n### B\n### C\n### D');
    });

    test('requires fromLevel and toLevel', async () => {
      setup('# A');
      await expect(run({ operation: 'convert_levels', toLevel: 2 })).rejects.toThrow(
        /requires:.*\bfromLevel\b/
      );
      await expect(run({ operation: 'convert_levels', fromLevel: 1 })).rejects.toThrow(
        /requires:.*\btoLevel\b/
      );
    });
  });

  describe('indent / dedent', () => {
    test('indent reports lines', async () => {
      setup('a\nb\nc');
      const r = await run({ operation: 'indent', startLine: 1, endLine: 2 });
      expect(r.content[0].text).toBe('Indented lines 1-2');
    });

    test('dedent removes leading indentation', async () => {
      setup('    a\n  b\nc');
      await run({ operation: 'dedent', startLine: 1, endLine: 3 });
      expect(textOf()).toBe('  a\nb\nc');
    });

    test('indent prefixes lines with indentString', async () => {
      setup('a\nb\nc');
      await run({ operation: 'indent', startLine: 1, endLine: 2, indentString: '>> ' });
      expect(textOf()).toBe('>> a\n>> b\nc');
    });

    test('require startLine and endLine', async () => {
      setup('a');
      for (const operation of ['indent', 'dedent']) {
        await expect(run({ operation, endLine: 1 })).rejects.toThrow(/requires:.*\bstartLine\b/);
        await expect(run({ operation, startLine: 1 })).rejects.toThrow(/requires:.*\bendLine\b/);
      }
    });
  });

  describe('lists', () => {
    test('to_list bullet', async () => {
      setup('a\nb\nc');
      await run({ operation: 'to_list', startLine: 1, endLine: 2, listType: 'bullet' });
      expect(textOf()).toBe('- a\n- b\nc');
    });

    test('to_list numbered', async () => {
      setup('a\nb\nc');
      await run({ operation: 'to_list', startLine: 2, endLine: 3, listType: 'numbered' });
      expect(textOf()).toBe('a\n1. b\n2. c');
    });

    test('to_list requires listType', async () => {
      setup('a');
      await expect(run({ operation: 'to_list', startLine: 1, endLine: 1 })).rejects.toThrow(
        /requires:.*\blistType\b/
      );
    });

    test('toggle_list_type bullet -> numbered -> bullet', async () => {
      setup('- a\n- b\nc');
      await run({ operation: 'toggle_list_type', startLine: 1, endLine: 2 });
      expect(textOf()).toBe('1. a\n2. b\nc');
      await run({ operation: 'toggle_list_type', startLine: 1, endLine: 2 });
      expect(textOf()).toBe('- a\n- b\nc');
    });

    test('list operations require line params', async () => {
      setup('a');
      for (const operation of ['to_list', 'toggle_list_type']) {
        await expect(run({ operation, endLine: 1, listType: 'bullet' })).rejects.toThrow(
          /requires:.*\bstartLine\b/
        );
        await expect(run({ operation, startLine: 1, listType: 'bullet' })).rejects.toThrow(
          /requires:.*\bendLine\b/
        );
      }
    });
  });

  describe('blockquote', () => {
    test('wrap_quote prefixes lines', async () => {
      setup('a\nb\nc');
      await run({ operation: 'wrap_quote', startLine: 1, endLine: 2 });
      expect(textOf()).toBe('> a\n> b\nc');
    });

    test('extract_quote removes prefixes', async () => {
      setup('> a\n> b\nc');
      await run({ operation: 'extract_quote', startLine: 1, endLine: 2 });
      expect(textOf()).toBe('a\nb\nc');
    });

    test('require line params', async () => {
      setup('a');
      for (const operation of ['wrap_quote', 'extract_quote']) {
        await expect(run({ operation, endLine: 1 })).rejects.toThrow(/requires:.*\bstartLine\b/);
        await expect(run({ operation, startLine: 1 })).rejects.toThrow(/requires:.*\bendLine\b/);
      }
    });
  });

  describe('text transforms', () => {
    const full = range(1, 1, 1, 17);
    const cases: [string, string][] = [
      ['uppercase', 'HELLO BIG WORLD!'],
      ['lowercase', 'hello big world!'],
      ['titlecase', 'Hello Big World!'],
      ['camelcase', 'helloBigWorld!'],
      ['slugify', 'hello-big-world'],
      ['reverse', '!dlroW gib olleH']
    ];

    for (const [operation, expected] of cases) {
      test(`${operation} transforms the range`, async () => {
        setup('Hello big World!');
        await run({ operation, range: full });
        expect(textOf()).toBe(expected);
      });
    }

    test('snakecase -> hello_big_world!', async () => {
      setup('Hello big World!');
      await run({ operation: 'snakecase', range: full });
      expect(textOf()).toBe('hello_big_world!');
    });

    test('kebabcase -> hello-big-world!', async () => {
      setup('Hello big World!');
      await run({ operation: 'kebabcase', range: full });
      expect(textOf()).toBe('hello-big-world!');
    });

    test('snakecase and kebabcase run and start with the lowercased words', async () => {
      setup('Hello big World!');
      await run({ operation: 'snakecase', range: full });
      expect(textOf()).toStartWith('hello_big_');
      tiptapClient.cleanup();
      setup('Hello big World!');
      await run({ operation: 'kebabcase', range: full });
      expect(textOf()).toStartWith('hello-big-');
    });

    test('partial range leaves the rest untouched', async () => {
      setup('Hello world');
      await run({ operation: 'uppercase', range: range(1, 7, 1, 12) });
      expect(textOf()).toBe('Hello WORLD');
    });

    test('preserves < > & characters', async () => {
      setup('a <b> & c');
      await run({ operation: 'uppercase', range: range(1, 1, 1, 10) });
      expect(textOf()).toBe('A <B> & C');
    });

    test('requires range', async () => {
      setup('a');
      for (const [operation] of cases) {
        await expect(run({ operation })).rejects.toThrow(/requires:.*range/);
      }
    });
  });

  describe('sort_lines / deduplicate_lines', () => {
    test('sorts ascending', async () => {
      setup('c\nb\na\nb');
      await run({ operation: 'sort_lines', startLine: 1, endLine: 4 });
      expect(textOf()).toBe('a\nb\nb\nc');
    });

    test('sorts descending', async () => {
      setup('a\nc\nb');
      await run({ operation: 'sort_lines', startLine: 1, endLine: 3, descending: true });
      expect(textOf()).toBe('c\nb\na');
    });

    test('sorts only the given range', async () => {
      setup('z\nc\nb\na');
      await run({ operation: 'sort_lines', startLine: 2, endLine: 3 });
      expect(textOf()).toBe('z\nb\nc\na');
    });

    test('deduplicates keeping first occurrence', async () => {
      setup('a\na\nb\na\nb');
      await run({ operation: 'deduplicate_lines', startLine: 1, endLine: 5 });
      expect(textOf()).toBe('a\nb');
    });

    test('require line params', async () => {
      setup('a');
      for (const operation of ['sort_lines', 'deduplicate_lines']) {
        await expect(run({ operation, endLine: 1 })).rejects.toThrow(/requires:.*\bstartLine\b/);
        await expect(run({ operation, startLine: 1 })).rejects.toThrow(/requires:.*\bendLine\b/);
      }
    });
  });

  describe('whitespace', () => {
    test('normalize_whitespace collapses blank lines', async () => {
      setup('a\n\n\n\nb');
      await run({ operation: 'normalize_whitespace' });
      expect(textOf()).toBe('a\n\nb');
    });

    test('trim_trailing strips spaces and tabs', async () => {
      setup('a   \nb\t\nc');
      await run({ operation: 'trim_trailing' });
      expect(textOf()).toBe('a\nb\nc');
    });

    test('ensure_newline adds a final newline', async () => {
      setup('a\nb');
      await run({ operation: 'ensure_newline' });
      expect(tiptapClient.getContent(ID, 'text')).toBe('a\nb\n');
    });

    test('ensure_newline on empty document', async () => {
      setup('');
      await run({ operation: 'ensure_newline' });
      expect(tiptapClient.getContent(ID, 'text')).toBe('\n');
    });
  });

  describe('toggle_comment', () => {
    test('comments uncommented lines', async () => {
      setup('a\nb');
      const r = await run({ operation: 'toggle_comment', startLine: 1, endLine: 2 });
      expect(textOf()).toBe('// a\n// b');
      expect(r.content[0].text).toBe('Commented lines 1-2');
    });

    test('uncomments fully commented lines', async () => {
      setup('// a\n// b');
      const r = await run({ operation: 'toggle_comment', startLine: 1, endLine: 2 });
      expect(textOf()).toBe('a\nb');
      expect(r.content[0].text).toBe('Uncommented lines 1-2');
    });

    test('mixed lines get commented', async () => {
      setup('// a\nb');
      await run({ operation: 'toggle_comment', startLine: 1, endLine: 2 });
      expect(textOf()).toBe('// a\n// b');
    });

    test('custom comment syntax', async () => {
      setup('a\nb');
      await run({ operation: 'toggle_comment', startLine: 1, endLine: 2, commentSyntax: '# ' });
      expect(textOf()).toBe('# a\n# b');
    });

    test('requires line params', async () => {
      setup('a');
      await expect(run({ operation: 'toggle_comment', endLine: 1 })).rejects.toThrow(
        /requires:.*\bstartLine\b/
      );
      await expect(run({ operation: 'toggle_comment', startLine: 1 })).rejects.toThrow(
        /requires:.*\bendLine\b/
      );
    });
  });

  describe('errors', () => {
    test('missing document rejects with UserError', async () => {
      await expect(run({ operation: 'trim_trailing' })).rejects.toBeInstanceOf(UserError);
    });

    test('error message names the operation', async () => {
      setup('a');
      await expect(run({ operation: 'uppercase' })).rejects.toThrow('format.uppercase requires');
    });

    test('unknown operation rejects with UserError', async () => {
      setup('a');
      await expect(run({ operation: 'bogus' })).rejects.toBeInstanceOf(UserError);
    });
  });
});
