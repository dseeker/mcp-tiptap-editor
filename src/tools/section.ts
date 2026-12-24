/**
 * Section Tool Group - move/copy/replace whole sections by heading path,
 * so section text never passes through the model.
 */

import { z } from 'zod';
import { UserError } from 'fastmcp';
import { errorMessage } from '../utils/error-message.js';
import { tiptapClient, parseHeadings, headingSignature } from '../tiptap/client.js';
import { slugs } from '../utils/slug.js';
import { lineEnding, literalFlags } from '../tiptap/literal.js';
import { findHeadingIndex } from './headings.js';
import { createFiles } from './document.js';
import { receipt, splitReceipt } from './changes.js';
import { checkParams, type ParamTable, type RequiredParams } from './validate.js';

const REQUIRED: RequiredParams = {
  get: ['path'],
  replace_body: ['path', 'text'],
  delete: ['path'],
  move: ['path'],
  duplicate: ['path'],
  swap: ['path', 'with'],
  rename: ['path', 'newTitle'],
  concat: ['fromDocumentIds'],
  split_by_heading: []
};

const MAX_GET_CHARS = 8000;

type Heading = { line: number; endLine: number; level: number; text: string };
/** 1-based inclusive line range of a section; the heading is start..headingEnd (setext: + underline). */
type Section = { start: number; headingEnd: number; end: number; level: number; heading: string };

const PARAMS: ParamTable = {
  required: REQUIRED,
  optional: {
    get: ['bodyOnly'],
    delete: ['fixLinks'],
    move: ['before', 'after', 'atEnd', 'toDocumentId', 'fixLinks'],
    duplicate: ['before', 'after', 'atEnd', 'toDocumentId', 'newTitle', 'fixLinks'],
    swap: ['fixLinks'],
    rename: ['fixLinks'],
    split_by_heading: ['level', 'idPrefix', 'toFiles']
  }
};

const inputSchema = z.object({
  documentId: z.string(),
  operation: z.enum([
    'get',
    'replace_body',
    'delete',
    'move',
    'duplicate',
    'swap',
    'rename',
    'concat',
    'split_by_heading'
  ]),
  path: z.string().optional().describe("'Parent > Child'"),
  text: z.string().optional(),
  bodyOnly: z.boolean().optional(),
  before: z.string().optional(),
  after: z.string().optional(),
  atEnd: z.boolean().optional(),
  toDocumentId: z.string().optional(),
  newTitle: z.string().optional(),
  with: z.string().optional().describe('swap: other section'),
  fromDocumentIds: z.array(z.string()).optional(),
  level: z.number().optional(),
  idPrefix: z.string().optional(),
  toFiles: z.string().optional().describe("'part-{n}.md' or '{slug}.md'"),
  fixLinks: z.boolean().optional()
});
type Args = Required<z.infer<typeof inputSchema>>; // required params are checked by checkParams at runtime

const norm = (s: string) => s.trim().toLowerCase();
const linesOf = (id: string) => tiptapClient.getContent(id, 'text').split('\n');
/** Lines without the final newline, which is tracked apart so blank tail lines stay real lines. */
export function bodyOf(id: string): { lines: string[]; eol: boolean } {
  const raw = tiptapClient.getContent(id, 'text');
  // what is written into an empty document ends with a newline, like a text file
  const eol = raw === '' || raw.endsWith('\n');
  return { lines: raw === '' ? [] : (eol ? raw.slice(0, -1) : raw).split('\n'), eol };
}
/** A CRLF document stays one: blank separators and moved lines get the same ending */
export function save(id: string, lines: string[], eol: boolean): void {
  const old = linesOf(id);
  const crlf = old.length > 1 && old.slice(0, -1).every((l) => l.endsWith('\r'));
  const newline = crlf ? '\r\n' : '\n';
  const body = crlf ? lines.map((l) => l.replace(/\r$/, '')) : lines;
  const end = eol && lines.length > 0 ? newline : '';
  tiptapClient.setLines(id, body.join(newline) + end);
}
const reply = (text: string) => ({ content: [{ type: 'text' as const, text }] });

