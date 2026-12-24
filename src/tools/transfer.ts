/**
 * Copying or moving text to another place in one call. Whole lines land as a block with a blank line
 * around it, part of a line lands inside a line with a space around it; what is cut leaves no doubled
 * blank line or space behind.
 */

import { UserError } from 'fastmcp';
import { tiptapClient } from '../tiptap/client.js';
import { scanLiteral } from '../tiptap/literal.js';
import { resolveAnchor, type Position1 } from './anchor.js';
import { receipt, type Transfer } from './changes.js';
import { headingPath } from './headings.js';
import {
  blankAfter,
  bodyOf,
  isBlank,
  leadingBlanks,
  resolveSection,
  save,
  trimBlankEnd
} from './section.js';

export interface Selection {
  from: Position1;
  to: Position1;
}
export interface Destination {
  into?: string[];
  at?: 'start' | 'end';
  after?: string;
  /** heading that `after` is searched in; for pasting only, a copy uses it for its source */
  within?: string;
  occurrence?: number;
  toDocumentId?: string;
}

/** Lines to take out (0-based, `to` exclusive) and blocks to put in front of a line */
interface Plan {
  cut?: { from: number; to: number };
  puts: { index: number; block: string[] }[];
}

const INSIDE = 'the destination is inside the text to cut';

const LIST_ITEM = /^\s*([-*+]|\d+[.)])\s/;
const TABLE_ROW = /^\s*\|/;
/** Neighbours that a blank line would tear apart: items of a list, rows of a table */
const together = (a: string, b: string): boolean =>
  [LIST_ITEM, TABLE_ROW].some((kind) => kind.test(a) && kind.test(b));

/** Applies the plan; `at` gives the 0-based first line of each block in the result */
function rebuild(lines: string[], { cut, puts }: Plan): { lines: string[]; at: number[] } {
  const out: string[] = [];
  const at: number[] = [];
  let open = false; // a block was put last, nothing after it yet
  const separate = (next: string) => {
    const last = out[out.length - 1];
    if (last === undefined || isBlank(last) || isBlank(next) || together(last, next)) return;
    out.push(blankAfter(out));
  };
  for (let i = 0; i <= lines.length; i++) {
    for (const put of puts.filter((p) => p.index === i)) {
      separate(put.block[0]);
      at.push(out.length);
      out.push(...put.block);
      open = true;
    }
    if (i === lines.length) break;
    if (cut && i >= cut.from && i < cut.to) continue;
    if (open) separate(lines[i]);
    open = false;
    out.push(lines[i]);
  }
  return { lines: out, at };
}

/** The lines to remove with a block, so that the blank lines around it do not add up */
function cutSpan(lines: string[], from: number, to: number): { from: number; to: number } {
  const above = from === 0 || isBlank(lines[from - 1]);
  if (!above) return { from, to };
  const end = to + leadingBlanks(lines.slice(to)).length;
  if (end < lines.length) return { from, to: end };
  // the last block of the file: the blank lines above it go, those at the end stay
  return { from: trimBlankEnd(lines.slice(0, from)).length, to };
}

const afterAnchor = ({ after = '', within, occurrence }: Destination) => ({
  find: after,
  within,
  occurrence
});

/** Line indexes a block goes in front of: right after the last text line before the place */
function blockTargets(id: string, lines: string[], to: Destination): number[] {
  const afterText = (end: number) => trimBlankEnd(lines.slice(0, end)).length;
  if (to.after !== undefined) return [resolveAnchor(id, afterAnchor(to)).to.line];
  if (!to.into?.length) return [afterText(lines.length)];
  const indexes = to.into.map((path) => {
    const s = resolveSection(id, path);
    return to.at === 'start' ? s.headingEnd : afterText(Math.min(s.end, lines.length));
  });
  // the end of a chapter and of its last subsection are one place
  return [...new Set(indexes)].sort((a, b) => a - b);
}

const WORD_GAP = /^[\s.,;:!?)\]}]/;

