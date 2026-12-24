/**
 * TipTap Editor Client for MCP Server
 * Provides headless text editing capabilities with line/column positioning
 */

import { createHash } from 'node:crypto';
import type { Transaction } from '@tiptap/pm/state';
import { closeHistory } from '@tiptap/pm/history';
import { Plugin, EditorState } from '@tiptap/pm/state';
import { Fragment, Slice, type Node as PMNode } from '@tiptap/pm/model';
import { Mapping, Step, StepMap, StepResult } from '@tiptap/pm/transform';
import { TRANSFORMS, wordBounds, type Transformation } from './text-transforms.js';
import { DocHandle, docToHtml, htmlToDoc, schema } from './headless.js';
import {
  assertInsertLine,
  assertLine,
  assertLines,
  assertReadLines,
  isLine,
  PositionError,
  TipTapError
} from './coords.js';
import log from '../utils/logger.js';
import { slugs, withoutLinks } from '../utils/slug.js';
import {
  fenceContent,
  lineEnding,
  literalFlags,
  maskInlineCode,
  scanLiteral,
  LIST_ITEM,
  THEMATIC_BREAK,
  isListItem
} from './literal.js';
import { convertItems, type ListType } from './lists.js';

export { PositionError, TipTapError };

/** Wrap text as a literal ProseMirror text node so TipTap never parses it as HTML. Empty text yields no content. */
function textNode(text: string): { type: 'text'; text: string } | [] {
  return text ? { type: 'text', text } : [];
}

/** Queue replacement of [from, to) with text on tr, turning each '\n' into a real paragraph split. */
function applyReplace(tr: Transaction, from: number, to: number, text: string): void {
  if (!text.includes('\n')) {
    if (text) tr.insertText(text, from, to);
    else if (to > from) tr.delete(from, to);
    return;
  }
  // Multi-line: one open slice of paragraphs (= splitting at each '\n') in a single step,
  // instead of one split step per line (quadratic on large texts)
  const schema = tr.doc.type.schema;
  const paragraphs = text
    .split('\n')
    .map((part) => schema.nodes.paragraph.create(null, part ? schema.text(part) : null));
  tr.replace(from, to, new Slice(Fragment.from(paragraphs), 1, 1));
}

/** Replace [from, to) with text in one transaction. */
function replaceWithText(editor: DocHandle, from: number, to: number, text: string): void {
  const tr = editor.state.tr;
  applyReplace(tr, from, to, text);
  editor.dispatch(tr);
}

export interface ParsedHeading {
  /** 0-based line index of the heading text */
  index: number;
  /** 0-based last line: the underline of a setext heading, `index` for ATX */
  endIndex: number;
  level: number;
  text: string;
}

/** A link url: no unbalanced parentheses (two nesting levels) */
const LINK_URL = '((?:[^()]|\\((?:[^()]|\\([^()]*\\))*\\))+)';

/** The line without the '\r' of a CRLF ending, for matching only; stored text keeps it. */
const stripCR = (line: string): string => line.replace(/\r$/, '');

const HEADING_PATTERN = /^ {0,3}(#{1,6})\s+(.+)$/;

const SETEXT_UNDERLINE = /^ {0,3}(=+|-+)\s*$/;
const INDENTED_CODE = /^(?: {4}| {0,3}\t)/;
const LINK_DEFINITION = /^ {0,3}\[[^\]]+\]:/;
const TABLE_DELIMITER = /^\s*\|?\s*:?-+:?\s*(\|\s*:?-+:?\s*)*\|?\s*$/;
/** A list opening here; inside a paragraph only a non-empty item, numbered from 1, may */
function opensList(line: string, interrupting: boolean): boolean {
  const [, indent, marker, , rest] = LIST_ITEM.exec(line) ?? [];
  if (marker === undefined || !/^ {0,3}$/.test(indent)) return false;
  return !interrupting || (/^([-*+]|1[.)])$/.test(marker) && !!rest?.trim());
}
const HTML_BLOCK =
  /^ {0,3}<\/?(address|article|aside|blockquote|body|center|dd|details|dialog|div|dl|dt|fieldset|figcaption|figure|footer|form|h[1-6]|head|header|hr|html|iframe|legend|li|link|main|menu|nav|ol|p|pre|script|section|style|summary|table|tbody|td|textarea|tfoot|th|thead|title|tr|track|ul)(\s|\/?>|$)/i;
/** Any other complete tag alone on its line; opens an html block but cannot interrupt a paragraph */
const HTML_TAG_LINE = /^ {0,3}<\/?[a-z][\w-]*(\s[^<>]*)?\/?>\s*$/i;

const isLeafBlock = (line: string): boolean =>
  /^ {0,3}#{1,6}(\s|$)/.test(line) || /^ {0,3}<!--/.test(line) || THEMATIC_BREAK.test(line);

const isTableLine = (line: string, previous: string | undefined): boolean =>
  /^\s*\|/.test(line) ||
  (line.includes('|') && TABLE_DELIMITER.test(line) && !!previous?.includes('|'));

/**
 * Finds the paragraph a setext underline would turn into a heading. Text inside lists,
 * blockquotes, tables and html blocks (up to the next blank line) is never a candidate.
 */
function createParagraphTracker() {
  let start: number | null = null;
  let inList = false;
  let inContainer = false;
  const endParagraph = (): void => {
    start = null;
    inContainer = false;
  };
  const opensContainer = (line: string, previous: string | undefined): boolean => {
    if (opensList(line, start !== null)) return (inList = true);
    if (start === null && HTML_TAG_LINE.test(line)) return true;
    return /^ {0,3}>/.test(line) || HTML_BLOCK.test(line) || isTableLine(line, previous);
  };
  return {
    endParagraph,
    /** 0-based first line of the open paragraph, or null */
    start: () => start,
    feed(line: string, index: number, previous: string | undefined): void {
      if (line.trim() === '' || isLeafBlock(line)) return endParagraph();
      if (inContainer) return;
      if (opensContainer(line, previous)) {
        start = null;
        inContainer = true;
        return;
      }
      if (start !== null || SETEXT_UNDERLINE.test(line)) return;
      if (INDENTED_CODE.test(line) || LINK_DEFINITION.test(line)) return;
      if (inList && /^\s/.test(line)) return;
      inList = false;
      start = index;
    }
  };
}