function resolve(documentId: string, path: string): Section {
  const toc = tiptapClient.getTableOfContents(documentId);
  const index = findHeadingIndex(toc, path);
  const heading = toc[index];
  const next = toc.slice(index + 1).find((h) => h.level <= heading.level);
  const end = next ? next.line - 1 : linesOf(documentId).length;
  return {
    start: heading.line,
    headingEnd: heading.endLine,
    end,
    level: heading.level,
    heading: heading.text
  };
}

const describe = (s: Section) => `'${s.heading}'`;

/** 0-based index at which text inserted before/after `ref` (or at the end) lands. */
function insertionIndex(
  documentId: string,
  args: { before?: string; after?: string; atEnd?: boolean }
): number {
  if ([args.before, args.after, args.atEnd].filter(Boolean).length > 1) {
    throw new UserError('pass only one of before, after, atEnd; nothing applied');
  }
  if (args.before) return resolve(documentId, args.before).start - 1;
  const length = bodyOf(documentId).lines.length;
  if (args.after) return Math.min(resolve(documentId, args.after).end, length);
  if (args.atEnd) return length;
  throw new UserError('specify before, after or atEnd');
}

export const isBlank = (line: string) => line.trim() === '';
export const trimBlankEnd = (lines: string[]) => {
  let end = lines.length;
  while (end > 0 && isBlank(lines[end - 1])) end--;
  return lines.slice(0, end);
};
const blankTail = (lines: string[]) => lines.slice(trimBlankEnd(lines).length);
export const leadingBlanks = (lines: string[]) => {
  const first = lines.findIndex((l) => !isBlank(l));
  return lines.slice(0, first < 0 ? lines.length : first);
};

const startsWithSetext = (lines: string[]) => {
  const [h] = parseHeadings(lines);
  return h?.index === 0 && h.endIndex > 0;
};

/** A generated blank line, ending like the line above it. */
export const blankAfter = (lines: string[]) =>
  lines[lines.length - 1]?.endsWith('\r') ? '\r' : '';

/** Concatenates line groups; text directly above a setext heading would become part of it. */
function stitch(...parts: string[][]): string[] {
  return parts.reduce<string[]>((out, part) => {
    const merges = out.length > 0 && !isBlank(out[out.length - 1]) && startsWithSetext(part);
    return out.concat(merges ? [blankAfter(out)] : [], part);
  }, []);
}

/** A section's own lines and the blank run that separates it from its neighbour. */
function cut(lines: string[], s: Section): { chunk: string[]; gap: string[] } {
  const all = lines.slice(s.start - 1, s.end);
  const chunk = trimBlankEnd(all);
  // The last section's blank tail belongs to the file, so look at what precedes it
  const last = s.end >= lines.length;
  return { chunk, gap: last ? blankTail(lines.slice(0, s.start - 1)) : all.slice(chunk.length) };
}

/** Joins moved line groups, adding a blank line only where two non-blank lines would touch. */
function spaced(...parts: string[][]): string[] {
  return parts.reduce<string[]>((out, part) => {
    if (out.length === 0 || part.length === 0) return out.concat(part);
    const touching = !isBlank(out[out.length - 1]) && !isBlank(part[0]);
    return out.concat(touching ? [blankAfter(out)] : [], part);
  }, []);
}

/** Removes a section; `keepTail` leaves the file's trailing blank lines when it was the last one. */
function without(lines: string[], s: Section, keepTail: boolean): string[] {
  const head = lines.slice(0, s.start - 1);
  const rest = lines.slice(s.end);
  if (rest.length > 0 || !keepTail) return stitch(head, rest);
  return [...trimBlankEnd(head), ...blankTail(lines.slice(s.start - 1, s.end))];
}

/** Inserts a section at `index`; `at` is where its first line ends up. */
function insert(lines: string[], index: number, chunk: string[], gap: string[]) {
  const atEnd = index >= lines.length;
  const head = atEnd ? trimBlankEnd(lines) : lines.slice(0, index);
  const separator = gap.length > 0 ? gap : [blankAfter(head)];
  // Appending repeats the section's own blank run; elsewhere the blanks above `index` stay as they are
  const before = atEnd && head.length > 0 ? [...head, ...separator, ...chunk] : spaced(head, chunk);
  const after = atEnd ? blankTail(lines) : [...separator, ...lines.slice(index)];
  return { lines: [...before, ...after], at: before.length - chunk.length };
}

