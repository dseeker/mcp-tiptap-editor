/** Seeded generator of adversarial documents and of operations against them. */
import * as fc from 'fast-check';
import { parseHeadings } from '../../tiptap/client.js';

const WORDS = [
  'alpha',
  'beta',
  'Gamma',
  'teh',
  'a_b',
  'héllo',
  '日本語',
  '👍🏽',
  'é',
  'x\ty',
  '*em*',
  '`code`',
  '[link](#intro)',
  '<!--',
  '-->',
  '|',
  '#'
];
const words = fc.array(fc.constantFrom(...WORDS), { minLength: 1, maxLength: 5 });
const sentence = words.map((w) => w.join(' '));
const title = fc.constantFrom(
  'Intro',
  'Usage',
  'API',
  'Notes',
  'Setup',
  'Scope',
  'FAQ',
  'Ünïcode 👍',
  'A > B',
  'End #',
  'Links](#intro)'
);

const block: fc.Arbitrary<string[]> = fc.oneof(
  { weight: 4, arbitrary: sentence.map((s) => [s]) },
  {
    weight: 4,
    arbitrary: fc
      .tuple(fc.integer({ min: 1, max: 3 }), title)
      .map(([level, t]) => [`${'#'.repeat(level)} ${t}`])
  },
  { weight: 4, arbitrary: fc.constant<string[]>(['']) },
  {
    weight: 1,
    arbitrary: fc.constantFrom<string[]>(['   '], ['trailing   '], ['two  '], ['\tindented'])
  },
  { weight: 1, arbitrary: title.map((t) => [t, '===']) },
  { weight: 1, arbitrary: title.map((t) => [t, '---']) },
  {
    weight: 2,
    arbitrary: fc
      .tuple(fc.constantFrom('```', '~~~', '````'), fc.array(sentence, { maxLength: 3 }))
      .map(([fence, body]) => [fence + 'js', '# not a heading', ...body, fence])
  },
  { weight: 1, arbitrary: fc.constantFrom<string[]>(['```'], ['~~~'], ['<pre>'], ['</pre>']) },
  { weight: 2, arbitrary: sentence.map((s) => ['- one', `  - ${s}`, '    * deep', '- [ ] task']) },
  { weight: 1, arbitrary: fc.constant<string[]>(['1. first', '2. second', '', '   continued']) },
  {
    weight: 2,
    arbitrary: sentence.map((s) => ['| k | v |', '|---|---|', `| b | ${s} |`, '| a | 1 |'])
  },
  { weight: 1, arbitrary: sentence.map((s) => [`> ${s}`, '> more']) },
  {
    weight: 1,
    arbitrary: fc.constant<string[]>(['    indented code', '* * *', '<div>', '</div>'])
  },
  { weight: 1, arbitrary: sentence.map((s) => [`${s}\r${s}`]) }
);

export interface Doc {
  /** Exact file content */
  raw: string;
}

export const document: fc.Arbitrary<Doc> = fc
  .record({
    frontMatter: fc.boolean(),
    blocks: fc.array(block, { minLength: 0, maxLength: 9 }),
    eol: fc.constantFrom('\n', '\n', '\r\n', 'mixed'),
    bom: fc.boolean(),
    finalNewline: fc.boolean()
  })
  .map(({ frontMatter, blocks, eol, bom, finalNewline }) => {
    const head = frontMatter ? ['---', 'title: t', '# yaml comment', '---'] : [];
    const lines = [...head, ...blocks.flat()];
    const end = (i: number) => (eol === 'mixed' ? (i % 2 ? '\r\n' : '\n') : eol);
    const body = lines.map((l, i) => (i < lines.length - 1 || finalNewline ? l + end(i) : l));
    return { raw: (bom ? '\uFEFF' : '') + body.join('') };
  });

/** An operation with coordinates as fractions, resolved against the document it runs on */
export interface OpSpec {
  kind: number;
  a: number;
  b: number;
  c: number;
  d: number;
  text: string;
  lines: string[];
  flag: boolean;
}

