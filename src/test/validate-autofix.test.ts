import { describe, expect, test } from 'bun:test';
import { autofixMarkdown } from '../tools/structure.js';

const fix = (text: string) => autofixMarkdown(text).text;

describe('autofixMarkdown', () => {
  test('four-backtick fence with nested triple fence stays untouched', () => {
    const src = '````md\n```\nx  \n```\n````\n';
    expect(fix(src)).toBe(src);
  });

  test('keeps two-space hard break before a continuing line', () => {
    expect(fix('one  \ntwo\n')).toBe('one  \ntwo\n');
  });

  test('strips trailing whitespace on last paragraph line, tabs, single space and blank lines', () => {
    expect(fix('one  \n\ntab\t\nsp \n   \nend\n')).toBe('one\n\ntab\nsp\n\nend\n');
  });

  test('different markers in lists separated by a blank line stay distinct', () => {
    expect(fix('- a\n- b\n\n* c\n* d\n')).toBe('- a\n- b\n\n* c\n* d\n');
  });

  test('blank line before an indented continuation keeps the list state', () => {
    expect(fix('- a\n\n  more\n* b\n')).toBe('- a\n\n  more\n- b\n');
  });

  test('nested levels keep their indent and their own marker', () => {
    expect(fix('- a\n  * b\n  + c\n    code  \n')).toBe('- a\n  * b\n  * c\n    code\n');
  });

  test('mixed markers inside one list are normalised', () => {
    expect(fix('- a\n* b\n')).toBe('- a\n- b\n');
  });

  test('thematic breaks are never list items', () => {
    const src = '- a\n\n* * *\n\n- - -\n\n---\n\n* b\n';
    expect(fix(src)).toBe(src);
  });
});