export function sectionText(documentId: string, path: string, bodyOnly = false): string {
  const s = resolve(documentId, path);
  return linesOf(documentId)
    .slice(bodyOnly ? s.headingEnd : s.start - 1, s.end)
    .join('\n');
}

function get(args: Args) {
  const text = sectionText(args.documentId, args.path, args.bodyOnly);
  const body = text.length > MAX_GET_CHARS ? `${text.slice(0, MAX_GET_CHARS)}\n[truncated]` : text;
  const s = resolve(args.documentId, args.path);
  const first = args.bodyOnly ? s.headingEnd + 1 : s.start;
  // apart from the text: callers count lines in it, and edits take the numbers of the file
  const where = `[lines ${first}-${s.end} of the file; count from ${first}, not from 1]`;
  return { content: [...reply(body).content, { type: 'text' as const, text: where }] };
}

/** The new body between the old body's leading and trailing blank runs. */
function reframed(old: string[], text: string, ending: string): string[] {
  const lines = text.split('\n').map((line) => line.replace(/\r$/, '') + ending);
  const body = trimBlankEnd(lines.slice(leadingBlanks(lines).length));
  const lead = old.every(isBlank) ? [] : leadingBlanks(old);
  const trail = blankTail(old);
  return body.length > 0 ? [...lead, ...body, ...trail] : trail;
}

function replaceBody(args: Args) {
  const s = resolve(args.documentId, args.path);
  const { lines, eol } = bodyOf(args.documentId);
  const ending = lineEnding(linesOf(args.documentId));
  // An unterminated last line is ended for the edit and unterminated again afterwards
  const open = !eol && ending !== '';
  if (open) lines[lines.length - 1] = lines[lines.length - 1].replace(/\r?$/, ending);
  const body = reframed(lines.slice(s.headingEnd, s.end), args.text, ending);
  const out = stitch(lines.slice(0, s.headingEnd), body, lines.slice(s.end));
  if (open) out[out.length - 1] = out[out.length - 1].replace(/\r$/, '');
  save(args.documentId, out, eol);
  const count = trimBlankEnd(body.slice(leadingBlanks(body).length)).length;
  const removed = removedSubsections(lines, out, s);
  return reply(`replaced body of ${describe(s)} (${count} lines)${removed}`);
}

/** '; removed subsections: ...' for headings of the old body that the new one no longer has. */
function removedSubsections(before: string[], after: string[], s: Section): string {
  const titles = (lines: string[], end: number) =>
    parseHeadings(lines)
      .filter((h) => h.index >= s.headingEnd && h.index < end)
      .map((h) => h.text);
  const kept = titles(after, after.length - Math.max(0, before.length - s.end));
  const removed = titles(before, s.end).filter((title) => {
    const at = kept.findIndex((k) => norm(k) === norm(title));
    if (at >= 0) kept.splice(at, 1);
    return at < 0;
  });
  if (removed.length === 0) return '';
  return `; removed subsections: ${removed.map((t) => `'${t}'`).join(', ')}`;
}

/** Old heading numbers inside section `s`. */
function headingsIn(lines: string[], s: Section): number[] {
  return parseHeadings(lines).flatMap((h, i) =>
    h.index >= s.start - 1 && h.index < s.end ? [i] : []
  );
}

/** Heading order after placing `block` in front of the first remaining heading at or past `index`. */
function reorder(
  lines: string[],
  rest: number[],
  index: number,
  block: (number | null)[]
): (number | null)[] {
  const headings = parseHeadings(lines);
  const at = rest.filter((i) => headings[i].index < index).length;
  return [...rest.slice(0, at), ...block, ...rest.slice(at)];
}

const headingNumbers = (lines: string[]) => parseHeadings(lines).map((_, i) => i);

/**
 * Keeps #anchors on the same heading after headings were reordered. `order[n]` is the old number
 * of the n-th new heading (null: a copy). Links to vanished headings are only counted.
 */
function relink(
  before: string[],
  after: string[],
  order: (number | null)[],
  args: Args,
  skip?: [number, number]
): { lines: string[]; note: string } {
  const old = slugs(parseHeadings(before).map((h) => h.text));
  const next = slugs(parseHeadings(after).map((h) => h.text));
  if (args.fixLinks === false || next.length !== order.length) return { lines: after, note: '' };
  const renames = new Map<string, string>();
  order.forEach((o, n) => o !== null && old[o] !== next[n] && renames.set(old[o], next[n]));
  const kept = new Set(order);
  const gone = new Map(old.flatMap((slug, i) => (kept.has(i) ? [] : [[slug, slug] as const])));
  const [, dead] = rewriteLinks(after, gone, skip);
  const [lines, updated] = rewriteLinks(after, renames, skip);
  const note =
    (updated > 0 ? `; ${updated} links updated` : '') +
    (dead > 0 ? `; ${dead} link(s) point to deleted headings` : '');
  return { lines, note };
}