// unbiased, so two coordinates of one call usually differ
const unit = fc.noBias(fc.integer({ min: 0, max: 999 })).map((n) => n / 1000);

export const opSpec: fc.Arbitrary<OpSpec> = fc.record({
  kind: fc.nat({ max: 10000 }),
  a: unit,
  b: unit,
  c: unit,
  d: unit,
  text: fc.oneof(
    sentence,
    fc.constantFrom('', 'new\nlines', '\n', '## Added\n\nbody', 'x\r\ny', '```', '$1 $&')
  ),
  lines: fc.array(fc.oneof(sentence, fc.constantFrom('', '# H', '- item')), {
    minLength: 1,
    maxLength: 3
  }),
  flag: fc.boolean()
});

export type Call = { tool: string; args: Record<string, unknown> };
type Ctx = OpSpec & { lines: string[]; doc: string[] };

const pick = <T>(list: T[], f: number): T | undefined => list[Math.floor(f * list.length)];
const lineNo = (c: Ctx, f: number) => 1 + Math.floor(f * c.doc.length);
const column = (c: Ctx, line: number, f: number) =>
  1 + Math.floor(f * ((c.doc[line - 1] ?? '').replace(/\r$/, '').length + 1));
const position = (c: Ctx, f: number, g: number) => {
  const line = lineNo(c, f);
  return { line, column: column(c, line, g) };
};
const range = (c: Ctx) => {
  const x = position(c, c.a, c.b);
  const y = position(c, c.c, c.d);
  const ordered = x.line < y.line || (x.line === y.line && x.column <= y.column);
  return ordered ? { from: x, to: y } : { from: y, to: x };
};
const span = (c: Ctx) => {
  const [startLine, endLine] = [lineNo(c, c.a), lineNo(c, c.b)].sort((p, q) => p - q);
  return { startLine, endLine };
};
/** The titles the server itself sees, so that section operations mostly hit one */
const headings = (c: Ctx) => parseHeadings(c.doc).map((h) => h.text);
const heading = (c: Ctx, f: number) => pick(headings(c), f) ?? 'Intro';
const word = (c: Ctx) => pick(c.doc.join('\n').match(/[A-Za-z]{2,}/g) ?? [], c.a) ?? 'alpha';
const tableLine = (c: Ctx) => c.doc.findIndex((l) => l.startsWith('|')) + 1 || 1;
const listLine = (c: Ctx) => c.doc.findIndex((l) => /^\s*([-*+]|\d+\.) /.test(l)) + 1 || 1;

type Make = (c: Ctx, text: string) => [string, Record<string, unknown>];

const STYLES = ['bold', 'italic', 'strike', 'code'];
const CASES = [
  'uppercase',
  'lowercase',
  'titlecase',
  'camelcase',
  'snakecase',
  'kebabcase',
  'slugify',
  'reverse'
];
const SPAN_FORMATS = [
  'indent',
  'dedent',
  'toggle_list_type',
  'wrap_quote',
  'extract_quote',
  'sort_lines',
  'deduplicate_lines',
  'toggle_comment'
];

