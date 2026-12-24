/** Quoted text ("anchors") resolved to positions, for every tool that takes one. */

import { tiptapClient } from '../tiptap/client.js';
import { findHeadingIndex } from './headings.js';

export type Position1 = { line: number; column: number };
export type Anchor = {
  find: string;
  occurrence?: number;
  within?: string;
  /** also take everything up to the next match of this text */
  through?: string;
  /**
   * The text of an insert, which may name the heading of `within` itself: the section body leaves
   * that line out.
   */
  insert?: { side: 'before' | 'after'; text: string };
};

export function offsetToPosition(text: string, offset: number): Position1 {
  const before = text.slice(0, offset).split('\n');
  return { line: before.length, column: before[before.length - 1].length + 1 };
}

/** Body range of a section: lines after the heading up to the next heading of same or higher level. */
export function sectionBounds(documentId: string, text: string, within: string): [number, number] {
  const toc = tiptapClient.getTableOfContents(documentId);
  const index = findHeadingIndex(toc, within);
  const next = toc.slice(index + 1).find((h) => h.level <= toc[index].level);
  const lineStarts = [0];
  for (let i = 0; i < text.length; i++) if (text[i] === '\n') lineStarts.push(i + 1);
  const start = lineStarts[toc[index].endLine] ?? text.length;
  const end = next ? lineStarts[next.line - 1] : text.length;
  return [start, end];
}

function findAll(text: string, find: string, from: number, to: number): number[] {
  const hits: number[] = [];
  let at = text.indexOf(find, from);
  while (at !== -1 && at + find.length <= to) {
    hits.push(at);
    at = text.indexOf(find, at + 1);
  }
  return hits;
}

export const snippet = (s: string) => (s.length > 80 ? s.slice(0, 77) + '...' : s);

/** Characters a quote often gets wrong: curly quotes, and any whitespace for any other */
const plainChar = (c: string): string =>
  /\s/.test(c) ? ' ' : /[\u2018-\u201B]/.test(c) ? "'" : /[\u201C-\u201F]/.test(c) ? '"' : c;

/** `text` with plain quotes and single spaces; `at[i]` is where its i-th character came from */
function plain(text: string, from: number, to: number): { out: string; at: number[] } {
  let out = '';
  const at: number[] = [];
  for (let i = from; i < to; i++) {
    const c = plainChar(text[i]);
    if (c === ' ' && out.endsWith(' ')) continue;
    out += c;
    at.push(i);
  }
  return { out, at };
}

const MAX_QUOTED = 400;

/** A JSON string that shows which quote and space characters are meant */
const exact = (s: string): string =>
  JSON.stringify(s).replace(
    /[\u2018-\u201F]|[^\S ]/g,
    (c) => `\\u${c.charCodeAt(0).toString(16).padStart(4, '0')}`
  );

/**
 * For a quote with no match: where the text differs from it only in whitespace or quote characters,
 * if that is one place. It is only reported, never used.
 */
export function nearQuote(
  text: string,
  find: string,
  from = 0,
  to = text.length,
  oneLine = false
): string {
  const needle = plain(find, 0, find.length).out.trim();
  if (!needle) return '';
  const hay = plain(text, from, to);
  const hit = hay.out.indexOf(needle);
  if (hit === -1 || hay.out.indexOf(needle, hit + 1) !== -1) return '';
  const start = hay.at[hit];
  const end = hay.at[hit + needle.length - 1] + 1;
  const found = text.slice(start, end);
  if (oneLine && found.includes('\n')) return '';
  const a = offsetToPosition(text, start);
  const where = `${a.line}:${a.column}`;
  const quoted = exact(found);
  if (quoted.length > MAX_QUOTED) {
    const b = offsetToPosition(text, end);
    return `\nOnly whitespace or quote characters differ from the text at ${where} to ${b.line}:${b.column}`;
  }
  return `\nOnly whitespace or quote characters differ from the text at ${where}; send exactly ${quoted}`;
}

function nearestLines(text: string, find: string): string[] {
  const words = new Set(find.toLowerCase().split(/\s+/).filter(Boolean));
  return text
    .split('\n')
    .map((line) => ({
      line,
      score: line
        .toLowerCase()
        .split(/\s+/)
        .filter((w) => words.has(w)).length
    }))
    .filter((c) => c.score > 0)
    .sort((a, b) => b.score - a.score)
    .slice(0, 3)
    .map((c) => `  ${snippet(c.line.trim())}`);
}

/** Names the matches (1-based occurrence) that are an entire line */
function wholeLineNote(text: string, hits: number[], length: number): string {
  const whole = hits.flatMap((h, i) => {
    const starts = h === 0 || text[h - 1] === '\n';
    const ends = /^\r?(\n|$)/.test(text.slice(h + length, h + length + 2));
    return starts && ends ? [i + 1] : [];
  });
  if (whole.length === 0) return '';
  const verb = whole.length === 1 ? 'is a whole line' : 'are whole lines';
  return `\noccurrence ${whole.slice(0, 5).join(', ')} ${verb}`;
}

const LISTED_MATCHES = 10;
const AROUND = 40;