/** The document without section `s`, anchors adjusted. */
function removal(lines: string[], s: Section, args: Args, keepTail: boolean) {
  const block = new Set(headingsIn(lines, s));
  const order = headingNumbers(lines).filter((i) => !block.has(i));
  return relink(lines, without(lines, s, keepTail), order, args);
}

function remove(args: Args) {
  const s = resolve(args.documentId, args.path);
  const { lines, eol } = bodyOf(args.documentId);
  const result = removal(lines, s, args, false);
  save(args.documentId, result.lines, eol);
  const count = Math.min(s.end, lines.length) - s.start + 1;
  return reply(`deleted ${describe(s)} (${count} lines)${result.note}`);
}

function assertNotInside(documentId: string, s: Section, args: Args) {
  const ref = args.before ?? args.after;
  if (!ref) return;
  const target = resolve(documentId, ref);
  if (target.start >= s.start && target.start <= s.end) {
    throw new UserError(`cannot move ${describe(s)} into or after itself`);
  }
}

function placement(args: Args): string {
  const where = args.before
    ? `before '${args.before}'`
    : args.after
      ? `after '${args.after}'`
      : 'at end';
  return args.toDocumentId ? `${where} in '${args.toDocumentId}'` : where;
}

/**
 * "; now: after 'Previous', before 'Next'" for the heading at line index `at` ("in 'Parent'" when
 * it is the first child). Deliberately not the ' > ' of heading paths, which reads as nesting.
 */
function neighbours(lines: string[], at: number): string {
  const headings = parseHeadings(lines);
  const i = headings.findIndex((h) => h.index >= at);
  const { level } = headings[i];
  const previous = headings.slice(0, i).filter((h) => h.level <= level);
  const last = previous[previous.length - 1];
  const next = headings.slice(i + 1).find((h) => h.level <= level);
  const where = [
    last && `${last.level < level ? 'in' : 'after'} '${last.text}'`,
    next && `before '${next.text}'`
  ].filter(Boolean);
  return where.length > 0 ? `; now: ${where.join(', ')}` : '';
}

/** Refuses a reordering that would swallow a heading into a fence or merge two */
function assertHeadingsKept(after: string[], ...before: string[][]): void {
  if (headingSignature(after) !== headingSignature(...before)) {
    throw new UserError(
      'refused: this would hide or merge a heading (unclosed code fence, <pre> or comment in a section); close it first'
    );
  }
}

function moveAcrossDocuments(args: Args, s: Section) {
  const { documentId, toDocumentId } = args;
  const from = bodyOf(documentId);
  const to = bodyOf(toDocumentId);
  const { chunk, gap } = cut(from.lines, s);
  const index = insertionIndex(toDocumentId, args);
  const placed = insert(to.lines, index, chunk, gap);
  assertHeadingsKept(placed.lines, to.lines, chunk);
  const copies = headingsIn(from.lines, s).map(() => null);
  const order = reorder(to.lines, headingNumbers(to.lines), index, copies);
  const skip: [number, number] = [placed.at, placed.at + chunk.length];
  const target = relink(to.lines, placed.lines, order, args, skip);
  const source = removal(from.lines, s, args, true);
  try {
    save(toDocumentId, target.lines, to.eol);
    save(documentId, source.lines, from.eol);
  } catch (error) {
    save(toDocumentId, to.lines, to.eol);
    save(documentId, from.lines, from.eol);
    throw error;
  }
  const proof = receipt(
    'move',
    chunk,
    { before: from.lines, after: bodyOf(documentId).lines },
    { before: to.lines, after: bodyOf(toDocumentId).lines }
  );
  return reply(
    `moved ${describe(s)} (${chunk.length} lines) -> ${placement(args)}${neighbours(target.lines, placed.at)}${source.note}${target.note}${proof}`
  );
}

