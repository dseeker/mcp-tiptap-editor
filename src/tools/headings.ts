/** The one heading resolver behind `path`, `within` and `heading`. */

import { UserError } from 'fastmcp';

export type Heading = { text: string; level: number; line: number; endLine: number };

const norm = (s: string) => s.trim().toLowerCase();
const MARKED = /^(#{1,6})\s+(.*)$/;
const LISTED = 20;

/** `segment` is heading text, or '## text' which also fixes the level. */
function isNamed(heading: Heading, segment: string): boolean {
  const text = norm(heading.text);
  if (text === norm(segment)) return true;
  const marked = MARKED.exec(norm(segment));
  return marked !== null && marked[1].length === heading.level && marked[2] === text;
}

function parentOf(toc: Heading[], index: number): number {
  let j = index - 1;
  while (j >= 0 && toc[j].level >= toc[index].level) j--;
  return j;
}

/** Every '>' separates a parent from its direct child. */
function isChain(toc: Heading[], index: number, parts: string[]): boolean {
  let at = index;
  for (let i = parts.length - 1; i >= 0; i--) {
    if (at < 0 || !isNamed(toc[at], parts[i])) return false;
    at = parentOf(toc, at);
  }
  return true;
}

/** Like isChain, but any '>' may also be part of a heading's text (e.g. "Use <T>"). */
function isLooseChain(toc: Heading[], index: number, path: string): boolean {
  if (index < 0) return false;
  if (isNamed(toc[index], path)) return true;
  for (let at = path.indexOf('>'); at !== -1; at = path.indexOf('>', at + 1)) {
    if (!isNamed(toc[index], path.slice(at + 1))) continue;
    if (isLooseChain(toc, parentOf(toc, index), path.slice(0, at))) return true;
  }
  return false;
}

/** `literalToo`: a heading titled exactly `path` also counts when a chain matches. */
function matchExact(toc: Heading[], path: string, literalToo: boolean): number[] {
  const parts = path.split('>');
  const where = (test: (i: number) => boolean) => toc.flatMap((_, i) => (test(i) ? [i] : []));
  const strict = where((i) => isChain(toc, i, parts));
  if (parts.length === 1) return strict;
  if (strict.length > 0) {
    return literalToo ? where((i) => strict.includes(i) || isNamed(toc[i], path)) : strict;
  }
  return where((i) => isLooseChain(toc, i, path));
}

/** Exact matches, else 'Title#2' picks the second heading matching 'Title'. */
function matchPath(toc: Heading[], path: string, literalToo: boolean): number[] {
  const hits = matchExact(toc, path, literalToo);
  const ordinal = /^(.*)#(\d+)\s*$/.exec(path);
  if (hits.length > 0 || !ordinal) return hits;
  return matchExact(toc, ordinal[1], literalToo).slice(Number(ordinal[2]) - 1, Number(ordinal[2]));
}

function nearestHeadings(toc: Heading[], path: string): string {
  const words = new Set(
    norm(path)
      .split(/[\s>]+/)
      .filter(Boolean)
  );
  return toc
    .map((h) => ({
      h,
      score: norm(h.text)
        .split(/\s+/)
        .filter((w) => words.has(w)).length
    }))
    .sort((a, b) => b.score - a.score)
    .slice(0, 5)
    .map(({ h }) => `  L${h.line} ${h.text}`)
    .join('\n');
}

/** For a path that goes on below the one heading its start names: the part that works */
function partOfPath(toc: Heading[], path: string): string {
  const parts = path.split('>').map((part) => part.trim());
  for (let n = parts.length - 1; n > 0; n--) {
    const start = parts.slice(0, n).join(' > ');
    if (matchPath(toc, start, false).length !== 1) continue;
    return `"${start}" has no heading "${parts[n]}" under it (a path names headings only); for within use "${start}"`;
  }
  return '';
}

/** Index in `toc` of the one heading `path` names; throws when none or several do. */
export function findHeadingIndex(
  toc: Heading[],
  path: string,
  { literalToo = false } = {}
): number {
  const hits = matchPath(toc, path, literalToo);
  if (hits.length === 1) return hits[0];
  if (hits.length === 0) {
    const stop = partOfPath(toc, path);
    const near = nearestHeadings(toc, path);
    const lines = [`heading not found: "${path}"`, stop, near && `Nearest headings:\n${near}`];
    throw new UserError(lines.filter(Boolean).join('\n'));
  }
  const shown = hits.slice(0, LISTED);
  const lines = shown.map((i) => toc[i].line).join(', ');
  const list = shown.map((i) => `  L${toc[i].line} ${toc[i].text}`).join('\n');
  throw new UserError(
    `${hits.length} headings match "${path}": ambiguous (lines ${lines}); use 'Parent > Child' or '${path}#2' (2nd match) to disambiguate:\n${list}`
  );
}

/** 'A > B' for the headings enclosing a 1-based line; '' above the first heading. */
export function headingPath(toc: Heading[], line: number): string {
  const stack: Heading[] = [];
  for (const heading of toc) {
    if (heading.line > line) break;
    while (stack.length > 0 && stack[stack.length - 1].level >= heading.level) stack.pop();
    stack.push(heading);
  }
  return stack.map((h) => h.text).join(' > ');
}
