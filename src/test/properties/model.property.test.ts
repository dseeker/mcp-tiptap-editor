/** Line, range and replace operations against a plain-string model of the file. */
import { afterEach, describe, expect, test } from 'bun:test';
import * as fc from 'fast-check';
import { document, opSpec, type OpSpec } from './arbitraries.js';
import { attempt, closeAll, runs, workspace } from './harness.js';

let ws: ReturnType<typeof workspace>;
afterEach(() => ws?.remove());

/** LF files without a stray '\r', with the final newline, up to 150 lines */
const plain = document.filter(
  ({ raw }) => !/[\r\uFEFF]/.test(raw) && raw.endsWith('\n') && raw.split('\n').length <= 150
);

type Edit = { args: Record<string, unknown>; expected: string };
type Model = (text: string, spec: OpSpec) => Edit;

const at = (n: number, f: number) => Math.floor(f * n);
const bodyOf = (text: string) => text.slice(0, -1).split('\n');
const fileOf = (lines: string[]) => (lines.length ? `${lines.join('\n')}\n` : '');

function spanOf(lines: string[], s: OpSpec) {
  const [startLine, endLine] = [1 + at(lines.length, s.a), 1 + at(lines.length, s.b)].sort(
    (x, y) => x - y
  );
  return { startLine, endLine };
}

/** Two offsets of `text` and their line:column, in order */
function rangeOf(text: string, s: OpSpec) {
  const lines = text.split('\n');
  const spot = (f: number, g: number) => {
    const line = at(lines.length, f);
    let column = at(lines[line].length + 1, g);
    // a column inside a surrogate pair is refused
    if (/[\uDC00-\uDFFF]/.test(lines[line][column] ?? '')) column--;
    const offset = lines.slice(0, line).join('\n').length + (line ? 1 : 0) + column;
    return { offset, position: { line: line + 1, column: column + 1 } };
  };
  const [from, to] = [spot(s.a, s.b), spot(s.c, s.d)].sort((x, y) => x.offset - y.offset);
  return { from, to, range: { from: from.position, to: to.position } };
}

const splice = (text: string, from: number, to: number, insert: string) =>
  text.slice(0, from) + insert + text.slice(to);

const MODELS: Record<string, Model> = {
  delete_lines: (text, s) => {
    const lines = bodyOf(text);
    const span = spanOf(lines, s);
    lines.splice(span.startLine - 1, span.endLine - span.startLine + 1);
    return { args: span, expected: fileOf(lines) };
  },
  insert_lines: (text, s) => {
    const lines = bodyOf(text);
    const line = 1 + at(lines.length + 1, s.a);
    lines.splice(line - 1, 0, ...s.lines);
    return { args: { line, lines: s.lines }, expected: fileOf(lines) };
  },
  move_lines: (text, s) => {
    const lines = bodyOf(text);
    const span = spanOf(lines, s);
    const targetLine = 1 + at(lines.length + 1, s.c);
    const count = span.endLine - span.startLine + 1;
    const inside = targetLine >= span.startLine && targetLine <= span.endLine + 1;
    // a target strictly inside the block is refused
    fc.pre(targetLine <= span.startLine || targetLine > span.endLine);
    if (!inside) {
      const chunk = lines.splice(span.startLine - 1, count);
      const index = targetLine > span.endLine ? targetLine - 1 - count : targetLine - 1;
      lines.splice(index, 0, ...chunk);
    }
    return { args: { ...span, targetLine }, expected: fileOf(lines) };
  },
  insert_text: (text, s) => {
    const { from } = rangeOf(text, s);
    return {
      args: { position: from.position, text: s.text },
      expected: splice(text, from.offset, from.offset, s.text)
    };
  },
  delete_range: (text, s) => {
    const { from, to, range } = rangeOf(text, s);
    return { args: { range }, expected: splice(text, from.offset, to.offset, '') };
  },
  replace_range: (text, s) => {
    const { from, to, range } = rangeOf(text, s);
    return {
      args: { range, text: s.text },
      expected: splice(text, from.offset, to.offset, s.text)
    };
  },
  replace_all: (text, s) => {
    const searchText = text.match(/[a-z]{2,}/)?.[0] ?? 'alpha';
    return {
      args: { searchText, replaceText: s.text },
      expected: text.split(searchText).join(s.text)
    };
  }
};

describe('property: string model', () => {
  test.each(Object.keys(MODELS))(
    'edit.%s writes what the model writes',
    async (operation) => {
      ws = workspace();
      await fc.assert(
        fc.asyncProperty(plain, opSpec, async (doc, spec) => {
          fc.pre(doc.raw.length > 0 && !spec.text.includes('\r'));
          closeAll();
          ws.write('a.md', doc.raw);
          const { args, expected } = MODELS[operation](doc.raw, spec);
          const call = { ...args, operation, documentId: ws.id('a.md') };
          const result = await attempt('edit', call);
          expect(result.ok, result.out).toBe(true);
          expect(ws.read('a.md')).toBe(expected);
        }),
        runs(120)
      );
    },
    60_000
  );
});