function move(args: Args) {
  const { documentId, toDocumentId } = args;
  const s = resolve(documentId, args.path);
  if (toDocumentId && toDocumentId !== documentId) return moveAcrossDocuments(args, s);
  const index = insertionIndex(documentId, args);
  assertNotInside(documentId, s, args);
  const { lines, eol } = bodyOf(documentId);
  const { chunk, gap } = cut(lines, s);
  const moved = `moved ${describe(s)} (${chunk.length} lines) -> ${placement(args)}`;
  const end = Math.min(s.end, lines.length);
  if (index === s.start - 1 || index === end) {
    return reply(`${moved}${neighbours(lines, s.start - 1)}`);
  }
  const rest = without(lines, s, true);
  // Past the section, shift by what `without` really did (it may add a blank before a setext)
  const adjusted = index > end ? Math.min(index + rest.length - lines.length, rest.length) : index;
  const block = headingsIn(lines, s);
  const others = headingNumbers(lines).filter((i) => !block.includes(i));
  const order = reorder(lines, others, index, block);
  const placed = insert(rest, adjusted, chunk, gap);
  assertHeadingsKept(placed.lines, lines);
  const result = relink(lines, placed.lines, order, args);
  save(documentId, result.lines, eol);
  const proof = receipt('move', chunk, { before: lines, after: bodyOf(documentId).lines });
  return reply(`${moved}${neighbours(result.lines, placed.at)}${result.note}${proof}`);
}