/** `text` with the spaces it needs between `left` and `right` */
function fitted(left: string, text: string, right: string): string {
  const before = left === '' || /[\s([{]$/.test(left) || WORD_GAP.test(text) ? '' : ' ';
  const after = right === '' || WORD_GAP.test(right) || /\s$/.test(text) ? '' : ' ';
  return before + text + after;
}

/** What is left of a line when the text between the two halves is cut */
function joined(left: string, right: string): string {
  if (right.trim() === '') return left.trimEnd() + (right.endsWith('\r') ? '\r' : '');
  if (left === '') return right.trimStart();
  return /\s$/.test(left) ? left + right.replace(/^[ \t]+/, '') : left + right;
}

/** Puts `text` right behind the position, in `lines` */
function putInline(lines: string[], place: Position1, text: string): void {
  const line = lines[place.line - 1];
  const left = line.slice(0, place.column - 1);
  const right = line.slice(place.column - 1);
  lines.splice(place.line - 1, 1, ...(left + fitted(left, text, right) + right).split('\n'));
}

function takeInline(lines: string[], { from, to }: Selection): void {
  const left = lines[from.line - 1].slice(0, from.column - 1);
  const right = lines[to.line - 1].slice(to.column - 1);
  lines.splice(from.line - 1, to.line - from.line + 1, joined(left, right));
}

const upTo = (a: Position1, b: Position1) =>
  a.line < b.line || (a.line === b.line && a.column <= b.column);

/** Moves part of a line right behind quoted text of the same document */
function moveInline(id: string, sel: Selection, text: string, to: Destination): void {
  const { lines, eol } = bodyOf(id);
  const place = resolveAnchor(id, afterAnchor(to)).to;
  const earlier = upTo(place, sel.from);
  if (!earlier && !upTo(sel.to, place)) throw new UserError(INSIDE);
  // the later edit first, so that the positions of the earlier one stay valid
  if (earlier) takeInline(lines, sel);
  putInline(lines, place, text);
  if (!earlier) takeInline(lines, sel);
  save(id, lines, eol);
}

/** Whether the selection starts and ends with its lines, spaces aside */
function isWholeLines(lines: string[], { from, to }: Selection): boolean {
  const before = lines[from.line - 1].slice(0, from.column - 1);
  const after = (lines[to.line - 1] ?? '').slice(to.column - 1);
  return isBlank(before) && isBlank(after);
}

/** A block that opens a code fence and does not close it would swallow the text after it */
function assertFencesClosed(block: string[]): void {
  if (scanLiteral(block).fences.some((f) => f.unterminated)) {
    throw new UserError('the text opens a code fence but does not close it; include its last line');
  }
}

const trimBlank = (block: string[]) => trimBlankEnd(block).slice(leadingBlanks(block).length);

/** Puts in a copy or a paste, and says where it is */
function place(target: string, text: string, whole: boolean, to: Destination): string {
  const { lines, eol } = bodyOf(target);
  if (!whole && to.after !== undefined) {
    const at = resolveAnchor(target, afterAnchor(to)).to;
    putInline(lines, at, text.trim());
    save(target, lines, eol);
    return `${at.line}:${at.column} (${seam(target, at)})`;
  }
  const block = trimBlank(whole ? text.split('\n') : text.trim().split('\n'));
  if (block.length === 0) throw new UserError('the text is blank');
  assertFencesClosed(block);
  const indexes = blockTargets(target, lines, to);
  const result = rebuild(lines, { puts: indexes.map((index) => ({ index, block })) });
  save(target, result.lines, eol);
  return landed(target, result.at, block);
}

/** Where the blocks are now, in enough detail that nobody has to read the lines again */
function landed(id: string, at: number[], block: string[]): string {
  const toc = tiptapClient.getTableOfContents(id);
  const places = at.map((i) => {
    const path = headingPath(toc, i);
    return `L${i + 1}-${i + block.length}${path ? ` [${path}]` : ''}`;
  });
  return `${places.join(', ')}, set off by blank lines`;
}

/** A cut with no destination, with its receipt */
export function cutAway(id: string, sel: Selection): string {
  const whole = isBlock(id, sel);
  const block = whole ? trimBlank(bodyOf(id).lines.slice(sel.from.line - 1, sel.to.line)) : null;
  return proven('cut', block, id, id, () => cutOut(id, sel));
}

/** Takes the selection out, for a cut, and says what is left there */
export function cutOut(id: string, sel: Selection): string {
  const { lines, eol } = bodyOf(id);
  if (!isWholeLines(lines, sel)) {
    takeInline(lines, sel);
    save(id, lines, eol);
    return seam(id, sel.from);
  }
  const span = cutSpan(lines, sel.from.line - 1, sel.to.line);
  save(id, rebuild(lines, { cut: span, puts: [] }).lines, eol);
  return 'no blank line left over';
}

/** Moves a selection to other places of the same document, in one edit */
function moveBlock(id: string, sel: Selection, whole: boolean, to: Destination): string {
  const { lines, eol } = bodyOf(id);
  let [first, end] = [sel.from.line - 1, Math.min(sel.to.line, lines.length)];
  let block = lines.slice(first, end);
  if (whole) {
    first += leadingBlanks(block).length;
    block = trimBlank(block);
    end = first + block.length;
  } else {
    block = trimBlank(tiptapClient.getTextInRange(id, sel).trim().split('\n'));
  }
  if (block.length === 0) throw new UserError('the text is blank');
  assertFencesClosed(block);
  const indexes = blockTargets(id, lines, to);
  if (indexes.some((i) => i > first && i < end)) throw new UserError(INSIDE);
  let cut = { from: first + 1, to: end };
  if (whole) {
    cut = cutSpan(lines, first, end);
  } else {
    const left = lines[first].slice(0, sel.from.column - 1);
    lines[first] = joined(left, lines[end - 1].slice(sel.to.column - 1));
  }
  const result = rebuild(lines, { cut, puts: indexes.map((index) => ({ index, block })) });
  save(id, result.lines, eol);
  return landed(id, result.at, block);
}

/** Whether the selection covers whole lines, so that it is pasted as a block */
export const isBlock = (id: string, sel: Selection): boolean => isWholeLines(bodyOf(id).lines, sel);

const placeName = (id: string, to: Destination) =>
  (to.toDocumentId ?? id) === id ? '' : ` in '${to.toDocumentId}'`;

/** The text on both sides of a place where something was put in or taken out */
function seam(id: string, { line, column }: Position1): string {
  const text = tiptapClient.getLines(id, line, line)[0] ?? '';
  const [left, right] = [text.slice(0, column - 1), text.slice(column - 1)];
  return `now "${left.slice(-30)}${right.slice(0, 30)}"`;
}

/**
 * What a caller who miscounted needs to know: the paragraph, list, quote or code block goes on after
 * (or starts before) the selected lines.
 */
export function cutShort(id: string, sel: Selection): string {
  const { lines } = bodyOf(id);
  const block = lines.slice(sel.from.line - 1, sel.to.line);
  if (!isWholeLines(lines, sel) || block.length === 0) return '';
  const goesOn = (inside: string, outside: string | undefined) =>
    outside !== undefined && !isBlank(inside) && !isBlank(outside);
  const next = lines[sel.to.line];
  if (goesOn(block[block.length - 1], next) && !/^#{1,6}\s/.test(next)) {
    return `; not included: L${sel.to.line + 1} ${excerpt(next)} directly below`;
  }
  const previous = lines[sel.from.line - 2];
  if (goesOn(block[0], previous) && !/^#{1,6}\s/.test(previous)) {
    return `; not included: L${sel.from.line - 1} ${excerpt(previous)} directly above`;
  }
  return '';
}

const excerpt = (text: string) => {
  const line = text.trim().replace(/\s+/g, ' ');
  return line.length > 80 ? `"${line.slice(0, 38)}...${line.slice(-38)}"` : `"${line}"`;
};

/** Runs `change` and returns its text with the receipt; only whole lines can be receipted */
function proven(
  kind: Transfer,
  block: string[] | null,
  id: string,
  target: string,
  change: () => string
): string {
  const source = bodyOf(id).lines;
  const other = target === id ? undefined : bodyOf(target).lines;
  const said = change();
  if (!block) return said;
  return (
    said +
    receipt(
      kind,
      block,
      { before: source, after: bodyOf(id).lines },
      other && { before: other, after: bodyOf(target).lines }
    )
  );
}

/** Copies or moves the selection in one call and says where it went */
export function transfer(id: string, sel: Selection, to: Destination, cut: boolean): string {
  const target = to.toDocumentId ?? id;
  const text = tiptapClient.getTextInRange(id, sel);
  const whole = isBlock(id, sel);
  const what = `L${sel.from.line}-${sel.to.line} ${excerpt(text)}`;
  const missing = cutShort(id, sel);
  const block = whole ? trimBlank(bodyOf(id).lines.slice(sel.from.line - 1, sel.to.line)) : null;
  return proven(cut ? 'move' : 'copy', block, id, target, () => {
    let where: string;
    if (!cut || target !== id) {
      where = place(target, text, whole, to);
      if (cut) cutOut(id, sel);
    } else if (!whole && to.after !== undefined) {
      moveInline(id, sel, text.trim(), to);
      where = `after ${excerpt(to.after)}, spaces adjusted`;
    } else {
      where = moveBlock(id, sel, whole, to);
    }
    return `${cut ? 'Moved' : 'Copied'} ${what} to ${where}${placeName(id, to)}${missing}`;
  });
}

/** Pastes text at the destination; `whole`: it was copied as whole lines */
export function paste(id: string, text: string, whole: boolean, to: Destination): string {
  const target = to.toDocumentId ?? id;
  const block = whole ? trimBlank(text.split('\n')) : null;
  return proven(
    'paste',
    block,
    target,
    target,
    () => `Pasted ${excerpt(text)} at ${place(target, text, whole, to)}${placeName(id, to)}`
  );
}
