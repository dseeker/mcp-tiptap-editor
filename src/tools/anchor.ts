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

function describeMatches(text: string, hits: number[], length: number): string {
  return hits
    .slice(0, 5)
    .map((h) => {
      const p = offsetToPosition(text, h);
      const around = text.slice(Math.max(0, h - 30), h + length + 30).replace(/\n/g, ' ');
      return `  ${p.line}:${p.column}  ...${around}...`;
    })
    .join('\n');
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
  const hits = findAll(text, find, lo, hi);
  if (hits.length === 0) {
    const hint = missHint(text, find, lo, hi);
    throw new Error(`no match for "${snippet(find)}"${within ? ` within "${within}"` : ''}${hint}`);
  }
  if (occurrence === undefined && hits.length > 1) {
    throw new Error(
      `${hits.length} matches; pass occurrence (1-based) or add more context:\n${describeMatches(text, hits, find.length)}${wholeLineNote(text, hits, find.length)}`
    );
  }
  const n = occurrence ?? 1;
  if (n < 1 || n > hits.length) throw new Error(`occurrence ${n} out of range (1-${hits.length})`);
  const at = hits[n - 1];
  const end = at + find.length;
  const last = anchor.through != null ? throughEnd(text, end, hi, anchor.through) : end;
  return { from: offsetToPosition(text, at), to: offsetToPosition(text, last) };
}