function parseAtxHeading(line: string, index: number): ParsedHeading | null {
  const match = HEADING_PATTERN.exec(stripCR(line));
  const text = match?.[2].replace(/\s+#+\s*$/, '').trim();
  return match && text ? { index, endIndex: index, level: match[1].length, text } : null;
}

/**
 * ATX (`## Title`) and setext (`Title` over `===`/`---`) headings outside fenced code, front
 * matter and comments. As in CommonMark, a setext heading spans its whole paragraph.
 */
export function parseHeadings(lines: string[]): ParsedHeading[] {
  const headings: ParsedHeading[] = [];
  const literal = literalFlags(lines);
  const paragraph = createParagraphTracker();
  lines.forEach((line, index) => {
    if (literal[index]) return paragraph.endParagraph();
    const atx = parseAtxHeading(line, index);
    const start = paragraph.start();
    const underline = start === null ? null : SETEXT_UNDERLINE.exec(line);
    if (atx) headings.push(atx);
    if (start === null || !underline) return paragraph.feed(line, index, lines[index - 1]);
    const text = lines
      .slice(start, index)
      .map((l) => l.trim())
      .join(' ');
    headings.push({ index: start, endIndex: index, level: underline[1][0] === '=' ? 1 : 2, text });
    paragraph.endParagraph();
  });
  return headings;
}

const isSetext = (h: ParsedHeading): boolean => h.endIndex > h.index;

/** Lines of a setext heading at a new level: the underline is adapted for h1/h2, else it becomes ATX. */
function setextAtLevel(lines: string[], h: ParsedHeading, level: number): string[] {
  const eol = lines[h.endIndex].endsWith('\r') ? '\r' : '';
  if (level > 2) return [`${'#'.repeat(level)} ${h.text}${eol}`];
  const underline = lines[h.endIndex].replace(/[=-]/g, level === 1 ? '=' : '-');
  return [...lines.slice(h.index, h.endIndex), underline];
}

/** The one heading whose text contains `text`; throws when several do, rather than guess. */
function onlyHeadingContaining(headings: ParsedHeading[], text: string): ParsedHeading | undefined {
  const found = headings.filter((h) => h.text.includes(text));
  if (found.length < 2) return found[0];
  const candidates = found.map((h) => `"${h.text}" (line ${h.index + 1})`).join(', ');
  throw new TipTapError(`Heading "${text}" is ambiguous: ${candidates}`);
}

/** Level and text of every heading, order-free: a move must leave this unchanged */
export const headingSignature = (...parts: string[][]): string =>
  JSON.stringify(
    parts.flatMap((lines) => parseHeadings(lines).map((h) => `${h.level} ${h.text}`)).sort()
  );

/** Line count without the empty entry that a final newline leaves after `split('\n')`. */
const contentLineCount = (lines: string[]): number =>
  lines.length > 1 && lines[lines.length - 1] === '' ? lines.length - 1 : lines.length;

const isBlankText = (line: string | undefined) => line !== undefined && line.trim() === '';

const TOC_ENTRY = /^\s*[-*+] \[.*\]\(#[^)]*\)\s*$/;

/** One link per heading (except `skip`), with the anchors section.rename maintains. */
function tocEntries(headings: ParsedHeading[], skip?: ParsedHeading, levels?: number[]): string[] {
  const anchors = slugs(headings.map((h) => h.text));
  const top = levels ? Math.min(...levels) : 1;
  return headings.flatMap((h, i) =>
    h === skip || (levels && !levels.includes(h.level))
      ? []
      : [`${'  '.repeat(h.level - top)}- [${withoutLinks(h.text)}](#${anchors[i]})`]
  );
}

/** Line index after an existing TOC: its heading plus the list of anchor links below it, if any. */
function tocExtent(lines: string[], heading: ParsedHeading): { end: number; hasList: boolean } {
  let first = heading.endIndex + 1;
  while (first < lines.length && lines[first].trim() === '') first++;
  let end = first;
  while (end < lines.length && TOC_ENTRY.test(lines[end])) end++;
  return end > first ? { end, hasList: true } : { end: heading.endIndex + 1, hasList: false };
}

type LifecycleEvent = 'created' | 'deleted';
type LifecycleListener = (event: LifecycleEvent, documentId: string) => void;
const lifecycleListeners: LifecycleListener[] = [];

/** Subscribe to document create/delete (cleanup emits 'deleted' for every document). */
export function onDocumentLifecycle(listener: LifecycleListener): void {
  lifecycleListeners.push(listener);
}

function emitLifecycle(event: LifecycleEvent, documentId: string): void {
  lifecycleListeners.forEach((listener) => listener(event, documentId));
}

/**
 * Plain text -> ProseMirror JSON: one paragraph per '\n'-separated line, each holding the exact
 * line as a single text node. Bypasses HTML parsing, so indentation, runs of spaces, tabs and
 * trailing spaces survive byte-exact.
 */
function textToDoc(text: string): PMNode {
  return schema.nodeFromJSON({
    type: 'doc',
    content: text
      .split('\n')
      .map((line) => ({ type: 'paragraph', content: [textNode(line)].flat() }))
  });
}

export interface HeadingNode {
  line: number;
  level: number;
  text: string;
  children: HeadingNode[];
}

export interface Position {
  line: number;
  column: number;
}

export interface Range {
  from: Position;
  to: Position;
}

export type RangeLevel = 'word' | 'sentence' | 'paragraph';

export interface TextSelection {
  range: Range;
  text: string;
}

/** The one line model: a top-level paragraph or non-empty heading is one line; nothing else is */
const isLineNode = (node: PMNode): boolean =>
  node.type.name === 'paragraph' || (node.type.name === 'heading' && node.childCount > 0);

const STYLE_MARKERS: Record<string, string> = { bold: '**', italic: '*', strike: '~~', code: '`' };

const STYLE_SPANS: Record<string, RegExp> = {
  '**': /\*\*(?!\s).+?\*\*/g,
  '*': /(?<!\*)\*(?![*\s])[^*]+\*(?!\*)/g,
  '~~': /~~(?!\s).+?~~/g,
  '`': /`[^`]*`/g
};

function headingLevel(format: string): number {
  const match = /^h([1-6])$/.exec(format.toLowerCase());
  return match ? Number(match[1]) : 0;
}

/** The line as a `level` heading; indent and everything after the old markers stay as they are. */
function withHeadingLevel(lineText: string, level: number): string {
  const marker = /^( {0,3})#+(?=\s)/.exec(lineText);
  const hashes = '#'.repeat(level);
  if (!marker) return `${hashes} ${lineText}`;
  return marker[1] + hashes + lineText.slice(marker[0].length);
}

/** Edit replacing a whole line with `level` heading markers + its text (existing markers dropped). */
function headingEdit(
  lineText: string,
  line: number,
  level: number
): { range: Range; text: string } {
  return {
    range: { from: { line, column: 1 }, to: { line, column: lineText.length + 1 } },
    text: withHeadingLevel(lineText, level)
  };
}

/** One edit per heading on `lineNumbers` (1-based), replacing a setext heading as a whole. */
function headingEdits(
  lines: string[],
  lineNumbers: number[],
  level: number
): Array<{ range: Range; text: string }> {
  const setext = parseHeadings(lines).filter(isSetext);
  const edits = new Map<number, { range: Range; text: string }>();
  for (const line of lineNumbers) {
    const h = setext.find((s) => line - 1 >= s.index && line - 1 <= s.endIndex);
    if (!h) {
      edits.set(line, headingEdit(lines[line - 1], line, level));
      continue;
    }
    const to = { line: h.endIndex + 1, column: lines[h.endIndex].length + 1 };
    edits.set(h.index + 1, {
      range: { from: { line: h.index + 1, column: 1 }, to },
      text: setextAtLevel(lines, h, level).join('\n')
    });
  }
  return [...edits.values()];
}

/** True when `marker` wraps [start, end) of `s` exactly (italic `*` never matches a bold `**`). */
function hasMarkerAround(s: string, start: number, end: number, marker: string): boolean {
  const n = marker.length;
  if (start < n || end + n > s.length) return false;
  if (s.slice(start - n, start) !== marker || s.slice(end, end + n) !== marker) return false;
  if (marker !== '*') return true;
  const bolder = (s[start - 2] === '*') !== (s[end + 1] === '*');
  return !bolder && !(s[start - 2] === '*' && s[start - 3] !== '*');
}

/**
 * Toggle a markdown style on columns [fromCol, toCol) of one line: unwrap when the selection
 * already sits inside (or includes) the markers, otherwise wrap it.
 */
function styleEdit(
  lineText: string,
  line: number,
  fromCol: number,
  toCol: number,
  format: string
): { range: Range; text: string } {
  const marker = STYLE_MARKERS[format.toLowerCase()];
  if (!marker) throw new TipTapError(`Unknown format: ${format}`);
  if (toCol <= fromCol) throw new TipTapError(`Cannot apply ${format} to an empty range`);
  const start = fromCol - 1;
  const end = toCol - 1;
  const n = marker.length;
  const at = (s: number, e: number): Range => ({
    from: { line, column: s + 1 },
    to: { line, column: e + 1 }
  });
  if (hasMarkerAround(lineText, start, end, marker)) {
    return { range: at(start - n, end + n), text: lineText.slice(start, end) };
  }
  const inner = lineText.slice(start, end);
  if (end - start > 2 * n && hasMarkerAround(lineText, start + n, end - n, marker)) {
    return { range: at(start, end), text: inner.slice(n, -n) };
  }
  return { range: at(start, end), text: marker + inner + marker };
}

/** Simple guess from the first line of a code block; '' when unsure */
function detectLanguage(code: string): string {
  const has = (...words: string[]) => words.some((word) => code.includes(word));
  if (has('function', 'const ', 'let ')) return 'javascript';
  if (has('def ', 'import ')) return 'python';
  if (has('interface ', ': string', ': number')) return 'typescript';
  return '';
}

/** True when columns [fromCol, toCol) of a line already have the style `marker`. */
function isStyled(lineText: string, fromCol: number, toCol: number, marker: string): boolean {
  const [start, end, n] = [fromCol - 1, toCol - 1, marker.length];
  if (hasMarkerAround(lineText, start, end, marker)) return true;
  if (end - start > 2 * n && hasMarkerAround(lineText, start + n, end - n, marker)) return true;
  const masked = marker === '`' ? lineText : maskInlineCode(lineText);
  return [...masked.matchAll(STYLE_SPANS[marker])].some(
    (span) => start >= span.index + n && end <= span.index + span[0].length - n
  );
}

/** True when the range lies inside an inline code span, where markdown is literal text. */
function isInInlineCode(lineText: string, fromCol: number, toCol: number): boolean {
  const masked = maskInlineCode(lineText);
  return [...masked.matchAll(STYLE_SPANS['`'])].some(
    (span) => fromCol - 1 > span.index && toCol - 1 < span.index + span[0].length
  );
}

/** Map for a step that replaced the whole doc (setContent): shrink it to the really changed span */
function diffStepMap(before: PMNode, after: PMNode): StepMap {
  const start = before.content.findDiffStart(after.content);
  const end = before.content.findDiffEnd(after.content);
  if (start === null || !end) return StepMap.empty;
  const overlap = Math.max(0, start - Math.min(end.a, end.b));
  return new StepMap([start, end.a + overlap - start, end.b + overlap - start]);
}

function replacesWholeDoc(map: StepMap, before: PMNode): boolean {
  const r = (map as unknown as { ranges: number[] }).ranges;
  return before.content.size > 0 && r.length === 3 && r[0] === 0 && r[1] === before.content.size;
}

function recordStepMaps(maps: Mapping, tr: Transaction): void {
  tr.steps.forEach((step, i) => {
    const before = tr.docs[i];
    const map = step.getMap();
    maps.appendMap(
      replacesWholeDoc(map, before) ? diffStepMap(before, tr.docs[i + 1] ?? tr.doc) : map
    );
  });
}

/** Start-of-content position of 1-based `line` in `doc` (offset past the node opening) */
function lineStartPos(doc: PMNode, line: number): number | null {
  let current = 0;
  let found: number | null = null;
  doc.forEach((node, offset) => {
    if (!isLineNode(node)) return;
    current += 1;
    if (current === line) found = offset + 1;
  });
  return found;
}

/** Line count using the same model as getContent('text'): one line per top-level paragraph/heading */
function countLines(doc: Transaction['doc']): number {
  let n = 0;
  doc.forEach((node) => {
    if (isLineNode(node)) n += 1;
  });
  return Math.max(1, n);
}

const NON_LINE_SPAN = 'span a list, code block or other non-line block; edit each side separately';

/** A range edit must not take the blocks between its lines with it */
function assertLineSpan(doc: PMNode, ranges: Array<{ from: number; to: number }>): void {
  const others: Array<{ start: number; end: number }> = [];
  doc.forEach((node, offset) => {
    if (!isLineNode(node)) others.push({ start: offset, end: offset + node.nodeSize });
  });
  if (others.length === 0) return;
  for (const { from, to } of ranges) {
    if (others.some((block) => block.start < to && block.end > from)) {
      const lines = `${lineAt(doc, from)}-${lineAt(doc, to)}`;
      throw new PositionError(`Lines ${lines} ${NON_LINE_SPAN}`);
    }
  }
}

/** Top-level nodes that are lines of getContent('text'), with their positions */
function lineNodes(doc: PMNode): Array<{ node: PMNode; offset: number; index: number }> {
  const lines: Array<{ node: PMNode; offset: number; index: number }> = [];
  doc.forEach((node, offset, index) => {
    if (isLineNode(node)) lines.push({ node, offset, index });
  });
  return lines;
}

function paragraphsFor(lines: string[]): PMNode[] {
  return lines.map((text) => schema.nodes.paragraph.create(null, text ? schema.text(text) : null));
}

/** Entries containing '\n' become several lines ('\r' stays, as in CRLF documents) */
function splitLines(lines: string[]): string[] {
  return lines.flatMap((line) => line.split('\n'));
}

/** The differing middle of one line, so its node type and surrounding marks are kept */
function lineSplice(node: PMNode, text: string): Splice {
  const old = node.textContent;
  // hard breaks: text offsets do not match document positions
  if (old.length !== node.content.size) return { from: 0, to: node.content.size, text };
  const limit = Math.min(old.length, text.length);
  let head = 0;
  while (head < limit && old[head] === text[head]) head++;
  let tail = 0;
  while (tail < limit - head && old[old.length - 1 - tail] === text[text.length - 1 - tail]) tail++;
  return { from: head, to: old.length - tail, text: text.slice(head, -tail || undefined) };
}

/** Change only the differing middle of one line */
function rewriteLine(tr: Transaction, offset: number, node: PMNode, text: string): void {
  if (node.textContent === text) return;
  const { from, to, text: middle } = lineSplice(node, text);
  applyReplace(tr, offset + 1 + from, offset + 1 + to, middle);
}

/** True when nothing of the original line node at `offset` survives the mapping */
function isLineDeleted(maps: Mapping, node: PMNode, offset: number): boolean {
  const end = offset + node.nodeSize;
  return (
    maps.mapResult(offset, 1).deletedAfter &&
    maps.mapResult(end, -1).deletedBefore &&
    maps.map(offset + 1, 1) >= maps.map(end - 1, -1)
  );
}

/** 1-based line of a position under the getContent('text') line model */
function lineAt(doc: Transaction['doc'], pos: number): number {
  let line = 0;
  doc.forEach((node, offset) => {
    if (isLineNode(node) && offset <= pos) line += 1;
  });
  return Math.max(1, line);
}

interface Gap {
  at: number;
  removed: number;
  added: string[];
}

/** Index pairs of the lines found exactly once on both sides, longest run in the same order */
function uniqueAnchors(a: string[], b: string[]): Array<[number, number]> {
  const seen = new Map<string, { a: number; b: number }>();
  a.forEach((line, i) => seen.set(line, { a: seen.has(line) ? -1 : i, b: -2 }));
  b.forEach((line, j) => {
    const found = seen.get(line);
    if (found) found.b = found.b === -2 ? j : -1;
  });
  const pairs: Array<[number, number]> = [];
  for (const { a: i, b: j } of seen.values()) if (i >= 0 && j >= 0) pairs.push([i, j]);
  pairs.sort((x, y) => x[0] - y[0]);
  // longest increasing subsequence of the b indexes
  const tails: number[] = [];
  const previous: number[] = [];
  pairs.forEach(([, j], n) => {
    let low = 0;
    let high = tails.length;
    while (low < high) {
      const mid = (low + high) >> 1;
      if (pairs[tails[mid]][1] < j) low = mid + 1;
      else high = mid;
    }
    previous[n] = low > 0 ? tails[low - 1] : -1;
    tails[low] = n;
  });
  const out: Array<[number, number]> = [];
  for (let n = tails[tails.length - 1] ?? -1; n >= 0; n = previous[n]) out.push(pairs[n]);
  return out.reverse();
}

/** Appends the runs that turn `a` into `b` (both without common ends) by a longest common subsequence */
function lcsGaps(a: string[], b: string[], offset: number, gaps: Gap[]): void {
  const [n, m] = [a.length, b.length];
  const width = m + 1;
  const lcs = new Uint32Array((n + 1) * width);
  for (let i = n - 1; i >= 0; i--) {
    for (let j = m - 1; j >= 0; j--) {
      lcs[i * width + j] =
        a[i] === b[j]
          ? lcs[(i + 1) * width + j + 1] + 1
          : Math.max(lcs[(i + 1) * width + j], lcs[i * width + j + 1]);
    }
  }
  let gap: Gap | null = null;
  let i = 0;
  let j = 0;
  while (i < n || j < m) {
    if (i < n && j < m && a[i] === b[j]) {
      gap = null;
      i++;
      j++;
      continue;
    }
    if (!gap) gaps.push((gap = { at: offset + i, removed: 0, added: [] }));
    if (i >= n || (j < m && lcs[i * width + j + 1] > lcs[(i + 1) * width + j])) {
      gap.added.push(b[j++]);
    } else {
      gap.removed++;
      i++;
    }
  }
}

/** Runs of `before` lines (index, count) and what replaces each, in order */
function lineGaps(before: string[], after: string[], offset = 0, gaps: Gap[] = []): Gap[] {
  let start = 0;
  let endA = before.length;
  let endB = after.length;
  while (start < endA && start < endB && before[start] === after[start]) start++;
  while (endA > start && endB > start && before[endA - 1] === after[endB - 1]) {
    endA--;
    endB--;
  }
  if (start === endA && start === endB) return gaps;
  const a = before.slice(start, endA);
  const b = after.slice(start, endB);
  // ponytail: same LCS cap as changedLines; above it, split at the lines unique to both sides
  if (a.length * b.length <= 4_000_000) {
    lcsGaps(a, b, offset + start, gaps);
    return gaps;
  }
  const anchors = uniqueAnchors(a, b);
  if (anchors.length === 0) {
    gaps.push({ at: offset + start, removed: a.length, added: b });
    return gaps;
  }
  let [i, j] = [0, 0];
  for (const [x, y] of [...anchors, [a.length, b.length]]) {
    lineGaps(a.slice(i, x), b.slice(j, y), offset + start + i, gaps);
    [i, j] = [x + 1, y + 1];
  }
  return gaps;
}

/** 1-based lines of `after` that differ from `before`; a deletion marks the line now in its place */
function changedLines(before: string[], after: string[]): number[] {
  let start = 0;
  let endA = before.length;
  let endB = after.length;
  while (start < endA && start < endB && before[start] === after[start]) start++;
  while (endA > start && endB > start && before[endA - 1] === after[endB - 1]) {
    endA--;
    endB--;
  }
  const n = endA - start;
  const m = endB - start;
  if (n === 0 && m === 0) return [];
  const at = (j: number) => Math.min(start + j + 1, after.length);
  // ponytail: LCS table capped; a larger middle is reported whole
  if (n * m > 4_000_000) return Array.from({ length: m || 1 }, (_, j) => at(j));
  const width = m + 1;
  const lcs = new Uint32Array((n + 1) * width);
  for (let i = n - 1; i >= 0; i--) {
    for (let j = m - 1; j >= 0; j--) {
      lcs[i * width + j] =
        before[start + i] === after[start + j]
          ? lcs[(i + 1) * width + j + 1] + 1
          : Math.max(lcs[(i + 1) * width + j], lcs[i * width + j + 1]);
    }
  }
  const out = new Set<number>();
  let i = 0;
  let j = 0;
  while (i < n || j < m) {
    if (i < n && j < m && before[start + i] === after[start + j]) {
      i++;
      j++;
    } else if (j >= m || (i < n && lcs[(i + 1) * width + j] >= lcs[i * width + j + 1])) {
      out.add(at(j));
      i++;
    } else {
      out.add(at(j));
      j++;
    }
  }
  return [...out];
}

/** Above this many single-line edits, rewrite the affected blocks in one step */
const BATCH_EDIT_THRESHOLD = 200;
/** Above this many runs of changed lines, one step: each step rebuilds the document */
const LINE_RUN_THRESHOLD = 50;

/** StepMap triples (start, oldSize, newSize) in old-document positions; adjacent changes merge */
function addRange(ranges: number[], start: number, oldSize: number, newSize: number): void {
  const last = ranges.length - 3;
  if (last >= 0 && ranges[last] + ranges[last + 1] === start) {
    ranges[last + 1] += oldSize;
    ranges[last + 2] += newSize;
  } else ranges.push(start, oldSize, newSize);
}

/**
 * Many changes as ONE step: the span is replaced once (a step per line copies the block list every
 * time, which is quadratic), while the step map still lists each change, so positions between them
 * map as if they had been edited one by one.
 */
class BatchStep extends Step {
  constructor(
    private readonly from: number,
    private readonly to: number,
    private readonly slice: Slice,
    private readonly ranges: number[]
  ) {
    super();
  }

  apply(doc: PMNode): StepResult {
    return StepResult.fromReplace(doc, this.from, this.to, this.slice);
  }

  getMap(): StepMap {
    return new StepMap(this.ranges);
  }

  invert(doc: PMNode): BatchStep {
    const inverse: number[] = [];
    let shift = 0;
    for (let i = 0; i < this.ranges.length; i += 3) {
      const [start, oldSize, newSize] = this.ranges.slice(i, i + 3);
      inverse.push(start + shift, newSize, oldSize);
      shift += newSize - oldSize;
    }
    const slice = doc.slice(this.from, this.to);
    return new BatchStep(this.from, this.from + this.slice.size, slice, inverse);
  }

  /** Only history rebasing (collaboration, unused here) maps steps: drop rather than guess */
  map(): null {
    return null;
  }

  toJSON(): { stepType: string } {
    return { stepType: 'batch' };
  }
}

/** A replacement inside one block, in offsets of its content */
interface Splice {
  from: number;
  to: number;
  text: string;
}

/** `node` with non-overlapping, ordered splices applied, with the marks insertText would give */
function spliceNode(node: PMNode, splices: Splice[]): PMNode {
  let content = Fragment.empty;
  let done = 0;
  for (const { from, to, text } of splices) {
    content = content.append(node.content.cut(done, from));
    if (text) {
      // resolved within the block: doc.resolve is linear in the block count
      const $from = node.resolve(from);
      const marks = to === from ? $from.marks() : $from.marksAcross(node.resolve(to));
      content = content.append(Fragment.from(schema.text(text, marks ?? [])));
    }
    done = to;
  }
  return node.copy(content.append(node.content.cut(done)));
}

/** A new node for the top-level block at `offset`, or null to delete it */
interface BlockChange {
  offset: number;
  node: PMNode;
  next: PMNode | PMNode[] | null;
  /** StepMap triples of this change */
  ranges: number[];
}

/** Queue ordered block changes on tr as one step; the blocks between them are kept as they are */
function applyBlocks(tr: Transaction, changes: BlockChange[]): void {
  if (changes.length === 0) return;
  const from = changes[0].offset;
  const last = changes[changes.length - 1];
  const to = last.offset + last.node.nodeSize;
  const blocks: PMNode[] = [];
  const ranges: number[] = [];
  let k = 0;
  tr.doc.forEach((node, offset) => {
    if (offset < from || offset >= to) return;
    const change = changes[k]?.offset === offset ? changes[k++] : undefined;
    const next = change ? change.next : node;
    if (Array.isArray(next)) for (const added of next) blocks.push(added);
    else if (next) blocks.push(next);
    for (let i = 0; i < (change?.ranges.length ?? 0); i += 3) {
      addRange(ranges, change!.ranges[i], change!.ranges[i + 1], change!.ranges[i + 2]);
    }
  });
  tr.step(new BatchStep(from, to, new Slice(Fragment.from(blocks), 0, 0), ranges));
}

/** One patched line: `inserts` go before it; `text` rewrites it, null deletes it, undefined keeps it */
function patchedLine(
  node: PMNode,
  offset: number,
  inserts: string[],
  text: string | null | undefined
): BlockChange[] {
  const added = paragraphsFor(splitLines(inserts));
  const size = (nodes: PMNode[]) => nodes.reduce((sum, n) => sum + n.nodeSize, 0);
  if (text === undefined) {
    return [{ offset, node, next: [...added, node], ranges: [offset, 0, size(added)] }];
  }
  const texts = text === null ? [] : splitLines([text]);
  if (inserts.length === 0 && texts.length === 1) {
    if (node.textContent === texts[0]) return [];
    const splice = lineSplice(node, texts[0]);
    const ranges = [offset + 1 + splice.from, splice.to - splice.from, splice.text.length];
    return [{ offset, node, next: spliceNode(node, [splice]), ranges }];
  }
  const next = added.concat(paragraphsFor(texts));
  return [{ offset, node, next, ranges: [offset, node.nodeSize, size(next)] }];
}

/**
 * Queue the changes that turn the lines of tr.doc into `after`: one step per run of changed lines,
 * so history holds only what changed (one step in all for very many runs, which would be quadratic).
 * A line that only moved is put back as the node it was, so it is shared, not copied.
 */
function queueLines(tr: Transaction, after: string[]): void {
  const doc = tr.doc;
  const nodes = lineNodes(doc);
  const before = nodes.map((l) => l.node.textContent);
  const gaps = lineGaps(before, after);
  const removed = new Map<string, PMNode[]>();
  for (const gap of gaps) {
    for (let i = gap.at; i < gap.at + gap.removed; i++) {
      if (nodes[i].node.type.name !== 'paragraph') continue;
      const same = removed.get(before[i]);
      if (same) same.push(nodes[i].node);
      else removed.set(before[i], [nodes[i].node]);
    }
  }
  const taken = new Map<string, number>();
  const moved = (text: string): PMNode | undefined => {
    const n = taken.get(text) ?? 0;
    taken.set(text, n + 1);
    return removed.get(text)?.[n];
  };
  const changes = gaps.map((gap) => gapChanges(doc, nodes, gap, moved));
  if (gaps.length > LINE_RUN_THRESHOLD) return applyBlocks(tr, changes.flat());
  // bottom-up, so earlier offsets stay valid
  for (const run of changes.reverse()) applyBlocks(tr, run);
}

/** A line node made to read `text` (null: deleted) */
function changedLine(
  node: PMNode,
  offset: number,
  text: string | undefined,
  moved: (text: string) => PMNode | undefined
): BlockChange {
  if (text === undefined) {
    return { offset, node, next: null, ranges: [offset, node.nodeSize, 0] };
  }
  // an emptied heading would stop being a line
  const emptied = !text && node.type.name === 'heading';
  const whole = moved(text) ?? (emptied ? paragraphsFor([''])[0] : undefined);
  if (whole) {
    return { offset, node, next: whole, ranges: [offset, node.nodeSize, whole.nodeSize] };
  }
  const splice = lineSplice(node, text);
  const ranges = [offset + 1 + splice.from, splice.to - splice.from, splice.text.length];
  return { offset, node, next: spliceNode(node, [splice]), ranges };
}

/** One run of replaced lines; lines the run gains go after its last (or the preceding) line */
function gapChanges(
  doc: PMNode,
  nodes: ReturnType<typeof lineNodes>,
  gap: Gap,
  moved: (text: string) => PMNode | undefined
): BlockChange[] {
  const changes: BlockChange[] = [];
  for (let k = 0; k < gap.removed; k++) {
    const { node, offset } = nodes[gap.at + k];
    if (node.textContent === gap.added[k]) continue;
    changes.push(changedLine(node, offset, gap.added[k], moved));
  }
  const extra = gap.added.slice(gap.removed).map((t) => moved(t) ?? paragraphsFor([t])[0]);
  if (extra.length === 0) return changes;
  const size = extra.reduce((sum, n) => sum + n.nodeSize, 0);
  const anchor = nodes[gap.removed ? gap.at + gap.removed - 1 : gap.at - 1];
  if (!anchor) {
    const first = doc.child(0);
    return [{ offset: 0, node: first, next: [...extra, first], ranges: [0, 0, size] }];
  }
  const { node, offset } = anchor;
  const last = changes[changes.length - 1];
  const own = last?.offset === offset ? changes.pop()! : { offset, node, next: node, ranges: [] };
  const kept = own.next ? [own.next as PMNode] : [];
  const ranges = [...own.ranges, offset + node.nodeSize, 0, size];
  return [...changes, { offset, node, next: [...kept, ...extra], ranges }];
}

/** False (nothing queued) when an edit is not confined to one line */
function applyBatch(
  tr: Transaction,
  edits: Array<{ from: number; to: number; text: string }>
): boolean {
  const changes: BlockChange[] = [];
  let next = 0;
  let single = true;
  tr.doc.forEach((node, offset) => {
    const start = offset + 1;
    const end = start + node.content.size;
    if (next >= edits.length || edits[next].from > end) return;
    const splices: Splice[] = [];
    const ranges: number[] = [];
    for (; next < edits.length && edits[next].from <= end; next++) {
      const e = edits[next];
      if (e.to > end || e.text.includes('\n') || !node.isTextblock) {
        single = false;
        next = edits.length;
        return;
      }
      splices.push({ from: e.from - start, to: e.to - start, text: e.text });
      ranges.push(e.from, e.to - e.from, e.text.length);
    }
    changes.push({ offset, node, next: spliceNode(node, splices), ranges });
  });
  if (!single) return false;
  applyBlocks(tr, changes);
  return true;
}

/** Changed line span in the new document plus line-count delta */
function computeLastChange(tr: Pick<Transaction, 'before' | 'doc'>): LastChange {
  // Diff old vs new content: O(doc size), independent of step count (mapping each step through
  // the rest was O(steps²) and took seconds for bulk replaces)
  const from = tr.before.content.findDiffStart(tr.doc.content) ?? 0;
  const end = tr.before.content.findDiffEnd(tr.doc.content);
  // Text repeating its neighbours makes the end diff run past the start: shift by the overlap
  const overlap = end ? Math.max(0, from - Math.min(end.a, end.b)) : 0;
  const to = Math.max(from, (end?.b ?? from) + overlap);
  // `to` is exclusive: when whole lines were added it sits at the start of the following one
  const $from = tr.doc.resolve(from);
  const $to = tr.doc.resolve(to);
  const startsLine = ($pos: typeof $to) => $pos.depth === 0 || $pos.parentOffset === 0;
  const linesDelta = countLines(tr.doc) - countLines(tr.before);
  // Step back only if the line starting at `to` really is an old one, merely pushed along
  const isOldLine = () => {
    const line = lineAt(tr.doc, to);
    const now = lineNodes(tr.doc)[line - 1]?.node.textContent;
    return now === lineNodes(tr.before)[line - 1 - linesDelta]?.node.textContent;
  };
  let last = to;
  if (to > from && startsLine($from) && startsLine($to)) {
    if (isOldLine()) last = Math.max(from, to - 2);
  } else if (to > from && $to.depth === 0) last = to - 1;
  return { fromLine: lineAt(tr.doc, from), toLine: lineAt(tr.doc, last), linesDelta };
}

export interface DocumentInfo {
  lineCount: number;
  characterCount: number;
  wordCount: number;
}

export interface DocumentState {
  editor: DocHandle;
  clipboard: string;
  /** Text at create/set_content/load; get_changes compares against it */
  baselineText: string;
  /** Increments on every document-changing transaction (edits, undo, redo) */
  rev: number;
  lastChange: LastChange | null;
  /** Union of changed line spans while change tracking is active */
  tracking: {
    fromLine: number;
    toLine: number;
    start: { state: DocHandle['state']; rev: number; lastChange: LastChange | null };
    rolledBack?: boolean;
  } | null;
  /** Original doc + accumulated step maps while position mapping is active */
  mapping: { original: PMNode; maps: Mapping } | null;
  /** Makes each tool call exactly one undo step (see historyGroupExtension) */
  historyGroup: HistoryGroup;
}

/** 'open': next edit starts a new undo step; 'join': edits merge into it; null: default grouping */
interface HistoryGroup {
  mode: 'open' | 'join' | null;
}

export interface LastChange {
  fromLine: number;
  toLine: number;
  linesDelta: number;
}

/** Range columns kept in front of the '\r' of a CRLF ending */
function beforeCR(line: string, { from, to }: Range): [number, number] {
  const max = line.endsWith('\r') && to.column === line.length + 1 ? line.length : Infinity;
  return [Math.min(from.column, max), Math.min(to.column, max)];
}

/** `lines` reordered, with each position keeping the line ending it had in `old` */
function keepEndings(old: string[], lines: string[]): string[] {
  return lines.map((line, i) => stripCR(line) + (old[i].endsWith('\r') ? '\r' : ''));
}

/**
 * TipTap Client - manages headless editor instances
 */
class TipTapClient {
  private documents: Map<string, DocumentState> = new Map();
  /** Rejects any edit (insert, paste, replace, sequence...) that grows the document past the size cap. */
  private sizeLimitPlugin(): Plugin {
    return new Plugin({
      filterTransaction: (tr) => {
        const maxSize = Number(process.env.TIPTAP_MAX_DOCUMENT_BYTES) || 5 * 1024 * 1024;
        if (tr.docChanged && tr.doc.content.size > maxSize) {
          throw new TipTapError(`Edit would exceed the ${maxSize} size limit`);
        }
        return true;
      }
    });
  }

  /** Undo granularity = one tool call, not ProseMirror's 500ms/adjacency heuristic */
  private historyGroupPlugin(group: HistoryGroup): Plugin {
    return new Plugin({
      filterTransaction: (tr) => {
        if (!tr.docChanged || group.mode === null) return true;
        if (group.mode === 'open') {
          closeHistory(tr);
          group.mode = 'join';
        } else {
          tr.setMeta('appendedTransaction', tr);
        }
        return true;
      }
    });
  }

  /**
   * Enforce TIPTAP_MAX_DOCUMENTS / TIPTAP_MAX_DOCUMENT_BYTES (read at call time).
   * ponytail: no idle-eviction of old documents yet; add if memory pressure shows up.
   */
  private assertWithinLimits(content: string, newDocument: boolean): void {
    const maxDocs = Number(process.env.TIPTAP_MAX_DOCUMENTS) || 50;
    const maxBytes = Number(process.env.TIPTAP_MAX_DOCUMENT_BYTES) || 5 * 1024 * 1024;
    if (newDocument && this.documents.size >= maxDocs) {
      throw new TipTapError(`Document limit reached (${maxDocs})`);
    }
    if (Buffer.byteLength(content, 'utf8') > maxBytes) {
      throw new TipTapError(`Content exceeds ${maxBytes} byte limit`);
    }
  }

  /**
   * Create a new document/editor instance
   */
  createDocument(
    documentId: string,
    initialContent: string = '',
    format: 'text' | 'html' = 'text'
  ): void {
    if (this.documents.has(documentId)) {
      throw new TipTapError(`Document ${documentId} already exists`);
    }
    this.assertWithinLimits(initialContent, true);

    const historyGroup: HistoryGroup = { mode: null };
    const initialDoc = format === 'text' ? textToDoc(initialContent) : htmlToDoc(initialContent);
    const editor = new DocHandle(initialDoc, [
      this.sizeLimitPlugin(),
      this.historyGroupPlugin(historyGroup)
    ]);

    // Create document state
    const docState: DocumentState = {
      editor,
      clipboard: '',
      baselineText: '',
      rev: 0,
      lastChange: null,
      tracking: null,
      mapping: null,
      historyGroup
    };
    editor.onTransaction((transaction) => {
      if (!transaction.docChanged) return;
      docState.rev += 1;
      docState.lastChange = computeLastChange(transaction);
      if (docState.mapping) recordStepMaps(docState.mapping.maps, transaction);
      const t = docState.tracking;
      if (t) {
        t.fromLine = Math.min(t.fromLine, docState.lastChange.fromLine);
        t.toLine = Math.max(t.toLine, docState.lastChange.toLine);
      }
    });

    this.documents.set(documentId, docState);
    this.resetBaseline(documentId);
    emitLifecycle('created', documentId);

    log.info(`Created document: ${documentId}`);
  }

  getRevision(documentId: string): number {
    return this.documents.get(documentId)?.rev ?? 0;
  }

  getLastChange(documentId: string): LastChange | null {
    return this.documents.get(documentId)?.lastChange ?? null;
  }

  /** Start accumulating the changed line span across all transactions */
  beginChangeTracking(documentId: string): void {
    const state = this.documents.get(documentId);
    if (!state) return;
    const { rev, lastChange, editor } = state;
    state.tracking = {
      // Only used when the call ends on the starting doc (a rollback)
      fromLine: Infinity,
      toLine: 0,
      start: { state: editor.state, rev, lastChange }
    };
    state.historyGroup.mode = 'open';
  }

  /** Stop tracking; returns the union span or null if nothing changed */
  endChangeTracking(documentId: string): { fromLine: number; toLine: number } | null {
    const state = this.documents.get(documentId);
    const t = state?.tracking;
    if (state) {
      state.tracking = null;
      state.historyGroup.mode = null;
    }
    // A call that ends where it began (delete + reinsert) was no edit: rewind rev and history
    if (
      state &&
      t &&
      !t.rolledBack &&
      state.rev !== t.start.rev &&
      state.editor.state.doc.eq(t.start.state.doc)
    ) {
      state.editor.state = t.start.state;
      state.rev = t.start.rev;
      state.lastChange = t.start.lastChange;
      return null;
    }
    if (!state || !t || t.fromLine === Infinity) return null;
    // Per-transaction spans go stale when a later step shifts lines: diff the call's two ends
    const before = t.start.state.doc;
    const doc = state.editor.state.doc;
    const span = doc.eq(before) ? t : computeLastChange({ before, doc });
    return { fromLine: span.fromLine, toLine: span.toLine };
  }

  /** Freeze the current doc as the coordinate base for mapPosition/mapLine */
  beginMapping(documentId: string): void {
    const state = this.documents.get(documentId);
    if (state) state.mapping = { original: state.editor.state.doc, maps: new Mapping() };
  }

  endMapping(documentId: string): void {
    const state = this.documents.get(documentId);
    if (state) state.mapping = null;
  }

  /** line:column in the doc at beginMapping -> line:column in the current doc */
  mapPosition(documentId: string, position: Position, assoc: 1 | -1): Position {
    const state = this.documents.get(documentId);
    if (!state?.mapping) throw new TipTapError('Position mapping is not active');
    const { original, maps } = state.mapping;
    const start = lineStartPos(original, position.line);
    assertLine(position.line, countLines(original), ' (original doc)');
    if (start === null) throw new PositionError(`Line ${position.line} is not a text line`);
    const node = original.resolve(start).parent;
    if (position.column < 1 || position.column > node.content.size + 1) {
      throw new PositionError(
        `Column ${position.column} out of range for original line ${position.line}`
      );
    }
    const mapped = maps.map(start + position.column - 1, assoc);
    return this.positionToLineColumn(
      documentId,
      Math.min(mapped, state.editor.state.doc.content.size)
    );
  }

  /** True when an earlier step deleted the text this original-doc position points at */
  isPositionDeleted(documentId: string, position: Position, assoc: 1 | -1): boolean {
    const state = this.documents.get(documentId);
    if (!state?.mapping) return false;
    const start = lineStartPos(state.mapping.original, position.line);
    if (start === null) return false;
    return state.mapping.maps.mapResult(start + position.column - 1, assoc).deleted;
  }

  /** Original insert-before line number -> current one (stays valid if that line was deleted) */
  mapLine(documentId: string, line: number): number {
    const state = this.documents.get(documentId);
    if (!state?.mapping) throw new TipTapError('Position mapping is not active');
    const { original, maps } = state.mapping;
    const current = state.editor.state.doc;
    const count = countLines(original);
    if (line > count) return line - count + countLines(current);
    const target = lineNodes(original)[line - 1];
    if (!target) throw new PositionError(`Line ${line} out of range (original doc)`);
    if (!isLineDeleted(maps, target.node, target.offset)) {
      return lineAt(current, maps.map(target.offset + 1, 1));
    }
    const pos = maps.map(target.offset, 1);
    return lineNodes(current).filter((l) => l.offset < pos).length + 1;
  }

  /** Current span of the surviving original lines in the range; null when all were deleted */
  mapLineRange(
    documentId: string,
    startLine: number,
    endLine: number
  ): { startLine: number; endLine: number } | null {
    const state = this.documents.get(documentId);
    if (!state?.mapping) throw new TipTapError('Position mapping is not active');
    const { original, maps } = state.mapping;
    const lines = lineNodes(original);
    assertLines(startLine, endLine, lines.length);
    const alive = lines
      .slice(startLine - 1, endLine)
      .filter((l) => !isLineDeleted(maps, l.node, l.offset));
    if (alive.length === 0) return null;
    const last = alive[alive.length - 1];
    const current = state.editor.state.doc;
    const start = lineAt(current, maps.map(alive[0].offset + 1, 1));
    const end = lineAt(current, maps.map(last.offset + last.node.nodeSize - 1, -1));
    return { startLine: start, endLine: Math.max(start, end) };
  }

  getLineCount(documentId: string): number {
    const state = this.documents.get(documentId);
    return state ? countLines(state.editor.state.doc) : 0;
  }

  /** Short content fingerprint (sha1 of plain text, 12 hex chars); '-' above 1 MiB */
  getContentHash(documentId: string): string {
    const text = this.getContent(documentId, 'text');
    if (text.length > 1024 * 1024) return '-';
    return createHash('sha1').update(text).digest('hex').slice(0, 12);
  }

  /**
   * Get editor instance (throw if not found)
   */
  private getEditor(documentId: string): DocHandle {
    const docState = this.documents.get(documentId);
    if (!docState) {
      throw new TipTapError(
        `Document ${documentId} not found; open it with document load_from_file or see document list`
      );
    }
    return docState.editor;
  }

  /**
   * Convert ProseMirror position to line:column
   * Maps ProseMirror positions (with paragraph structure) to logical plain text line:column
   */
  positionToLineColumn(documentId: string, pos: number): Position {
    const editor = this.getEditor(documentId);
    const doc = editor.state.doc;

    if (pos < 0 || pos > doc.content.size) {
      throw new PositionError(
        `Position ${pos} is out of bounds for document size ${doc.content.size}`
      );
    }

    const line = lineAt(doc, pos);
    const start = lineStartPos(doc, line);
    if (start === null) return { line, column: 1 };
    const length = doc.resolve(start).parent.content.size;
    return { line, column: Math.min(Math.max(pos - start, 0), length) + 1 };
  }

  /**
   * Convert line:column to ProseMirror position
   * Maps logical plain text line:column to ProseMirror positions (with paragraph structure)
   */
  lineColumnToPosition(documentId: string, position: Position): number {
    return this.positionResolver(documentId)(position);
  }

  /** Build a line:column -> ProseMirror resolver once (O(n)); each lookup is then O(1). */
  private positionResolver(documentId: string): (position: Position) => number {
    const lines = (this.getContent(documentId, 'text') as string).split('\n');
    const doc = this.getEditor(documentId).state.doc;
    // Same line model as getContent('text'): one line per top-level paragraph/heading
    const starts: number[] = [];
    doc.forEach((node, offset) => {
      if (isLineNode(node)) starts.push(offset + 1);
    });
    return (position) => {
      assertLine(position.line, lines.length);
      const line = lines[position.line - 1];
      if (position.column < 1 || position.column > line.length + 1) {
        throw new PositionError(
          `Column ${position.column} out of range for line ${position.line} (1-${line.length + 1})`
        );
      }
      if (/[\uDC00-\uDFFF]/.test(line[position.column - 1] ?? '')) {
        throw new PositionError(
          `Column ${position.column} on line ${position.line} splits a surrogate pair (emoji); use ${position.column - 1} or ${position.column + 1}`
        );
      }
      const start = starts[position.line - 1];
      return start === undefined ? doc.content.size : start + (position.column - 1);
    };
  }

  /**
   * Get document content
   */
  getContent(documentId: string, format?: 'text' | 'html'): string;
  getContent(documentId: string, format: 'json'): object;
  getContent(documentId: string, format: 'text' | 'html' | 'json'): string | object;
  getContent(documentId: string, format: 'text' | 'html' | 'json' = 'text'): string | object {
    const editor = this.getEditor(documentId);

    switch (format) {
      case 'text': {
        // One line per top-level paragraph / non-empty heading (other blocks are not lines)
        const lines: string[] = [];
        editor.state.doc.forEach((node) => {
          if (isLineNode(node)) lines.push(node.textContent);
        });
        return lines.join('\n');
      }
      case 'html':
        return docToHtml(editor.state.doc);
      default:
        return editor.state.doc.toJSON();
    }
  }

  /**
   * Set document content
   */
  setContent(documentId: string, content: string, format: 'text' | 'html' | 'json' = 'text'): void {
    const editor = this.getEditor(documentId);
    this.assertWithinLimits(content, false);

    if (format === 'json') {
      try {
        const doc = schema.nodeFromJSON(JSON.parse(content));
        doc.check();
        editor.setDoc(doc);
      } catch (error) {
        throw new TipTapError(`Invalid JSON content: ${(error as Error).message}`);
      }
    } else {
      editor.setDoc(format === 'text' ? textToDoc(content) : htmlToDoc(content));
    }
    log.info(`Updated content for document: ${documentId}`);
  }

  /**
   * Make the text of the document `text` for an edit derived from getContent('text'). Unlike
   * setContent, lines that stay keep their node (so history holds only what changed), and blocks
   * that are not lines (lists, code, rules in html documents) are never dropped.
   */
  setLines(documentId: string, text: string): void {
    const editor = this.getEditor(documentId);
    if (text === this.getContent(documentId, 'text')) return;
    this.assertWithinLimits(text, false);
    const tr = editor.state.tr;
    queueLines(tr, text.split('\n'));
    editor.dispatch(tr);
  }

  /** Replace the content with what is now on disk: a new rev and an empty undo history */
  reloadDocument(documentId: string, text: string): void {
    const editor = this.getEditor(documentId);
    const docState = this.documents.get(documentId)!;
    this.assertWithinLimits(text, false);
    const before = editor.state.doc;
    const doc = textToDoc(text);
    editor.state = EditorState.create({ doc, plugins: editor.state.plugins });
    docState.rev += 1;
    docState.lastChange = computeLastChange({ before, doc });
    this.resetBaseline(documentId);
  }

  /** Make the current text the one get_changes compares against */
  resetBaseline(documentId: string): void {
    const docState = this.documents.get(documentId);
    if (docState) docState.baselineText = this.getContent(documentId, 'text') as string;
  }

  /** Immutable document tree, for restoreSnapshot (html would lose runs of spaces) */
  getSnapshot(documentId: string): PMNode {
    return this.getEditor(documentId).state.doc;
  }

  /** Put a snapshot back as one undo step of its own; a no-op when nothing differs */
  restoreSnapshot(documentId: string, snapshot: PMNode): void {
    const editor = this.getEditor(documentId);
    if (editor.state.doc.eq(snapshot)) return;
    editor.setDoc(snapshot, this.documents.get(documentId)?.historyGroup.mode === null);
    log.info(`Restored snapshot in document: ${documentId}`);
  }

  /** Returns a rollback to the current content and undo history; rev still advances */
  captureState(documentId: string): () => void {
    const editor = this.getEditor(documentId);
    const docState = this.documents.get(documentId)!;
    const { rev, lastChange, baselineText } = docState;
    const state = editor.state;
    return () => {
      if (docState.rev === rev) return;
      editor.state = state;
      Object.assign(docState, { rev: docState.rev + 1, lastChange, baselineText });
      // the advanced rev must survive endChangeTracking's no-op rewind
      if (docState.tracking) docState.tracking.rolledBack = true;
    };
  }

  /**
   * Get document info/stats
   */
  getDocumentInfo(documentId: string): DocumentInfo {
    // Use our custom text extraction to get accurate line count
    const text = this.getContent(documentId, 'text') as string;
    const lines = text.split('\n');
    const words = text
      .trim()
      .split(/\s+/)
      .filter((word) => word.length > 0);

    return {
      lineCount: lines.length,
      characterCount: text.length,
      wordCount: words.length
    };
  }

  /**
   * Insert text at position
   */
  insertText(documentId: string, position: Position, text: string): void {
    const editor = this.getEditor(documentId);
    const pos = this.lineColumnToPosition(documentId, position);

    replaceWithText(editor, pos, pos, text);
    log.info(`Inserted text at ${position.line}:${position.column} in document ${documentId}`);
  }

  /**
   * Delete range
   * Range is [inclusive, exclusive) - includes 'from' position, excludes 'to' position
   */
  deleteRange(documentId: string, range: Range): void {
    const editor = this.getEditor(documentId);
    const from = this.lineColumnToPosition(documentId, range.from);
    const to = this.lineColumnToPosition(documentId, range.to);
    if (to < from) {
      throw new PositionError('Invalid range: end is before start');
    }

    assertLineSpan(editor.state.doc, [{ from, to }]);
    editor.dispatch(editor.state.tr.delete(from, to));
    log.info(`Deleted range in document ${documentId}`);
  }

  /**
   * Get text in range
   * Range is [inclusive, exclusive) - includes 'from' position, excludes 'to' position
   */
  getTextInRange(documentId: string, range: Range): string {
    const editor = this.getEditor(documentId);
    const from = this.lineColumnToPosition(documentId, range.from);
    const to = this.lineColumnToPosition(documentId, range.to);
    if (to < from) {
      throw new PositionError('Invalid range: end is before start');
    }

    return editor.state.doc.textBetween(from, to, '\n');
  }

  /**
   * Replace range with text
   */
  replaceRange(documentId: string, range: Range, text: string): void {
    const editor = this.getEditor(documentId);
    const from = this.lineColumnToPosition(documentId, range.from);
    const to = this.lineColumnToPosition(documentId, range.to);

    if (to < from) {
      throw new PositionError('Invalid range: end is before start');
    }

    assertLineSpan(editor.state.doc, [{ from, to }]);
    replaceWithText(editor, from, to, text);

    log.info(`Replaced range in document ${documentId}`);
  }

  /** Apply many non-overlapping replacements in ONE transaction (one undo step, one rev bump). */
  replaceRanges(
    documentId: string,
    edits: Array<{ range: Range; text: string }>,
    dryRun = false
  ): void {
    if (edits.length === 0) return;
    const editor = this.getEditor(documentId);
    const resolve = this.positionResolver(documentId);
    const resolved = edits.map((edit) => ({
      from: resolve(edit.range.from),
      to: resolve(edit.range.to),
      text: edit.text
    }));
    if (resolved.some((e) => e.to < e.from)) {
      throw new PositionError('Invalid range: end is before start');
    }
    const ordered = resolved
      .map((e, order) => ({ ...e, order }))
      .sort((x, y) => x.from - y.from || x.to - y.to || x.order - y.order);
    for (let i = 1; i < ordered.length; i++) {
      if (ordered[i].from < ordered[i - 1].to) {
        throw new PositionError('Overlapping edits are not allowed');
      }
    }
    assertLineSpan(editor.state.doc, ordered);
    if (dryRun) return;
    const tr = editor.state.tr;
    const batch = ordered.length > BATCH_EDIT_THRESHOLD;
    if (!batch || !applyBatch(tr, ordered)) {
      for (const e of [...ordered].reverse()) applyReplace(tr, e.from, e.to, e.text);
    }
    editor.dispatch(tr);
    log.info(`Replaced ${edits.length} ranges in document ${documentId}`);
  }

  /**
   * Cut text to clipboard
   */
  cutText(documentId: string, range: Range): string {
    const docState = this.documents.get(documentId);
    if (!docState) {
      throw new TipTapError(
        `Document ${documentId} not found; open it with document load_from_file or see document list`
      );
    }

    const text = this.getTextInRange(documentId, range);
    this.deleteRange(documentId, range);
    docState.clipboard = text;

    log.info(`Cut text in document ${documentId}`);
    return text;
  }

  /**
   * Copy text to clipboard
   */
  copyText(documentId: string, range: Range): string {
    const docState = this.documents.get(documentId);
    if (!docState) {
      throw new TipTapError(
        `Document ${documentId} not found; open it with document load_from_file or see document list`
      );
    }

    const text = this.getTextInRange(documentId, range);
    docState.clipboard = text;

    log.info(`Copied text in document ${documentId}`);
    return text;
  }

  /** What was last cut or copied in this document; '' if nothing */
  getClipboard(documentId: string): string {
    return this.documents.get(documentId)?.clipboard ?? '';
  }

  /**
   * Paste clipboard content at position
   */
  pasteText(documentId: string, position: Position): void {
    const docState = this.documents.get(documentId);
    if (!docState) {
      throw new TipTapError(
        `Document ${documentId} not found; open it with document load_from_file or see document list`
      );
    }

    if (!docState.clipboard) {
      throw new TipTapError('Clipboard is empty');
    }

    this.insertText(documentId, position, docState.clipboard);
    log.info(`Pasted text in document ${documentId}`);
  }

  /**
   * Find text and return all positions
   */
  findText(documentId: string, searchText: string, caseSensitive: boolean = false): Position[] {
    return this.findMatchRanges(documentId, searchText, caseSensitive).map((r) => r.from);
  }

  /** All non-overlapping matches as ranges, in document order. Linear in document size. */
  findMatchRanges(documentId: string, searchText: string, caseSensitive = false): Range[] {
    const text = this.getContent(documentId, 'text') as string;
    if (!searchText) return [];
    // Match on the original text: lowercasing can change lengths (e.g. 'İ') and shift offsets
    const literal = searchText.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
    const matcher = new RegExp(literal, caseSensitive ? 'gu' : 'giu');
    const ranges: Range[] = [];
    let line = 1;
    let lineStart = 0;
    let scanned = 0;
    const toPosition = (index: number): Position => {
      for (; scanned < index; scanned++) {
        if (text.charCodeAt(scanned) === 10) {
          line++;
          lineStart = scanned + 1;
        }
      }
      return { line, column: index - lineStart + 1 };
    };
    for (const match of text.matchAll(matcher)) {
      const from = toPosition(match.index!);
      ranges.push({ from, to: toPosition(match.index! + match[0].length) });
    }
    return ranges;
  }

  /**
   * Replace all occurrences of search text with replacement text (one transaction)
   */
  replaceAll(
    documentId: string,
    searchText: string,
    replaceText: string,
    caseSensitive: boolean = false
  ): number {
    const ranges = this.findMatchRanges(documentId, searchText, caseSensitive);
    this.replaceRanges(
      documentId,
      ranges.map((range) => ({ range, text: replaceText }))
    );
    return ranges.length;
  }

  /**
   * Select paragraph at specific line - finds paragraph boundaries automatically
   */
  selectParagraphAtLine(documentId: string, line: number): Range {
    const lines = this.getContent(documentId, 'text').split('\n');

    assertLine(line, lines.length);

    // Find start of paragraph (go up until empty line or start)
    let startLine = line;
    while (startLine > 1 && lines[startLine - 2].trim() !== '') {
      startLine--;
    }

    // Find end of paragraph (go down until empty line or end)
    let endLine = line;
    while (
      endLine < lines.length &&
      lines[endLine - 1].trim() !== '' &&
      lines[endLine].trim() !== ''
    ) {
      endLine++;
    }

    return {
      from: { line: startLine, column: 1 },
      to: { line: endLine, column: lines[endLine - 1].length + 1 }
    };
  }

  /**
   * Select word at specific position
   */
  selectWordAtPosition(documentId: string, position: Position): Range {
    this.lineColumnToPosition(documentId, position); // validates the position
    const text = this.getLines(documentId, position.line, position.line)[0];
    const [start, end] = wordBounds(text, position.column - 1);

    return {
      from: { line: position.line, column: start + 1 },
      to: { line: position.line, column: end + 1 }
    };
  }

  /**
   * Grow a selection to the requested level, or else to the next one (word → line → paragraph).
   * The result always contains the input range.
   */
  expandSelection(documentId: string, range: Range, level?: RangeLevel): Range {
    const resolve = this.positionResolver(documentId);
    if (resolve(range.to) < resolve(range.from)) {
      throw new PositionError('Invalid range: end is before start');
    }
    const lines = (this.getContent(documentId, 'text') as string).split('\n');
    const { from, to } = range;
    const paragraphs = (): Range => ({
      from: this.selectParagraphAtLine(documentId, from.line).from,
      to: this.selectParagraphAtLine(documentId, to.line).to
    });
    const words = (): Range => {
      const endsInWord = /[\w-]/.test(lines[to.line - 1][to.column - 2] ?? '');
      const last = { line: to.line, column: to.column - 1 };
      return {
        from: this.selectWordAtPosition(documentId, from).from,
        to: endsInWord ? this.selectWordAtPosition(documentId, last).to : to
      };
    };
    const sentences = (): Range => {
      const { from: first, to: last } = paragraphs();
      const block = lines.slice(first.line - 1, last.line);
      const offset = (p: Position) =>
        block.slice(0, p.line - first.line).reduce((n, l) => n + l.length + 1, 0) + p.column - 1;
      const position = (index: number): Position => {
        const before = block.join('\n').slice(0, index).split('\n');
        return {
          line: first.line + before.length - 1,
          column: before[before.length - 1].length + 1
        };
      };
      const text = block.join('\n');
      let start = 0;
      let end = text.length;
      for (const m of text.matchAll(/[.!?]+(?=\s|$)\s*/g)) {
        const next = m.index + m[0].length;
        if (next <= offset(from)) start = next;
        const stop = m.index + m[0].trimEnd().length;
        if (stop >= offset(to)) {
          end = stop;
          break;
        }
      }
      return { from: position(start), to: position(end) };
    };
    const line = (): Range => ({
      from: { line: from.line, column: 1 },
      to: { line: from.line, column: lines[from.line - 1].length + 1 }
    });

    const sameLine = from.line === to.line;
    const grow = { word: words, sentence: sentences, paragraph: paragraphs };
    let target: Range;
    if (level) target = grow[level]();
    else if (sameLine && to.column - from.column <= 1) target = words();
    else if (sameLine && to.column - from.column < lines[from.line - 1].length) target = line();
    else target = paragraphs();

    const before = (a: Position, b: Position) =>
      a.line < b.line || (a.line === b.line && a.column < b.column);
    return {
      from: before(target.from, from) ? target.from : from,
      to: before(to, target.to) ? target.to : to
    };
  }

  /**
   * Indent lines by adding spaces or tabs
   */
  indentLines(documentId: string, startLine: number, endLine: number, indent: string = '  '): void {
    this.rewriteLines(documentId, startLine, endLine, (line) => indent + line);
  }

  /**
   * Dedent lines by removing leading spaces or tabs
   */
  dedentLines(documentId: string, startLine: number, endLine: number, indent: string = '  '): void {
    this.rewriteLines(documentId, startLine, endLine, (line) => {
      if (line.startsWith(indent)) {
        return line.substring(indent.length);
      }
      return line;
    });
  }

  /**
   * Comment lines by adding comment syntax
   */
  commentLines(
    documentId: string,
    startLine: number,
    endLine: number,
    commentSyntax: string = '// '
  ): void {
    this.rewriteLines(documentId, startLine, endLine, (line) => {
      // Don't double-comment already commented lines
      if (line.trim().startsWith(commentSyntax.trim())) {
        return line;
      }
      return commentSyntax + line;
    });
  }

  /**
   * Uncomment lines by removing comment syntax
   */
  uncommentLines(
    documentId: string,
    startLine: number,
    endLine: number,
    commentSyntax: string = '// '
  ): void {
    this.rewriteLines(documentId, startLine, endLine, (line) => {
      const trimmed = line.trimStart();
      const indent = line.slice(0, line.length - trimmed.length);
      if (trimmed.startsWith(commentSyntax)) return indent + trimmed.slice(commentSyntax.length);
      if (trimmed.startsWith(commentSyntax.trim())) {
        return indent + trimmed.slice(commentSyntax.trim().length);
      }
      return line;
    });
  }

  /**
   * Promote heading (decrease level: h3 → h2). ATX only (not exposed as a tool; the tools use
   * convertHeadingLevels / applyFormatting, which handle setext).
   */
  promoteHeading(documentId: string, line: number): void {
    const lines = this.getContent(documentId, 'text').split('\n');
    assertLine(line, lines.length);

    const lineText = lines[line - 1];
    const match = lineText.match(/^(#{2,6})\s+(.+)$/);
    if (!match) {
      throw new TipTapError('Line is not a heading (must be h2-h6)');
    }

    const currentLevel = match[1].length;
    if (currentLevel === 1) {
      throw new TipTapError('Cannot promote h1 heading');
    }

    const newHeading = '#'.repeat(currentLevel - 1) + ' ' + match[2];
    this.replaceLines(documentId, line, line, [newHeading]);
  }

  /**
   * Demote heading (increase level: h2 → h3). ATX only, see promoteHeading.
   */
  demoteHeading(documentId: string, line: number): void {
    const lines = this.getContent(documentId, 'text').split('\n');
    assertLine(line, lines.length);

    const lineText = lines[line - 1];
    const match = lineText.match(/^(#{1,5})\s+(.+)$/);
    if (!match) {
      throw new TipTapError('Line is not a heading (must be h1-h5)');
    }

    const currentLevel = match[1].length;
    if (currentLevel === 6) {
      throw new TipTapError('Cannot demote h6 heading');
    }

    const newHeading = '#'.repeat(currentLevel + 1) + ' ' + match[2];
    this.replaceLines(documentId, line, line, [newHeading]);
  }

  /**
   * Convert lines to list (bullet or numbered)
   */
  convertToList(
    documentId: string,
    startLine: number,
    endLine: number,
    listType: 'bullet' | 'numbered'
  ): void {
    this.convertListLines(documentId, startLine, endLine, () => listType);
  }

  /**
   * Convert list type (bullet ↔ numbered, or all to `listType`)
   */
  convertListType(
    documentId: string,
    startLine: number,
    endLine: number,
    listType?: ListType
  ): void {
    this.convertListLines(documentId, startLine, endLine, (marker) => {
      if (marker === undefined) return null;
      if (listType) return listType;
      return /\d/.test(marker) ? 'bullet' : 'numbered';
    });
  }

  private convertListLines(
    documentId: string,
    startLine: number,
    endLine: number,
    target: (marker: string | undefined) => ListType | null
  ): void {
    this.lineBlock(documentId, startLine, endLine); // validates the range
    const lines = this.getContent(documentId, 'text').split('\n');
    const converted = convertItems(
      lines.slice(startLine - 1, endLine),
      literalFlags(lines).slice(startLine - 1, endLine),
      target
    );
    this.replaceLines(documentId, startLine, endLine, converted);
  }

  /** Rewrite only the lines that differ, in one undo step; null removes a line (never the first). */
  private applyLineChanges(documentId: string, lines: string[], next: Array<string | null>): void {
    if (this.applyManyLineChanges(documentId, lines, next)) return;
    const endOf = (i: number) => ({ line: i + 1, column: lines[i].length + 1 });
    const edits = next.flatMap((text, i) => {
      if (text === lines[i]) return [];
      if (text === null) return [{ range: { from: endOf(i - 1), to: endOf(i) }, text: '' }];
      return [{ range: { from: { line: i + 1, column: 1 }, to: endOf(i) }, text }];
    });
    this.replaceRanges(documentId, edits);
  }

  /**
   * Many rewrites and line removals as one step (removals span two lines, which `replaceRanges`
   * cannot batch). False, with nothing changed, for few changes or a non line-per-block document.
   */
  private applyManyLineChanges(
    documentId: string,
    lines: string[],
    next: Array<string | null>
  ): boolean {
    let count = 0;
    next.forEach((text, i) => (count += text === lines[i] ? 0 : 1));
    if (count <= BATCH_EDIT_THRESHOLD) return false;
    const editor = this.getEditor(documentId);
    const nodes = lineNodes(editor.state.doc);
    if (nodes.length !== lines.length || nodes.some((n, i) => n.node.textContent !== lines[i])) {
      return false;
    }
    const changes = nodes.flatMap(({ node, offset }, i): BlockChange[] => {
      const text = next[i];
      if (text === null) {
        return [{ offset, node, next: null, ranges: [offset, node.nodeSize, 0] }];
      }
      return text === lines[i] ? [] : patchedLine(node, offset, [], text);
    });
    const tr = editor.state.tr;
    applyBlocks(tr, changes);
    editor.dispatch(tr);
    return true;
  }

  /**
   * Get next heading from current position
   */
  getNextHeading(
    documentId: string,
    fromLine: number,
    level?: number
  ): { line: number; text: string; level: number } | null {
    const lines = this.getContent(documentId, 'text').split('\n');
    assertInsertLine(fromLine, lines.length);
    const found = parseHeadings(lines).find(
      (h) => h.index >= fromLine && (!level || h.level === level)
    );
    return found ? { line: found.index + 1, text: found.text, level: found.level } : null;
  }

  /**
   * Get previous heading from current position
   */
  getPreviousHeading(
    documentId: string,
    fromLine: number,
    level?: number
  ): { line: number; text: string; level: number } | null {
    const lines = this.getContent(documentId, 'text').split('\n');
    assertInsertLine(fromLine, lines.length);

    const found = parseHeadings(lines)
      .filter((h) => h.endIndex <= fromLine - 2 && (!level || h.level === level))
      .pop();
    return found ? { line: found.index + 1, text: found.text, level: found.level } : null;
  }

  /**
   * Get parent heading (lower level number = higher in hierarchy)
   */
  getParentHeading(
    documentId: string,
    fromLine: number
  ): { line: number; text: string; level: number } | null {
    const lines = this.getContent(documentId, 'text').split('\n');
    assertInsertLine(fromLine, lines.length);
    const headingAt = new Map(parseHeadings(lines).map((h) => [h.index, h]));

    // Find current heading's level
    let currentLevel: number | null = null;
    for (let i = fromLine - 1; i >= 0; i--) {
      const match = headingAt.get(i);
      if (match) {
        currentLevel = match.level;
        break;
      }
    }

    if (currentLevel === null || currentLevel === 1) {
      return null; // No heading found or already at top level
    }

    // Find parent (heading with lower level number)
    for (let i = fromLine - 2; i >= 0; i--) {
      const match = headingAt.get(i);
      if (match) {
        const headingLevel = match.level;
        if (headingLevel < currentLevel) {
          return {
            line: i + 1,
            text: match.text,
            level: headingLevel
          };
        }
      }
    }

    return null;
  }

  /**
   * Get sibling headings at same level
   */
  getSiblingHeadings(
    documentId: string,
    fromLine: number
  ): Array<{ line: number; text: string; level: number }> {
    const lines = this.getContent(documentId, 'text').split('\n');
    assertInsertLine(fromLine, lines.length);
    const headings = parseHeadings(lines);
    let current = headings.length - 1;
    while (current >= 0 && headings[current].index > fromLine - 1) current--;
    if (current < 0) return [];

    // Siblings share the unbroken run of headings at this level or deeper
    const { level } = headings[current];
    let first = current;
    while (first > 0 && headings[first - 1].level >= level) first--;
    let end = current + 1;
    while (end < headings.length && headings[end].level >= level) end++;

    return headings
      .slice(first, end)
      .filter((h) => h.level === level)
      .map((h) => ({ line: h.index + 1, text: h.text, level }));
  }

  /**
   * Wrap lines in blockquote
   */
  wrapInBlockquote(documentId: string, startLine: number, endLine: number): void {
    this.rewriteLines(documentId, startLine, endLine, (line) => {
      // Don't double-wrap
      if (/^>( |\r?$)/.test(line)) {
        return line;
      }
      return (/^\r?$/.test(line) ? '>' : '> ') + line;
    });
  }

  /**
   * Remove blockquote formatting
   */
  extractBlockquote(documentId: string, startLine: number, endLine: number): void {
    this.rewriteLines(documentId, startLine, endLine, (line) => {
      if (line.startsWith('> ')) {
        return line.substring(2);
      }
      return line.replace(/^>(\r?)$/, '$1');
    });
  }

  /**
   * Auto-format code blocks by language
   */
  autoFormatCodeBlocks(documentId: string): number {
    const lines = this.getContent(documentId, 'text').split('\n');
    const next = [...lines];
    let formattedCount = 0;

    for (const fence of scanLiteral(lines).fences) {
      const unlabelled = fence.marker.startsWith('`') && fence.info.trim() === '';
      if (!unlabelled || fence.contentEnd <= fence.open + 1) continue;
      const language = detectLanguage(lines[fence.open + 1]);
      if (!language) continue;
      const eol = lines[fence.open].endsWith('\r') ? '\r' : '';
      next[fence.open] = lines[fence.open].trimEnd() + language + eol;
      formattedCount++;
    }

    this.applyLineChanges(documentId, lines, next);
    return formattedCount;
  }

  /**
   * Apply a markdown style to every search match in one transaction (see applyFormatting)
   */
  applyFormattingToMatches(
    documentId: string,
    searchText: string,
    format: string,
    caseSensitive: boolean = false
  ): { changed: number; inCode: number; alreadyStyled: number } {
    if (searchText.includes('\n')) {
      throw new TipTapError('format_matches cannot style text spanning lines');
    }
    const matches = this.findMatchRanges(documentId, searchText, caseSensitive);
    const lines = (this.getContent(documentId, 'text') as string).split('\n');
    const level = headingLevel(format);
    const marker = STYLE_MARKERS[format.toLowerCase()];
    const literal = literalFlags(lines);
    const ranges = matches.filter(({ from, to }) => {
      if (literal[from.line - 1]) return false;
      return (
        !!level || marker === '`' || !isInInlineCode(lines[from.line - 1], from.column, to.column)
      );
    });
    const unstyled = ranges.filter(({ from, to }) =>
      level
        ? headingEdits(lines, [from.line], level).some(
            (e) => e.text !== lines.slice(e.range.from.line - 1, e.range.to.line).join('\n')
          )
        : !isStyled(lines[from.line - 1], from.column, to.column, marker)
    );
    const edits = level
      ? headingEdits(
          lines,
          unstyled.map((r) => r.from.line),
          level
        )
      : unstyled.map((r) =>
          styleEdit(lines[r.from.line - 1], r.from.line, r.from.column, r.to.column, format)
        );
    this.replaceRanges(documentId, edits);
    return {
      changed: unstyled.length,
      inCode: matches.length - ranges.length,
      alreadyStyled: ranges.length - unstyled.length
    };
  }

  /**
   * Delete all search matches (one transaction)
   */
  deleteAllMatches(documentId: string, searchText: string, caseSensitive: boolean = false): number {
    return this.replaceAll(documentId, searchText, '', caseSensitive);
  }

  /**
   * Apply a style as markdown text: bold/italic/strike/code wrap (or unwrap) the range with
   * markers; h1-h6 set the line's heading prefix. Single-line ranges only.
   */
  applyFormatting(documentId: string, range: Range, format: string): void {
    if (range.from.line !== range.to.line) {
      throw new TipTapError(`Cannot apply ${format} across lines; style one line at a time`);
    }
    const lines = (this.getContent(documentId, 'text') as string).split('\n');
    assertLine(range.from.line, lines.length);
    const lineText = lines[range.from.line - 1];
    const level = headingLevel(format);
    const edits = level
      ? headingEdits(lines, [range.from.line], level)
      : [styleEdit(lineText, range.from.line, ...beforeCR(lineText, range), format)];
    this.replaceRanges(documentId, edits);
    log.info(`Applied ${format} formatting in document ${documentId}`);
  }

  /**
   * Delete/destroy document
   */
  deleteDocument(documentId: string): void {
    const docState = this.documents.get(documentId);
    if (!docState) {
      throw new TipTapError(
        `Document ${documentId} not found; open it with document load_from_file or see document list`
      );
    }
    this.documents.delete(documentId);
    emitLifecycle('deleted', documentId);

    log.info(`Deleted document: ${documentId}`);
  }

  // ============================================================================
  // Line-based operations
  // ============================================================================

  /**
   * Get lines as array
   */
  getLines(documentId: string, startLine: number, endLine: number): string[] {
    assertReadLines(startLine, endLine);
    const content = this.getContent(documentId, 'text') as string;
    const allLines = content.split('\n');
    return allLines.slice(startLine - 1, endLine); // Convert to 0-indexed
  }

  /**
   * Insert lines before `line`; returns the number of lines inserted
   */
  insertLines(documentId: string, line: number, lines: string[]): number {
    const editor = this.getEditor(documentId);
    const { doc } = editor.state;
    const nodes = lineNodes(doc);
    assertInsertLine(line, Math.max(1, nodes.length));
    const inserted = splitLines(lines);
    const at = nodes[line - 1]?.offset ?? (line === 1 ? 0 : doc.content.size);
    editor.dispatch(editor.state.tr.insert(at, paragraphsFor(inserted)));
    log.info(`Inserted ${inserted.length} lines at line ${line} in document ${documentId}`);
    return inserted.length;
  }

  /** The line nodes startLine..endLine; throws unless they are one contiguous block */
  private lineBlock(documentId: string, startLine: number, endLine: number) {
    const lines = lineNodes(this.getEditor(documentId).state.doc);
    assertLines(startLine, endLine, lines.length);
    const block = lines.slice(startLine - 1, endLine);
    const first = block[0];
    const last = block[block.length - 1];
    if (last.index - first.index !== block.length - 1) {
      throw new PositionError(`Lines ${startLine}-${endLine} ${NON_LINE_SPAN}`);
    }
    return { block, from: first.offset, to: last.offset + last.node.nodeSize };
  }

  /**
   * Replace lines startLine..endLine in one transaction, touching only lines that change.
   * `asNewNodes` marks changed lines as replaced (reordering), not edited, for mapped mode.
   */
  replaceLines(
    documentId: string,
    startLine: number,
    endLine: number,
    lines: string[],
    asNewNodes = false
  ): void {
    const { block, from, to } = this.lineBlock(documentId, startLine, endLine);
    const texts = splitLines(lines);
    const editor = this.getEditor(documentId);
    const tr = editor.state.tr;
    if (texts.length === block.length && asNewNodes && this.documents.get(documentId)?.mapping) {
      // one step per line, so each old line maps as deleted; bottom-up keeps offsets valid
      for (let i = block.length - 1; i >= 0; i--) {
        const { node, offset } = block[i];
        if (node.textContent !== texts[i]) {
          tr.replaceWith(offset, offset + node.nodeSize, paragraphsFor([texts[i]]));
        }
      }
    } else if (texts.length === block.length) {
      const changes = block.flatMap(({ node, offset }, i): BlockChange[] => {
        const text = texts[i];
        if (node.textContent === text) return [];
        if (asNewNodes) {
          const [next] = paragraphsFor([text]);
          return [{ offset, node, next, ranges: [offset, node.nodeSize, next.nodeSize] }];
        }
        const splice = lineSplice(node, text);
        const next = spliceNode(node, [splice]);
        const ranges = [offset + 1 + splice.from, splice.to - splice.from, splice.text.length];
        return [{ offset, node, next, ranges }];
      });
      applyBlocks(tr, changes);
    } else {
      const emptiesDoc = texts.length === 0 && from === 0 && to === tr.doc.content.size;
      tr.replaceWith(from, to, paragraphsFor(emptiesDoc ? [''] : texts));
    }
    if (tr.docChanged) editor.dispatch(tr);
  }

  /** Apply `transform` to each line of the range */
  private rewriteLines(
    documentId: string,
    startLine: number,
    endLine: number,
    transform: (line: string, index: number) => string
  ): void {
    const { block } = this.lineBlock(documentId, startLine, endLine);
    const lines = block.map(({ node }, index) => transform(node.textContent, index));
    this.replaceLines(documentId, startLine, endLine, lines);
  }

  /**
   * Delete lines by range
   */
  deleteLines(documentId: string, startLine: number, endLine: number): void {
    this.replaceLines(documentId, startLine, endLine, []);
    log.info(`Deleted lines ${startLine}-${endLine} in document ${documentId}`);
  }

  /**
   * Move lines before `targetLine`, keeping their formatting; false when already there
   */
  moveLines(documentId: string, startLine: number, endLine: number, targetLine: number): boolean {
    const { from, to } = this.lineBlock(documentId, startLine, endLine);
    const editor = this.getEditor(documentId);
    const { doc } = editor.state;
    const lines = lineNodes(doc);
    assertInsertLine(targetLine, lines.length);
    if (targetLine === startLine || targetLine === endLine + 1) return false;
    if (targetLine > startLine && targetLine <= endLine) {
      throw new PositionError(
        `Target line ${targetLine} is inside the moved lines ${startLine}-${endLine}`
      );
    }
    const target = lines[targetLine - 1]?.offset ?? doc.content.size;
    const tr = editor.state.tr.delete(from, to);
    tr.insert(tr.mapping.map(target), doc.slice(from, to).content);
    // CRLF: an unterminated last line that moves must not leave a bare '\n' behind
    const old = lines.map((l) => l.node.textContent);
    if (old.some((t) => t.endsWith('\r')) && !old[old.length - 1].endsWith('\r')) {
      const moved = lineNodes(tr.doc);
      const fixed = keepEndings(
        old,
        moved.map((l) => l.node.textContent)
      );
      for (let i = moved.length - 1; i >= 0; i--) {
        rewriteLine(tr, moved[i].offset, moved[i].node, fixed[i]);
      }
    }
    editor.dispatch(tr);
    log.info(`Moved lines ${startLine}-${endLine} to line ${targetLine} in document ${documentId}`);
    return true;
  }

  // ============================================================================
  // Block operations (Markdown-specific)
  // ============================================================================

  /**
   * Find heading by text and optional level
   */
  findHeading(
    documentId: string,
    text: string,
    level?: number
  ): { line: number; level: number; text: string } | null {
    const lines = this.getContent(documentId, 'text').split('\n');
    const headings = parseHeadings(lines).filter((h) => level === undefined || h.level === level);
    const found = headings.find((h) => h.text === text) ?? onlyHeadingContaining(headings, text);
    return found ? { line: found.index + 1, level: found.level, text: found.text } : null;
  }

  /**
   * Get block boundaries (from heading to next heading of same or higher level)
   */
  getBlockBoundaries(documentId: string, startLine: number): { start: number; end: number } {
    const content = this.getContent(documentId, 'text') as string;
    const lines = content.split('\n');

    // Find the heading level at startLine
    assertLine(startLine, lines.length);
    const headings = parseHeadings(lines);
    const current = headings.find((h) => h.index < startLine && startLine <= h.endIndex + 1);
    if (!current) {
      throw new TipTapError('Start line is not a heading');
    }

    // End = next heading of same or higher level (ignoring fenced code)
    const next = headings.find((h) => h.index > current.index && h.level <= current.level);

    return { start: current.index + 1, end: next ? next.index : contentLineCount(lines) };
  }

  /**
   * Get block content by heading text
   */
  getBlock(documentId: string, headingText: string, level?: number): string[] | null {
    const heading = this.findHeading(documentId, headingText, level);
    if (!heading) return null;

    const boundaries = this.getBlockBoundaries(documentId, heading.line);
    return this.getLines(documentId, boundaries.start, boundaries.end);
  }

  /**
   * Move block to target line
   */
  moveBlock(documentId: string, headingText: string, targetLine: number, level?: number): string {
    const heading = this.findHeading(documentId, headingText, level);
    if (!heading) {
      throw new TipTapError(`Heading "${headingText}" not found`);
    }

    const { start, end } = this.getBlockBoundaries(documentId, heading.line);
    const lines = this.getContent(documentId, 'text').split('\n');
    assertInsertLine(targetLine, lines.length);
    // Nothing goes after the final newline
    const count = contentLineCount(lines);
    const target = Math.min(targetLine, count + 1);
    if (target > start && target <= end) {
      throw new PositionError(`targetLine ${targetLine} is inside the block (${start}-${end})`);
    }
    if (target !== start && target !== end + 1) {
      const docState = this.documents.get(documentId)!;
      const { rev, lastChange } = docState;
      const before = docState.editor.state;
      try {
        this.moveLines(documentId, start, end, target);
        if (lines[count - 1].trim() !== '') {
          // Where the formerly last line ended up
          const oldLast = end === count ? target + end - start : count - (end - start + 1);
          this.restoreSeparator(documentId, count, oldLast);
        }
      } catch (error) {
        // the separator cannot cross a list or code block: take the whole move back
        docState.editor.state = before;
        Object.assign(docState, { rev, lastChange });
        throw error;
      }
      const after = this.getContent(documentId, 'text').split('\n');
      if (headingSignature(after) !== headingSignature(lines)) {
        docState.editor.state = before;
        Object.assign(docState, { rev, lastChange });
        const valid = parseHeadings(lines)
          .map((h) => h.index + 1)
          .filter((line) => line <= start || line > end)
          .concat(count + 1)
          .sort((a, b) => Math.abs(a - targetLine) - Math.abs(b - targetLine));
        throw new PositionError(
          `Moving "${heading.text}" to line ${targetLine} would hide or merge a heading (fence, front matter or setext heading); nearest heading boundary: ${valid[0]}`
        );
      }
    }
    log.info(`Moved block "${heading.text}" to line ${targetLine}`);
    return heading.text;
  }

  /** Blank lines a move left at the end of the content go back after line `afterLine`. */
  private restoreSeparator(documentId: string, count: number, afterLine: number): void {
    const lines = this.getContent(documentId, 'text').split('\n');
    let first = count;
    while (first > 0 && lines[first - 1].trim() === '') first--;
    if (first < count) this.moveLines(documentId, first + 1, count, afterLine + 1);
  }

  /**
   * Cut a block (copy to clipboard and delete)
   */
  cutBlock(documentId: string, headingText: string, level?: number): string[] {
    const heading = this.findHeading(documentId, headingText, level);
    if (!heading) {
      throw new TipTapError(`Heading "${headingText}" not found`);
    }

    const boundaries = this.getBlockBoundaries(documentId, heading.line);
    const block = this.getLines(documentId, boundaries.start, boundaries.end);

    // Copy to clipboard
    const docState = this.documents.get(documentId);
    if (!docState) {
      throw new TipTapError(
        `Document ${documentId} not found; open it with document load_from_file or see document list`
      );
    }
    docState.clipboard = block.join('\n');

    // Delete the block
    this.deleteLines(documentId, boundaries.start, boundaries.end);

    log.info(`Cut block "${headingText}" (${block.length} lines) to clipboard`);
    return block;
  }

  /**
   * Copy a block to clipboard without deleting
   */
  copyBlock(documentId: string, headingText: string, level?: number): string[] {
    const heading = this.findHeading(documentId, headingText, level);
    if (!heading) {
      throw new TipTapError(`Heading "${headingText}" not found`);
    }

    const boundaries = this.getBlockBoundaries(documentId, heading.line);
    const block = this.getLines(documentId, boundaries.start, boundaries.end);

    // Copy to clipboard
    const docState = this.documents.get(documentId);
    if (!docState) {
      throw new TipTapError(
        `Document ${documentId} not found; open it with document load_from_file or see document list`
      );
    }
    docState.clipboard = block.join('\n');

    log.info(`Copied block "${headingText}" (${block.length} lines) to clipboard`);
    return block;
  }

  /**
   * Paste clipboard content as lines at specified line
   */
  pasteBlock(documentId: string, line: number): void {
    const docState = this.documents.get(documentId);
    if (!docState) {
      throw new TipTapError(
        `Document ${documentId} not found; open it with document load_from_file or see document list`
      );
    }

    if (!docState.clipboard) {
      throw new TipTapError('Clipboard is empty');
    }

    const lines = docState.clipboard.split('\n');
    this.insertLines(documentId, line, lines);

    log.info(`Pasted ${lines.length} lines from clipboard at line ${line}`);
  }

  /**
   * Get table of contents (all headings). `endLine` is the underline of a setext heading, else
   * `line`; the section body starts after it.
   */
  getTableOfContents(
    documentId: string
  ): Array<{ line: number; endLine: number; level: number; text: string }> {
    const lines = this.getContent(documentId, 'text').split('\n');
    return parseHeadings(lines).map((h) => ({
      line: h.index + 1,
      endLine: h.endIndex + 1,
      level: h.level,
      text: h.text
    }));
  }

  /**
   * Get hierarchical document structure from headings
   */
  getDocumentStructure(documentId: string): HeadingNode[] {
    const flatToc = this.getTableOfContents(documentId);

    if (flatToc.length === 0) {
      return [];
    }

    // Build hierarchical structure
    const root: HeadingNode[] = [];
    const stack: HeadingNode[] = [];

    for (const heading of flatToc) {
      const node = {
        line: heading.line,
        level: heading.level,
        text: heading.text,
        children: []
      };

      // Pop stack until we find parent level
      while (stack.length > 0 && stack[stack.length - 1].level >= heading.level) {
        stack.pop();
      }

      // Add to parent's children or root
      if (stack.length === 0) {
        root.push(node);
      } else {
        stack[stack.length - 1].children.push(node);
      }

      // Push current node to stack
      stack.push(node);
    }

    return root;
  }

  /**
   * Normalize whitespace (collapse multiple blank lines to single)
   */
  normalizeWhitespace(documentId: string): void {
    const lines = (this.getContent(documentId, 'text') as string).split('\n');
    const literal = literalFlags(lines);
    const blank = lines.map((line, i) => !literal[i] && line.trim() === '');
    const next = lines.map((line, i) => {
      if (!blank[i]) return line;
      if (blank[i - 1]) return null;
      // The kept line ends like the last of its run, which may be the end of the document
      let last = i;
      while (blank[last + 1]) last++;
      return lines[last].endsWith('\r') ? '\r' : '';
    });

    this.applyLineChanges(documentId, lines, next);
    log.info(`Normalized whitespace in document ${documentId}`);
  }

  /**
   * Trim trailing whitespace from all lines outside code
   */
  trimTrailingWhitespace(documentId: string): void {
    const lines = (this.getContent(documentId, 'text') as string).split('\n');
    const literal = literalFlags(lines);
    const next = lines.map((line, i) => {
      if (literal[i]) return line;
      return line.trimEnd() + (line.endsWith('\r') ? '\r' : '');
    });

    this.applyLineChanges(documentId, lines, next);
    log.info(`Trimmed trailing whitespace in document ${documentId}`);
  }

  /**
   * Ensure file ends with newline
   */
  ensureFinalNewline(documentId: string): void {
    const content = this.getContent(documentId, 'text') as string;

    if (!content.endsWith('\n')) {
      const cr = content.includes('\r\n') && !content.endsWith('\r') ? '\r' : '';
      this.setLines(documentId, `${content}${cr}\n`);
      log.info(`Added final newline to document ${documentId}`);
    }
  }

  /**
   * Extract all code blocks with language and line numbers
   */
  extractCodeBlocks(
    documentId: string
  ): Array<{ line: number; endLine: number; language: string; code: string }> {
    const content = this.getContent(documentId, 'text') as string;
    const lines = content.split('\n');
    return scanLiteral(lines)
      .fences.filter((fence) => !fence.unterminated)
      .map((fence) => ({
        line: fence.open + 1,
        endLine: fence.contentEnd + 1,
        language: fence.info.trim() || 'plain',
        code: fenceContent(lines, fence).join('\n')
      }));
  }

  /**
   * Extract all markdown links with line numbers
   */
  extractLinks(
    documentId: string
  ): Array<{ line: number; text: string; url: string; type: 'inline' | 'reference' }> {
    const content = this.getContent(documentId, 'text') as string;
    const lines = content.split('\n');
    const links: Array<{ line: number; text: string; url: string; type: 'inline' | 'reference' }> =
      [];

    // Regex for inline links: [text](url), parentheses in the url balanced
    const inlineLinkRegex = new RegExp(`(?<!!)\\[([^\\]]+)\\]\\(${LINK_URL}\\)`, 'g');
    // Regex for reference definitions: [ref]: url
    const refDefRegex = /^\[([^\]]+)\]:\s*(.+)$/;
    const literal = literalFlags(lines);

    for (let i = 0; i < lines.length; i++) {
      if (literal[i]) continue;
      const line = stripCR(lines[i]);

      // Find inline links (matched outside code spans, read from the original line)
      for (const match of maskInlineCode(line).matchAll(inlineLinkRegex)) {
        const textStart = match.index + 1;
        const urlStart = textStart + match[1].length + 2;
        links.push({
          line: i + 1,
          text: line.slice(textStart, textStart + match[1].length),
          url: line.slice(urlStart, urlStart + match[2].length),
          type: 'inline'
        });
      }

      // Find reference definitions
      const refDefMatch = line.match(refDefRegex);
      if (refDefMatch) {
        links.push({
          line: i + 1,
          text: refDefMatch[1],
          url: refDefMatch[2],
          type: 'reference'
        });
      }
    }

    return links;
  }

  /**
   * Extract all image references with line numbers
   */
  extractImages(documentId: string): Array<{ line: number; alt: string; url: string }> {
    const content = this.getContent(documentId, 'text') as string;
    const lines = content.split('\n');
    const images: Array<{ line: number; alt: string; url: string }> = [];

    // Regex for images: ![alt](url)
    const imageRegex = new RegExp(`!\\[([^\\]]*)\\]\\(${LINK_URL}\\)`, 'g');
    const literal = literalFlags(lines);

    for (let i = 0; i < lines.length; i++) {
      if (literal[i]) continue;
      const line = lines[i];

      for (const match of maskInlineCode(line).matchAll(imageRegex)) {
        const altStart = match.index + 2;
        const urlStart = altStart + match[1].length + 2;
        images.push({
          line: i + 1,
          alt: line.slice(altStart, altStart + match[1].length),
          url: line.slice(urlStart, urlStart + match[2].length)
        });
      }
    }

    return images;
  }

  /**
   * Convert heading levels (e.g., h2 -> h3)
   */
  convertHeadingLevels(documentId: string, fromLevel: number, toLevel: number): void {
    const content = this.getContent(documentId, 'text') as string;
    const lines = content.split('\n');
    const converted = [...lines];
    // Bottom-up: a setext heading that becomes ATX loses its underline line
    for (const h of parseHeadings(lines).reverse()) {
      if (h.level !== fromLevel) continue;
      const heading = isSetext(h)
        ? setextAtLevel(lines, h, toLevel)
        : [withHeadingLevel(lines[h.index], toLevel)];
      converted.splice(h.index, h.endIndex - h.index + 1, ...heading);
    }

    this.setLines(documentId, converted.join('\n'));
    log.info(`Converted h${fromLevel} to h${toLevel} in document ${documentId}`);
  }

  /**
   * Auto-generate the table of contents. An existing one (heading equal to `title`) is replaced in
   * place; otherwise it is inserted at `insertLine`. Returns where it is and its entry count.
   */
  updateTOC(
    documentId: string,
    insertLine?: number,
    title = '## Table of Contents',
    levels?: number[],
    // or the 1-based line of the heading to go after; only asked for when a TOC is created
    after?: 'intro' | (() => number)
  ): { startLine: number; endLine: number; entries: number; refreshed: boolean } {
    const lines = this.getContent(documentId, 'text').split('\n');
    if (insertLine !== undefined) assertInsertLine(insertLine, lines.length);
    const headings = parseHeadings(lines);
    const titleText = parseHeadings([title])[0]?.text ?? title;
    const old = headings.find((h) => h.text === titleText);
    const entries = tocEntries(headings, old, levels);
    const at = (startLine: number) => ({
      refreshed: !!old,
      startLine,
      endLine: startLine + entries.length + 1,
      entries: entries.length
    });
    if (entries.length === 0) {
      throw new TipTapError('Document has no headings to list');
    }

    const eol = lineEnding(lines);
    if (!old) {
      if (insertLine !== undefined && after !== undefined) {
        throw new TipTapError('pass insertLine or after, not both');
      }
      if (after !== undefined) insertLine = this.tocPlace(lines, headings, after);
      if (insertLine === undefined) {
        throw new TipTapError(
          `No "${title}" to refresh; pass insertLine or after:"intro" to create one`
        );
      }
      // placed by `after`: set off by blank lines, reusing those there; insertLine is taken literally
      const placed = after !== undefined;
      const lead = placed && insertLine > 1 && !isBlankText(lines[insertLine - 2]) ? [''] : [];
      const trail = placed && isBlankText(lines[insertLine - 1]) ? [] : [''];
      const block = [...lead, title, '', ...entries, ...trail].map((line) => line + eol);
      const last = lines.length;
      if (eol && insertLine > last && !lines[last - 1].endsWith(eol)) {
        // Appending after an unterminated line: it gets the break, the new last line does not
        const ended = [lines[last - 1], ...block].map((line) => stripCR(line) + eol);
        ended[ended.length - 1] = '';
        this.replaceLines(documentId, last, last, ended);
      } else {
        this.insertLines(documentId, insertLine, block);
      }
      log.info(`Inserted TOC at line ${insertLine} with ${entries.length} headings`);
      return at(insertLine + lead.length);
    }
    this.replaceTOC(documentId, lines, old, [title, '', ...entries]);
    log.info(`Replaced TOC at line ${old.index + 1} with ${entries.length} headings`);
    return at(old.index + 1);
  }

  /**
   * The line a new TOC goes in front of: the heading after `after` ('intro': after the text under a
   * leading h1, else before the first heading), or the end of the document.
   */
  private tocPlace(
    lines: string[],
    headings: ParsedHeading[],
    after: 'intro' | (() => number)
  ): number {
    let next: ParsedHeading | undefined;
    if (after === 'intro') {
      next = headings[0].level === 1 ? headings[1] : headings[0];
    } else {
      const line = after();
      next = headings.find((h) => h.index >= line);
    }
    // the '' that a final newline leaves after split is not a line to append behind
    const end = lines[lines.length - 1] === '' ? lines.length : lines.length + 1;
    return next ? next.index + 1 : end;
  }

  /** Swaps the old TOC heading and its link list for `toc`; other lines stay untouched. */
  private replaceTOC(documentId: string, lines: string[], old: ParsedHeading, toc: string[]): void {
    const { end, hasList } = tocExtent(lines, old);
    const eol = lines[old.index].endsWith('\r') ? '\r' : '';
    const gap = !hasList && lines[end]?.trim() ? [''] : [];
    const replacement = [...toc, ...gap].map((line) => line + eol);
    this.replaceLines(documentId, old.index + 1, end, replacement);
  }

  /**
   * Get detailed document statistics
   */
  getStatistics(documentId: string): {
    lineCount: number;
    wordCount: number;
    charCount: number;
    headingCount: number;
    codeBlockCount: number;
    linkCount: number;
    imageCount: number;
    listItemCount: number;
  } {
    const content = this.getContent(documentId, 'text') as string;
    const lines = content.split('\n');

    // Count headings
    const headings = this.getTableOfContents(documentId);

    // Count code blocks
    const codeBlocks = this.extractCodeBlocks(documentId);

    // Count links
    const links = this.extractLinks(documentId);

    // Count images
    const images = this.extractImages(documentId);

    // Count list items
    let listItemCount = 0;
    for (const line of lines) {
      if (isListItem(line)) {
        listItemCount++;
      }
    }

    // Count words (split by whitespace, filter empty)
    const words = content.split(/\s+/).filter((w) => w.length > 0);

    return {
      lineCount: lines.length,
      wordCount: words.length,
      charCount: content.length,
      headingCount: headings.length,
      codeBlockCount: codeBlocks.length,
      linkCount: links.length,
      imageCount: images.length,
      listItemCount
    };
  }

  /**
   * Validate markdown syntax
   */
  validateMarkdown(documentId: string): {
    valid: boolean;
    errors: Array<{ line: number; message: string }>;
    anchors: number;
  } {
    const content = this.getContent(documentId, 'text') as string;
    const lines = content.split('\n');
    const errors: Array<{ line: number; message: string }> = [];

    const { literal, fences, unclosed } = scanLiteral(lines);

    for (let i = 0; i < lines.length; i++) {
      if (literal[i]) continue;
      const line = maskInlineCode(lines[i]);

      // Check for malformed headings (# without space)
      // (a lone `#word` line is a tag, not a heading)
      if (/^#{1,6}[^\s#]/.test(line) && !/^#[\w-]+$/.test(line)) {
        errors.push({
          line: i + 1,
          message: 'Heading should have space after #'
        });
      }

      // Check for malformed links [text](url); an open url may continue on the next line
      const openUrl = /\[[^\]]+\]\([^)]*$/.test(line) && !lines[i + 1]?.trim();
      if (openUrl || /\[[^\]]+\$\([^)]+\)/.test(line)) {
        errors.push({
          line: i + 1,
          message: 'Malformed link syntax'
        });
      }
    }

    // Check if code block was left open
    if (fences.some((fence) => fence.unterminated)) {
      errors.push({
        line: lines.length,
        message: 'Unclosed code block'
      });
    }
    if (unclosed) {
      errors.push({ line: unclosed.line + 1, message: `Unclosed ${unclosed.name}` });
    }

    const { anchors, broken } = this.checkAnchors(documentId, lines);
    errors.push(...broken);
    errors.sort((a, b) => a.line - b.line);

    return {
      valid: errors.length === 0,
      errors,
      anchors
    };
  }

  /** Links to '#anchor' against heading slugs and explicit ids; case is not compared */
  private checkAnchors(
    documentId: string,
    lines: string[]
  ): { anchors: number; broken: Array<{ line: number; message: string }> } {
    const links = this.extractLinks(documentId)
      .map((l) => ({ line: l.line, url: /^<?#([^\s>]*)/.exec(l.url)?.[1] }))
      .filter((l): l is { line: number; url: string } => !!l.url && !/^(top$|L\d)/.test(l.url));
    if (links.length === 0) return { anchors: 0, broken: [] };
    const explicit = lines.join('\n').matchAll(/\{#([^}\s]+)\}|\b(?:id|name)=["']?([^"'\s>]+)/g);
    // headings inside quotes and list items have anchors too
    const nested = /^\s*(?:(?:>|[-*+]|\d+[.)])\s*)+(?=#{1,6}\s)/;
    const targets = new Set(
      [
        ...slugs(parseHeadings(lines.map((l) => l.replace(nested, ''))).map((h) => h.text)),
        ...slugs(parseHeadings(lines).map((h) => h.text)),
        ...[...explicit].map((m) => m[1] ?? m[2])
      ].map((t) => t.toLowerCase())
    );
    const decode = (url: string) => {
      try {
        return decodeURIComponent(url);
      } catch {
        return url;
      }
    };
    const broken = links
      .filter((l) => !targets.has(decode(l.url).toLowerCase()))
      .map((l) => ({ line: l.line, message: `no heading for link #${l.url}` }));
    return { anchors: links.length, broken };
  }

  /**
   * Undo last operation using TipTap's native history
   */
  undo(documentId: string): boolean {
    const editor = this.getEditor(documentId);

    const canUndo = editor.canUndo();
    if (!canUndo) {
      log.info(`Cannot undo - at beginning of history`);
      return false;
    }

    const success = editor.undo();
    if (success) {
      log.info(`Undo operation successful`);
    }
    return success;
  }

  /**
   * Redo last undone operation using TipTap's native history
   */
  redo(documentId: string): boolean {
    const editor = this.getEditor(documentId);

    const canRedo = editor.canRedo();
    if (!canRedo) {
      log.info(`Cannot redo - at end of history`);
      return false;
    }

    const success = editor.redo();
    if (success) {
      log.info(`Redo operation successful`);
    }
    return success;
  }

  /**
   * Get history info - TipTap manages history internally
   */
  getHistoryInfo(documentId: string): { canUndo: boolean; canRedo: boolean } {
    const editor = this.getEditor(documentId);

    return {
      canUndo: editor.canUndo(),
      canRedo: editor.canRedo()
    };
  }

  /**
   * List all active documents
   */
  listDocuments(): string[] {
    return Array.from(this.documents.keys());
  }

  // ============================================================================
  // P3: Diff Operations
  // ============================================================================

  /**
  /** Line numbers that differ from the text at create/set_content/load */
  getChangedLines(documentId: string): Array<number> {
    const content = this.getContent(documentId, 'text') as string;
    const baseline = this.documents.get(documentId)?.baselineText ?? '';
    return changedLines(baseline.split('\n'), content.split('\n'));
  }

  /**
   * Apply minimal diff/patch to transform source to target
   */
  applyPatch(
    documentId: string,
    patch: {
      operations: Array<
        | { type: 'insert'; line: number; content: string }
        | { type: 'delete'; line: number }
        | { type: 'replace'; line: number; content: string }
      >;
    }
  ): void {
    const { operations } = patch;
    const byLine = this.groupPatchByLine(documentId, operations);

    // One transaction over the original line numbers: a step per operation is quadratic
    const editor = this.getEditor(documentId);
    const nodes = lineNodes(editor.state.doc);
    const changes: BlockChange[] = [];
    const appended: string[] = [];
    let deleted = 0;
    for (const line of [...byLine.keys()].sort((a, b) => a - b)) {
      const { inserts, change } = byLine.get(line)!;
      const target = nodes[line - 1];
      if (!target) {
        appended.push(...inserts);
        continue;
      }
      if (change?.type === 'delete' && inserts.length === 0) deleted++;
      const text = change && (change.type === 'replace' ? change.content : null);
      changes.push(...patchedLine(target.node, target.offset, inserts, text));
    }
    const tr = editor.state.tr;
    const added = splitLines(appended);
    if (deleted === nodes.length) {
      // no original line survives: a document needs at least one paragraph at every step
      tr.replaceWith(0, tr.doc.content.size, paragraphsFor(added.length ? added : ['']));
    } else {
      applyBlocks(tr, changes);
      if (added.length) tr.insert(tr.doc.content.size, paragraphsFor(added));
    }
    if (tr.docChanged) editor.dispatch(tr);

    log.info(`Applied patch with ${operations.length} operations`);
  }

  /** Validate every operation against the current document before any is applied */
  private groupPatchByLine(
    documentId: string,
    operations: Array<
      | { type: 'insert'; line: number; content: string }
      | { type: 'delete'; line: number }
      | { type: 'replace'; line: number; content: string }
    >
  ) {
    type Change = { type: 'delete' } | { type: 'replace'; content: string };
    const lineCount = Math.max(1, lineNodes(this.getEditor(documentId).state.doc).length);
    const byLine = new Map<number, { inserts: string[]; change?: Change }>();
    operations.forEach((op, i) => {
      const fail = (why: string) => {
        throw new PositionError(`operation ${i + 1} (${op.type} line ${op.line}): ${why}`);
      };
      const max = op.type === 'insert' ? lineCount + 1 : lineCount;
      if (!isLine(op.line, max)) {
        fail(`line out of range (1-${max})`);
      }
      const group = byLine.get(op.line) ?? { inserts: [] };
      byLine.set(op.line, group);
      if (op.type === 'insert') group.inserts.push(op.content);
      else if (group.change) fail('this line is already deleted or replaced by another operation');
      else group.change = op;
    });
    return byLine;
  }

  // ============================================================================
  // Text Transformation Operations
  // ============================================================================

  /**
   * Transform text in range, line by line so line breaks and block types survive
   */
  transformText(documentId: string, range: Range, transformation: Transformation): void {
    this.getTextInRange(documentId, range); // validates the range
    const { from, to } = range;
    const lines = this.getLines(documentId, from.line, to.line);
    const edits = lines.map((lineText, i) => {
      const line = from.line + i;
      const max = stripCR(lineText).length + 1;
      const start = Math.min(line === from.line ? from.column : 1, max);
      const end = Math.min(line === to.line ? to.column : max, max);
      return {
        range: { from: { line, column: start }, to: { line, column: end } },
        text: TRANSFORMS[transformation](lineText.slice(start - 1, end - 1))
      };
    });
    this.replaceRanges(documentId, edits);
    log.info(`Transformed text with ${transformation} in document ${documentId}`);
  }

  /**
   * Sort lines in range
   */
  sortLines(documentId: string, startLine: number, endLine: number, descending = false): void {
    this.lineBlock(documentId, startLine, endLine);
    const lines = this.getLines(documentId, startLine, endLine);
    const sorted = lines.map(stripCR).sort();
    if (descending) sorted.reverse();

    this.replaceLines(documentId, startLine, endLine, keepEndings(lines, sorted), true);

    log.info(
      `Sorted lines ${startLine}-${endLine} ${descending ? 'descending' : 'ascending'} in document ${documentId}`
    );
  }

  /**
   * Remove duplicate lines in range
   */
  deduplicateLines(documentId: string, startLine: number, endLine: number): void {
    const { block } = this.lineBlock(documentId, startLine, endLine);
    const seen = new Set<string>();
    // Delete only the repeats, so the kept lines stay untouched
    const repeats = block.flatMap(({ node, offset }): BlockChange[] => {
      const text = node.textContent;
      if (!seen.has(text)) {
        seen.add(text);
        return [];
      }
      return [{ offset, node, next: null, ranges: [offset, node.nodeSize, 0] }];
    });
    const editor = this.getEditor(documentId);
    const tr = editor.state.tr;
    // one step: per-line deletions could merge in history into an undo that lost a line
    applyBlocks(tr, repeats);
    if (tr.docChanged) editor.dispatch(tr);

    log.info(
      `Deduplicated lines ${startLine}-${endLine} (removed ${repeats.length} duplicates) in document ${documentId}`
    );
  }

  /**
   * Cleanup all editors
   */
  cleanup(): void {
    const ids = [...this.documents.keys()];
    this.documents.clear();
    ids.forEach((id) => emitLifecycle('deleted', id));
    log.info('Cleaned up all documents');
  }
}

// Export singleton instance
export const tiptapClient = new TipTapClient();