/** Drops '## ' markers a caller typed in front of a title. */
const cleanTitle = (title: string) => title.replace(/^\s{0,3}#{1,6}\s+/, '');

/** Heading lines with a new title; setext keeps its underline unless the title cannot be setext text. */
function retitledHeading(lines: string[], s: Section, newTitle: string): string[] {
  const eol = lines[s.start - 1].endsWith('\r') ? '\r' : '';
  const setext = [newTitle + eol, lines[s.headingEnd - 1]];
  const [parsed] = parseHeadings(setext);
  if (s.headingEnd > s.start && parsed?.index === 0 && parsed.endIndex === 1) return setext;
  const indent = /^ {0,3}(?=#)/.exec(lines[s.start - 1])?.[0] ?? '';
  // A trailing ' #' would be read as a closing sequence, so add a real one
  const closing = /\s#+\s*$/.test(newTitle) ? ' #' : '';
  return [`${indent}${'#'.repeat(s.level)} ${newTitle}${closing}${eol}`];
}

const parentOf = (toc: Heading[], index: number) =>
  toc
    .slice(0, index)
    .map((h) => h.level < toc[index].level)
    .lastIndexOf(true);

/** A same-titled sibling would leave both sections unaddressable by path. */
function assertUniqueSibling(lines: string[], at: number) {
  const toc = parseHeadings(lines).map((h) => ({ ...h, line: h.index, endLine: h.endIndex }));
  const added = toc.findIndex((h) => h.index === at);
  const clash = toc.some(
    (h, i) =>
      i !== added &&
      norm(h.text) === norm(toc[added].text) &&
      parentOf(toc, i) === parentOf(toc, added)
  );
  if (clash) throw new UserError(`a sibling heading '${toc[added].text}' already exists`);
}

function duplicate(args: Args) {
  const { documentId, toDocumentId } = args;
  const s = resolve(documentId, args.path);
  const source = bodyOf(documentId);
  const { chunk, gap } = cut(source.lines, s);
  const title = args.newTitle && cleanTitle(args.newTitle);
  if (title) {
    const headingLines = s.headingEnd - s.start + 1;
    chunk.splice(0, headingLines, ...retitledHeading(source.lines, s, title));
  }
  const target = toDocumentId ?? documentId;
  const sameDoc = target === documentId;
  if (sameDoc && !title) {
    throw new UserError('duplicate within the same document requires newTitle');
  }
  const anywhere = args.before || args.after || args.atEnd;
  const place = anywhere ? args : sameDoc ? { after: args.path } : { atEnd: true };
  const index = insertionIndex(target, place);
  const { lines, eol } = bodyOf(target);
  const placed = insert(lines, index, chunk, gap);
  if (title) assertUniqueSibling(placed.lines, placed.at);
  const copies = headingsIn(source.lines, s).map(() => null);
  const order = reorder(lines, headingNumbers(lines), index, copies);
  const skip: [number, number] | undefined = sameDoc
    ? undefined
    : [placed.at, placed.at + chunk.length];
  const result = relink(lines, placed.lines, order, args, skip);
  const lineCount = tiptapClient.getLineCount(target);
  save(target, result.lines, eol);
  // In the same document the count includes the separator, matching the footer's line delta
  const added = sameDoc ? tiptapClient.getLineCount(target) - lineCount : chunk.length;
  const counted = `${added} lines${added > chunk.length ? ' incl. blank lines' : ''}`;
  const range = `L${placed.at + 1}-${placed.at + chunk.length}`;
  const here = { before: lines, after: bodyOf(target).lines };
  const proof = sameDoc
    ? receipt('copy', chunk, here)
    : receipt('copy', chunk, { before: source.lines, after: bodyOf(documentId).lines }, here);
  return reply(
    `duplicated ${describe(s)} (${counted}) -> ${sameDoc ? '' : `'${target}' `}${range}${result.note}${proof}`
  );
}

function swap(args: Args) {
  const { documentId } = args;
  const a = resolve(documentId, args.path);
  const b = resolve(documentId, args.with);
  const [first, second] = a.start < b.start ? [a, b] : [b, a];
  if (first.end >= second.start) throw new UserError('cannot swap nested or identical sections');
  const { lines, eol } = bodyOf(documentId);
  const one = trimBlankEnd(lines.slice(first.start - 1, first.end));
  const two = trimBlankEnd(lines.slice(second.start - 1, second.end));
  // Only the section contents trade places; every blank run stays where it is
  const swapped = spaced(
    lines.slice(0, first.start - 1),
    two,
    lines.slice(first.start - 1 + one.length, second.start - 1),
    one,
    lines.slice(second.start - 1 + two.length)
  );
  const x = headingsIn(lines, first);
  const y = headingsIn(lines, second);
  const all = headingNumbers(lines);
  const order = [
    ...all.slice(0, x[0]),
    ...y,
    ...all.slice(x[0] + x.length, y[0]),
    ...x,
    ...all.slice(y[0] + y.length)
  ];
  assertHeadingsKept(swapped, lines);
  const result = relink(lines, swapped, order, args);
  save(documentId, result.lines, eol);
  return reply(`swapped ${describe(a)} and ${describe(b)}${result.note}`);
}

/** `](#slug)`, optionally `<#slug>` and a quoted title; groups: '<', slug, the rest. */
const ANCHOR_LINK = /\]\((<?)#([^)\s>]*)(>?(?:\s+(?:"[^"]*"|'[^']*'))?\s*)\)/g;
const REF_DEFINITION = /^(\s{0,3}\[[^\]]+\]:\s*)#(\S+)/;

function rewriteLine(line: string, renames: Map<string, string>, hit: () => void): string {
  const swap = (m: string, slug: string, make: (s: string) => string): string => {
    const next = renames.get(slug);
    if (next === undefined) return m;
    hit();
    return make(next);
  };
  const def = REF_DEFINITION.exec(line);
  if (def) return swap(line, def[2], (n) => line.replace(REF_DEFINITION, `$1#${n}`));
  const parts = line.split(/((`+)[\s\S]*?\2)/);
  return parts
    .map((part, i) =>
      i % 3 === 0
        ? part.replace(ANCHOR_LINK, (m, open: string, slug: string, tail: string) =>
            swap(m, slug, (n) => `](${open}#${n}${tail})`)
          )
        : i % 3 === 1
          ? part
          : ''
    )
    .join('');
}

/** `skip` is a [from, to) line range whose links belong to another document. */
function rewriteLinks(
  lines: string[],
  renames: Map<string, string>,
  [from, to]: [number, number] = [0, 0]
): [string[], number] {
  let count = 0;
  const literal = literalFlags(lines);
  const out = lines.map((line, i) =>
    literal[i] || (i >= from && i < to) ? line : rewriteLine(line, renames, () => count++)
  );
  return [out, count];
}

/**
 * How many links outside code still name the anchor, also in forms that are not rewritten: HTML
 * href, another letter case, percent-encoded
 */
function linksTo(lines: string[], slug: string): number {
  const forms = [slug, encodeURIComponent(slug)]
    .map((s) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'))
    .join('|');
  const link = new RegExp(
    `(?:\\]\\(<?|\\]:\\s*<?|href=["']?)#(?:${forms})(?![\\p{L}\\p{M}\\p{N}_%-])`,
    'giu'
  );
  const literal = literalFlags(lines);
  return lines.reduce(
    (n, line, i) =>
      n + (literal[i] ? 0 : (line.replace(/(`+)[\s\S]*?\1/g, '').match(link) ?? []).length),
    0
  );
}

/** What a rename says about links that still name the old anchor */
function oldAnchorNote(lines: string[], slug: string | undefined, slugsNow: string[]): string {
  if (!slug) return '';
  // another heading of the same title moved up to this anchor: links to it are right
  if (slugsNow.includes(slug)) return `; #${slug} now names another heading`;
  const left = linksTo(lines, slug);
  return left > 0 ? `; ${left} link(s) to #${slug} remain` : '';
}

function rename(args: Args) {
  const { documentId } = args;
  if (/[\r\n]/.test(args.newTitle)) throw new UserError('newTitle must be a single line');
  const newTitle = cleanTitle(args.newTitle);
  const s = resolve(documentId, args.path);
  const { lines, eol } = bodyOf(documentId);
  const headings = parseHeadings(lines);
  const target = headings.findIndex((h) => h.index === s.start - 1);
  const before = slugs(headings.map((h) => h.text));
  const renamed = [
    ...lines.slice(0, s.start - 1),
    ...retitledHeading(lines, s, newTitle),
    ...lines.slice(s.headingEnd)
  ];
  const after = slugs(headings.map((h, i) => (i === target ? newTitle : h.text)));
  let links = 0;
  let result = renamed;
  if (args.fixLinks !== false) {
    const map = new Map<string, string>();
    before.forEach((slug, i) => slug !== after[i] && map.set(slug, after[i]));
    [result, links] = rewriteLinks(renamed, map);
  }
  save(documentId, result, eol);
  const moved = before[target] === after[target] ? undefined : before[target];
  const stale = oldAnchorNote(result, moved, after);
  return reply(`renamed '${s.heading}' -> '${newTitle}' (${links} links updated)${stale}`);
}

/** Appends `next` with at least one blank line between, leaving both texts as they are. */
function appendText(text: string, next: string): string {
  if (next === '') return text;
  if (text === '') return next;
  const newlines = text.length - text.replace(/\n+$/, '').length;
  return text + '\n'.repeat(Math.max(0, 2 - newlines)) + next;
}

function concat(args: Args) {
  const textOf = (id: string) => tiptapClient.getContent(id, 'text');
  const target = textOf(args.documentId);
  let result = args.fromDocumentIds.map(textOf).reduce(appendText, target);
  if (target.endsWith('\n') && !result.endsWith('\n')) result += '\n';
  tiptapClient.setLines(args.documentId, result);
  return reply(`appended ${args.fromDocumentIds.length} document(s) to '${args.documentId}'`);
}

function assertCanCreate(ids: string[]) {
  const existing = new Set(tiptapClient.listDocuments());
  const taken = ids.filter((id) => existing.has(id));
  if (taken.length > 0) throw new UserError(`document id(s) already exist: ${taken.join(', ')}`);
  const maxDocs = Number(process.env.TIPTAP_MAX_DOCUMENTS) || 50;
  if (existing.size + ids.length > maxDocs) {
    throw new UserError(`splitting would exceed the document limit (${maxDocs})`);
  }
}

/** 'L1-2, L7' for the non-blank lines from `from` on that are in none of the parts. */
function uncovered(lines: string[], from: number, covered: Set<number>): string {
  const ranges: [number, number][] = [];
  lines.forEach((line, i) => {
    if (i < from || covered.has(i) || isBlank(line)) return;
    const last = ranges[ranges.length - 1];
    if (last && lines.slice(last[1], i).every((l, k) => !covered.has(last[1] + k))) last[1] = i + 1;
    else ranges.push([i + 1, i + 1]);
  });
  return ranges.map(([a, b]) => (a === b ? `L${a}` : `L${a}-${b}`)).join(', ');
}

/** Document ids of the parts: numbered, or the file names that the `toFiles` pattern gives */
function partIds(args: Args, starts: Heading[]): string[] {
  const { toFiles } = args;
  if (toFiles == null) {
    return starts.map((_, n) => `${args.idPrefix ?? args.documentId}-${n + 1}`);
  }
  if (args.idPrefix != null) throw new UserError('pass idPrefix or toFiles, not both');
  if (!/\{(n|slug)\}/.test(toFiles)) {
    throw new UserError("toFiles needs {n} or {slug}, e.g. 'part-{n}.md'");
  }
  const names = slugs(starts.map((h) => h.text));
  return starts.map((_, n) =>
    toFiles.replace(/\{(n|slug)\}/g, (_m, key) => (key === 'slug' && names[n]) || String(n + 1))
  );
}

function splitByHeading(args: Args) {
  const { documentId } = args;
  const lines = linesOf(documentId);
  const toc = tiptapClient.getTableOfContents(documentId);
  const level = args.level ?? (toc.length > 0 ? Math.min(...toc.map((h) => h.level)) : 1);
  const starts = toc.filter((h) => h.level === level);
  if (starts.length === 0) throw new UserError(`no level-${level} headings in '${documentId}'`);
  const ids = partIds(args, starts);
  assertCanCreate(ids);
  const parts: string[] = [];
  const created: string[] = [];
  const covered = new Set<number>();
  try {
    starts.forEach((h, n) => {
      const next = toc.slice(toc.indexOf(h) + 1).find((x) => x.level <= level);
      const end = next ? next.line - 1 : lines.length;
      for (let i = h.line - 1; i < end; i++) covered.add(i);
      const part = lines.slice(h.line - 1, end);
      if (args.toFiles) {
        parts.push(`${trimBlankEnd(part).join('\n')}\n`);
        return;
      }
      tiptapClient.createDocument(ids[n], part.join('\n'));
      created.push(ids[n]);
    });
    if (args.toFiles) {
      createFiles(
        documentId,
        parts.map((text, n) => ({ id: ids[n], text }))
      );
      created.push(...ids);
    }
  } catch (error) {
    created.forEach((id) => tiptapClient.deleteDocument(id));
    throw error;
  }
  const skipped = trimBlankEnd(lines.slice(0, starts[0].line - 1)).length;
  const note = skipped > 0 ? `; skipped ${skipped} preamble line(s) before the first heading` : '';
  const missed = uncovered(lines, starts[0].line - 1, covered);
  const rest = missed ? `; not copied: ${missed}` : '';
  const kind = args.toFiles ? 'files' : 'documents';
  const kept = args.toFiles ? `; '${documentId}' is unchanged` : '';
  const names = args.toFiles ? created.map((id, n) => `${id} '${starts[n].text}'`) : created;
  const proof = splitReceipt({ before: lines, after: linesOf(documentId) }, created.map(linesOf));
  return reply(
    `${args.toFiles ? 'saved' : 'created'} ${created.length} ${kind}: ${names.join(', ')}${kept}${note}${rest}${proof}`
  );
}

const OPERATIONS: Record<string, (args: Args) => ReturnType<typeof reply>> = {
  get,
  replace_body: replaceBody,
  delete: remove,
  move,
  duplicate,
  swap,
  rename,
  concat,
  split_by_heading: splitByHeading
};

export const sectionTool = {
  name: 'section',
  description: `Move, swap, copy, delete, rename or replace whole sections of existing file by heading path; split or join files, without sending their text.
Paths: 'Parent > Child', case-insensitive.
move: one of before/after (heading path) or atEnd; with toDocumentId (new file ok) they refer to that doc. duplicate: like move, default after original (else atEnd); newTitle required in same doc, child headings keep titles.
rename: rewrites #anchors too (fixLinks, default true). concat: appends files fromDocumentIds to documentId, blank line between; don't read them. split_by_heading: one file per heading of level (default highest) with toFiles, else documents <idPrefix>-<n>.`,

  inputSchema,
  params: PARAMS,

  handler: async (args: Args) => {
    if (args.operation === 'concat' && args.toDocumentId != null) {
      throw new UserError(
        'section.concat does not use: toDocumentId; documentId is the target and fromDocumentIds are appended to it; nothing applied'
      );
    }
    checkParams('section', args, PARAMS);
    try {
      return OPERATIONS[args.operation](args);
    } catch (error) {
      throw new UserError(`Error in section.${args.operation}: ${errorMessage(error)}`);
    }
  }
};

export { resolve as resolveSection };
