import { describe, expect, test } from 'bun:test';
import { parseHeadings } from '../tiptap/client.js';
import { isListItem, literalFlags, THEMATIC_BREAK } from '../tiptap/literal.js';

/** One letter per line: L literal, 1-6 heading (setext underline included), B break, I item, t text */
function classify(lines: string[]): string {
  const literal = literalFlags(lines);
  const headings = parseHeadings(lines);
  return lines
    .map((line, i) => {
      if (literal[i]) return 'L';
      const heading = headings.find((h) => i >= h.index && i <= h.endIndex);
      if (heading) return String(heading.level);
      if (THEMATIC_BREAK.test(line.replace(/\r$/, ''))) return 'B';
      return isListItem(line) ? 'I' : 't';
    })
    .join('');
}

/** [name, document, expected letters] */
const CASES: Array<[string, string, string]> = [
  ['ATX levels', '# a\n## b\n###### c\n####### d', '126t'],
  ['ATX needs a space', '#a\n#\n# a #', 'tt1'],
  ['ATX indent', '   # a\n\n    # b', '1tL'],
  ['setext', 'a\n===\n\nb\n---', '11t22'],
  ['setext paragraph', 'a\nb\n---', '222'],
  ['dashes after a blank', 'a\n\n---', 'ttB'],
  ['breaks', '***\n___\n- - -\n**', 'BBBt'],
  ['bullets', '- a\n* b\n+ c', 'III'],
  ['numbers', '1. a\n2) b\n1234567890. c', 'IIt'],
  ['bare and glued markers', '-\n-a\n1.a', 'ttt'],
  ['marker with only a space', '- \n1. ', 'II'],
  ['nested items', '- a\n  - b\n\t- c', 'III'],
  ['item continuation', '- a\n\n  more', 'Itt'],
  ['task items', '- [ ] a\n- [x] b', 'II'],
  ['item is no setext text', '- a\n---', 'IB'],
  ['quote is no setext text', '> a\n---', 'tB'],
  ['table is no setext text', '| a |\n| - |\n---', 'ttB'],
  ['html is no setext text', '<div>\na\n---', 'ttB'],
  ['backtick fence', '```\n# a\n- b\n```\n# c', 'LLLL1'],
  ['tilde fence', '~~~\n```\n~~~\nx', 'LLLt'],
  ['longer closer needed', '````\n```\n````\n- a', 'LLLI'],
  ['unterminated fence', 'a\n```\n# b', 'tLL'],
  ['fence info with backtick', '``` a`b\n# c', 't1'],
  ['fence in item', '- ```\n  # a\n  ```\n- b', 'LLLI'],
  ['fence ends with its item', '- a\n\n  ```\n  x\n# b', 'ItLL1'],
  ['fence in quote', '> ```\n> # a\n> ```\ntext', 'LLLt'],
  ['fence ends with its quote', '> ```\n> x\n# a', 'LL1'],
  ['indented fence is code', 'a\n\n    ```\n# b', 'ttL1'],
  ['indented code', 'a\n\n    - x\n\n    y\nb', 'ttLLLt'],
  ['indent continues a paragraph', 'a\n    b', 'tt'],
  ['code inside an item', '- a\n\n      code', 'ItL'],
  ['front matter', '---\na: 1\n# c\n---\n# d', 'LLLL1'],
  ['dashes later are no front matter', 'x\n\n---\na: 1\n---', 'ttB22'],
  ['comment block', '<!--\n# a\n-->\n# b', 'LLL1'],
  ['one line comment', '<!-- a -->\n# b', 't1'],
  ['pre block', '<pre>\n# a\n</pre>\n- b', 'LLLI'],
  ['pre on one line', '<pre>x</pre>\n# b', 'L1'],
  ['math block', '$$\n# a\n$$\n# b', 'LLL1'],
  ['dollar prose', '$$ is money\n# b', 't1'],
  ['CRLF', '# a\r\n- b\r\n```\r\n# c\r\n```\r\n***\r', '1ILLLB'],
  ['heading ends a list', '- a\n# b\n\n    c', 'I1tL']
];

describe('line context', () => {
  test('the table has about 100 lines', () => {
    expect(CASES.reduce((n, [, doc]) => n + doc.split('\n').length, 0)).toBeGreaterThanOrEqual(100);
  });

  test.each(CASES)('%s', (_name, doc, expected) => {
    expect(classify(doc.split('\n'))).toBe(expected);
  });
});

describe('list item pattern', () => {
  test.each(['- a', '  10) b', '* [ ] c', '+\td', '- e\r'])('%j is an item', (line) => {
    expect(isListItem(line)).toBe(true);
  });
  test.each(['-a', '* * *', '---', '1.5 x', 'a - b', ''])('%j is not', (line) => {
    expect(isListItem(line)).toBe(false);
  });
});