/** Every mutating operation that stays within one document */
export const MUTATIONS: Make[] = [
  (c, text) => ['edit', { operation: 'insert_text', position: position(c, c.a, c.b), text }],
  (c) => ['edit', { operation: 'delete_range', range: range(c) }],
  (c, text) => ['edit', { operation: 'replace_range', range: range(c), text }],
  (c, text) => [
    'edit',
    { operation: 'replace_all', searchText: word(c), replaceText: text, caseSensitive: c.flag }
  ],
  (c) => ['edit', { operation: 'insert_lines', line: lineNo(c, c.a), lines: c.lines }],
  (c) => ['edit', { operation: 'delete_lines', ...span(c) }],
  (c) => ['edit', { operation: 'move_lines', ...span(c), targetLine: lineNo(c, c.c) }],
  (c) => ['edit', { operation: 'move_lines', ...span(c), targetLine: lineNo(c, c.c), copy: true }],
  (c, text) => ['edit', { operation: 'replace_unique', find: word(c), with: text, occurrence: 1 }],
  (c, text) => ['edit', { operation: 'insert_before', find: word(c), text, occurrence: 1 }],
  (c, text) => ['edit', { operation: 'insert_after', find: word(c), text, occurrence: 1 }],
  (c, text) => [
    'edit',
    { operation: 'bulk', pattern: word(c), replacement: text.replace(/\s+/g, ' '), dryRun: false }
  ],
  (c) => ['clipboard', { operation: 'cut_text', range: range(c) }],
  (c) => ['clipboard', { operation: 'cut_block', headingText: heading(c, c.a) }],
  (c) => {
    const line = lineNo(c, c.a);
    const [p, q] = [column(c, line, c.b), column(c, line, c.d)].sort((x, y) => x - y);
    const within = { from: { line, column: p }, to: { line, column: q } };
    return ['format', { operation: 'apply_style', range: within, format: pick(STYLES, c.c)! }];
  },
  (c) => [
    'format',
    { operation: 'apply_heading', line: lineNo(c, c.a), format: `h${1 + Math.floor(c.b * 6)}` }
  ],
  (c) => [
    'format',
    { operation: 'convert_levels', fromLevel: 1 + Math.floor(c.a * 3), toLevel: 4 }
  ],
  (c) => ['format', { operation: pick(SPAN_FORMATS, c.c)!, ...span(c) }],
  (c) => ['format', { operation: 'to_list', ...span(c), listType: c.flag ? 'bullet' : 'numbered' }],
  (c) => ['format', { operation: pick(CASES, c.text.length % 1 || c.a)!, range: range(c) }],
  () => ['format', { operation: 'normalize_whitespace' }],
  () => ['format', { operation: 'trim_trailing' }],
  () => ['format', { operation: 'ensure_newline' }],
  (c) => ['search', { operation: 'format_matches', searchText: word(c), format: 'bold' }],
  (c) => ['search', { operation: 'delete_matches', searchText: word(c) }],
  (c) => [
    'navigate',
    { operation: 'move_block', headingText: heading(c, c.a), targetLine: lineNo(c, c.b) }
  ],
  () => ['structure', { operation: 'auto_format_code' }],
  (c) => ['structure', { operation: 'update_toc', insertLine: lineNo(c, c.a) }],
  () => ['structure', { operation: 'validate', autofix: true }],
  (c, text) => ['section', { operation: 'replace_body', path: heading(c, c.a), text }],
  (c) => ['section', { operation: 'delete', path: heading(c, c.a) }],
  (c) => ['section', { operation: 'move', path: heading(c, c.a), before: heading(c, c.b) }],
  (c) => ['section', { operation: 'move', path: heading(c, c.a), atEnd: true }],
  (c) => ['section', { operation: 'duplicate', path: heading(c, c.a), newTitle: 'Copy' }],
  (c) => ['section', { operation: 'swap', path: heading(c, c.a), with: heading(c, c.b) }],
  (c) => ['section', { operation: 'rename', path: heading(c, c.a), newTitle: 'Renamed' }],
  (c, text) => [
    'data',
    { operation: 'set_cell', line: tableLine(c), row: 1, col: 1, value: text.replace(/\n/g, ' ') }
  ],
  (c) => ['data', { operation: 'add_row', line: tableLine(c), values: ['n', 'm'] }],
  (c) => ['data', { operation: 'delete_row', line: tableLine(c), row: 1 }],
  (c) => ['data', { operation: 'sort_by', line: tableLine(c), col: 1, desc: c.flag }],
  (c, text) => [
    'data',
    { operation: 'list_add_item', line: listLine(c), text: text.replace(/\n/g, ' ') }
  ],
  (c) => ['data', { operation: 'list_toggle_task', line: listLine(c), item: 1 + (c.kind % 4) }],
  (c) => ['data', { operation: 'list_sort', line: listLine(c), desc: c.flag }]
];

export function makeCall(spec: OpSpec, text: string, index = spec.kind): Call {
  const ctx: Ctx = { ...spec, doc: text.split('\n') } as Ctx;
  const [tool, args] = MUTATIONS[index % MUTATIONS.length](ctx, spec.text);
  return { tool, args };
}