/** One row per match: where it is, the occurrence that picks it, and its line */
function describeMatches(text: string, hits: number[], length: number): string {
  const places = hits.slice(0, LISTED_MATCHES).map((h) => offsetToPosition(text, h));
  const rows = places.map(({ line, column }, i) => {
    const h = hits[i];
    const before = text.slice(h - column + 1, h).slice(-AROUND);
    const [match] = text.slice(h, h + length).split('\n');
    const after = text
      .slice(h + match.length)
      .split('\n')[0]
      .slice(0, AROUND);
    // only matches that share a line need to be told apart inside it
    const shared = places.filter((p) => p.line === line).length > 1;
    const shown = shared ? `«${snippet(match)}»` : snippet(match);
    return `  ${line}:${column}  occurrence ${i + 1}: ${before}${shown}${after}`;
  });
  if (hits.length > LISTED_MATCHES) rows.push(`  (${hits.length - LISTED_MATCHES} more)`);
  return rows.join('\n');
}

interface HeadingLine {
  line: number;
  /** the underline of a setext heading is below `line` */
  endLine: number;
  title: string;
  text: string;
  start: number;
}

function headingLineOf(documentId: string, text: string, within: string): HeadingLine {
  const toc = tiptapClient.getTableOfContents(documentId);
  const { line, endLine, text: title } = toc[findHeadingIndex(toc, within)];
  const lines = text.split('\n');
  const start = lines.slice(0, line - 1).reduce((n, l) => n + l.length + 1, 0);
  return { line, endLine, title, text: lines[line - 1].trimEnd(), start };
}

/** An insert goes into the line at the quote: only a line break keeps it off the heading */
const ownLine = ({ side, text }: NonNullable<Anchor['insert']>): boolean =>
  side === 'after' ? text.startsWith('\n') : text.endsWith('\n');

/** Offset of `find` if it names the heading line itself and the insert stays off the heading */
function onHeadingLine(documentId: string, text: string, anchor: Anchor): number[] {
  const { find, within, insert, occurrence = 1 } = anchor;
  if (!within || !insert || !ownLine(insert) || occurrence !== 1) return [];
  const heading = headingLineOf(documentId, text, within);
  const after = insert.side === 'after';
  // after a setext title would be above its underline
  if (after && heading.endLine !== heading.line) return [];
  const whole = find === heading.text;
  const title = after && find === heading.title && heading.text.endsWith(find);
  if (!whole && !title) return [];
  return [heading.start + heading.text.lastIndexOf(find)];
}

/** For a quote that is only in the heading line of `within`, which is not searched */
function headingNote(documentId: string, text: string, anchor: Anchor): string {
  const { find, within, insert } = anchor;
  if (!within) return '';
  const heading = headingLineOf(documentId, text, within);
  if (!heading.text.includes(find)) return '';
  const where = `\nwithin searches below its heading; the quote is on the heading line L${heading.line}`;
  if (insert?.side === 'after' && heading.endLine !== heading.line) {
    return `${where}, a setext heading: use insert_lines {line: ${heading.endLine + 1}}`;
  }
  const lineBreak =
    insert && !ownLine(insert)
      ? `, and ${insert.side === 'after' ? 'start' : 'end'} text with a line break to keep it off the heading`
      : '';
  return `${where}: drop within${lineBreak}`;
}

function missHint(text: string, find: string, from: number, to: number, scope = text): string {
  const quote = nearQuote(text, find, from, to);
  if (quote) return quote;
  const near = nearestLines(scope, find);
  return near.length ? `\nNearest candidates:\n${near.join('\n')}` : '';
}

function throughEnd(text: string, from: number, to: number, through: string): number {
  const [hit] = findAll(text, through, from, to);
  if (hit !== undefined) return hit + through.length;
  const hint = missHint(text, through, from, to, text.slice(from, to));
  throw new Error(`no match for through "${snippet(through)}" after the start${hint}`);
}

/** Resolve a unique anchor match to its start/end line:column positions. */
export function resolveAnchor(
  documentId: string,
  anchor: Anchor
): { from: Position1; to: Position1 } {
  const { find, occurrence, within } = anchor;
  if (!find) throw new Error('find must not be empty');
  if (anchor.through === '') throw new Error('through is empty; quote the last words to include');
  const text = tiptapClient.getContent(documentId, 'text');
  const [lo, hi] = within ? sectionBounds(documentId, text, within) : [0, text.length];
  const found = findAll(text, find, lo, hi);
  const hits = found.length > 0 ? found : onHeadingLine(documentId, text, anchor);
  if (hits.length === 0) {
    const hint = headingNote(documentId, text, anchor) || missHint(text, find, lo, hi);
    throw new Error(`no match for "${snippet(find)}"${within ? ` within "${within}"` : ''}${hint}`);
  }
  if (occurrence === undefined && hits.length > 1) {
    throw new Error(
      `${hits.length} matches; pass occurrence (1-based) in params, or quote more of the line in find:\n${describeMatches(text, hits, find.length)}${wholeLineNote(text, hits, find.length)}`
    );
  }
  const n = occurrence ?? 1;
  if (n < 1 || n > hits.length) throw new Error(`occurrence ${n} out of range (1-${hits.length})`);
  const at = hits[n - 1];
  const end = at + find.length;
  const last = anchor.through != null ? throughEnd(text, end, hi, anchor.through) : end;
  return { from: offsetToPosition(text, at), to: offsetToPosition(text, last) };
}
