/**
 * What a call changed, found by comparing the document before and after: the line ranges for the
 * footer, a short echo of the new text, and the receipt of a move or copy.
 */

/** 0-based, end exclusive: lines [from, to) of the new text took the place of [oldFrom, oldTo) */
export interface Hunk {
  from: number;
  to: number;
  oldFrom: number;
  oldTo: number;
}

const MAX_CELLS = 4_000_000;
const MAX_HUNKS = 4;
/** Hunks with no more unchanged lines than this between them are one */
const JOIN_GAP = 2;

/** Pairs of equal lines of a longest common subsequence, in order */
function matches(a: string[], b: string[]): [number, number][] {
  const width = b.length + 1;
  const length = new Uint32Array((a.length + 1) * width);
  for (let i = a.length - 1; i >= 0; i--) {
    for (let j = b.length - 1; j >= 0; j--) {
      length[i * width + j] =
        a[i] === b[j]
          ? length[(i + 1) * width + j + 1] + 1
          : Math.max(length[(i + 1) * width + j], length[i * width + j + 1]);
    }
  }
  const pairs: [number, number][] = [];
  for (let i = 0, j = 0; i < a.length && j < b.length;) {
    if (a[i] === b[j]) pairs.push([i++, j++]);
    else if (length[(i + 1) * width + j] >= length[i * width + j + 1]) i++;
    else j++;
  }
  return pairs;
}

/** A pure insertion or removal among equal lines is reported as late as it can be */
function slid(hunk: Hunk, before: string[], after: string[]): Hunk {
  const h = { ...hunk };
  const inserted = h.oldFrom === h.oldTo;
  if (!inserted && h.from !== h.to) return h;
  const [text, start, end] = inserted
    ? [after, 'from' as const, 'to' as const]
    : [before, 'oldFrom' as const, 'oldTo' as const];
  while (h[end] < text.length && text[h[start]] === text[h[end]]) {
    h.from++;
    h.to++;
    h.oldFrom++;
    h.oldTo++;
  }
  return h;
}

/** The changed places; a single one spanning them all when there are many or the text is huge */
export function hunks(before: string[], after: string[]): Hunk[] {
  const max = Math.min(before.length, after.length);
  let head = 0;
  while (head < max && before[head] === after[head]) head++;
  let tail = 0;
  while (tail < max - head && before[before.length - 1 - tail] === after[after.length - 1 - tail]) {
    tail++;
  }
  const whole = { from: head, to: after.length - tail, oldFrom: head, oldTo: before.length - tail };
  if (whole.from === whole.to && whole.oldFrom === whole.oldTo) return [];
  const a = before.slice(head, whole.oldTo);
  const b = after.slice(head, whole.to);
  if (a.length * b.length > MAX_CELLS) return [whole];
  const out: Hunk[] = [];
  let [i, j] = [0, 0];
  for (const [x, y] of [...matches(a, b), [a.length, b.length]]) {
    if (x > i || y > j) {
      const next = { from: head + j, to: head + y, oldFrom: head + i, oldTo: head + x };
      const last = out[out.length - 1];
      if (last && next.from - last.to <= JOIN_GAP) {
        [last.to, last.oldTo] = [next.to, next.oldTo];
      } else out.push(next);
    }
    [i, j] = [x + 1, y + 1];
  }
  return out.length > MAX_HUNKS ? [whole] : out.map((h) => slid(h, before, after));
}

/** 'lines 5-5, 26-28' in the numbers of the new text; a removal is the line where it was */
export function ranges(changed: Hunk[], lineCount: number): string {
  return changed
    .map(({ from, to }) => {
      const first = Math.min(from + 1, Math.max(lineCount, 1));
      return `${first}-${Math.max(first, to)}`;
    })
    .join(', ');
}

const ECHO_LINES = 3;
const ECHO_CHARS = 200;

/** `line` cut to `width` around the first place where it differs from `old` */
function window(line: string, old: string, width: number): string {
  const text = line.replace(/\r$/, '');
  if (text.length <= width) return text;
  let same = 0;
  while (same < text.length && text[same] === old[same]) same++;
  const start = Math.max(0, Math.min(same - width / 4, text.length - width));
  const head = start > 0 ? '...' : '';
  const tail = start + width < text.length ? '...' : '';
  return `${head}${text.slice(start, start + width)}${tail}`;
}

/** The new text of the changed places, or the start of what was removed: at most 3 lines */
export function echoChange(before: string[], after: string[], changed: Hunk[]): string {
  const added = changed.flatMap((h) =>
    after
      .slice(h.from, h.to)
      .map((line, i) => ({ n: h.from + i + 1, line, old: before[h.oldFrom + i] ?? '' }))
      .filter((row) => row.line.trim() !== '')
  );
  if (added.length === 0) {
    const gone = changed
      .flatMap((h) => before.slice(h.oldFrom, h.oldTo))
      .filter((line) => line.trim() !== '');
    return gone.length ? `removed: "${window(gone[0], '', 60)}"` : '';
  }
  const shown =
    added.length > ECHO_LINES ? [added[0], added[1], added[added.length - 1]] : added.slice();
  const width = Math.floor(ECHO_CHARS / shown.length) - 12;
  return shown.map((row) => `L${row.n}: ${window(row.line, row.old, width)}`).join('\n');
}

export type Transfer = 'move' | 'copy' | 'cut' | 'paste';

/** One document of a transfer: its lines before and after */
export interface Sides {
  before: string[];
  after: string[];
}

const equalAt = (lines: string[], at: number, block: string[]): boolean =>
  block.every((line, i) => lines[at + i] === line);

/** Whether `after` is `before` with whole copies of `block` put in, and nothing else */
function isInsertion(before: string[], after: string[], block: string[]): boolean {
  const extra = after.length - before.length;
  if (block.length === 0 || extra <= 0 || extra % block.length !== 0) return false;
  const copies = extra / block.length;
  const failed = new Set<string>();
  const walk = (start: number, used: number): boolean => {
    let j = start;
    for (;;) {
      const i = j - used * block.length;
      if (j === after.length) return used === copies && i === before.length;
      const same = i < before.length && after[j] === before[i];
      if (used < copies && equalAt(after, j, block)) {
        if (!same) {
          j += block.length;
          used++;
          continue;
        }
        const key = `${j}:${used}`;
        if (failed.has(key)) return false;
        if (walk(j + block.length, used + 1)) return true;
        failed.add(key);
      }
      if (!same) return false;
      j++;
    }
  };
  return walk(0, 0);
}

/** The documents that `before` becomes when one occurrence of `block` is taken out */
function removals(before: string[], block: string[]): string[][] {
  const out: string[][] = [];
  for (let i = 0; block.length > 0 && i + block.length <= before.length; i++) {
    if (equalAt(before, i, block)) {
      out.push([...before.slice(0, i), ...before.slice(i + block.length)]);
    }
  }
  return out;
}

const sameLines = (a: string[], b: string[]): boolean => a.length === b.length && equalAt(a, 0, b);

const textLines = (lines: string[]): string[] => lines.filter((line) => line.trim() !== '');

/** Whether the two sides differ by exactly this transfer of `block` */
function holds(kind: Transfer, block: string[], source: Sides, target?: Sides): boolean {
  const { before, after } = source;
  if (target) {
    const put = isInsertion(target.before, target.after, block);
    if (kind !== 'move') return put && sameLines(before, after);
    return put && removals(before, block).some((rest) => sameLines(rest, after));
  }
  if (kind === 'copy' || kind === 'paste') return isInsertion(before, after, block);
  const rests = removals(before, block);
  if (kind === 'cut') return rests.some((rest) => sameLines(rest, after));
  return rests.some((rest) => isInsertion(rest, after, block));
}

const VERB = { move: 'moved', copy: 'copied', cut: 'cut', paste: 'pasted' };

/**
 * '12 lines moved, nothing else changed' on a new line, or '' when the comparison does not bear that out (links
 * rewritten, say). Blank lines set blocks apart, so they may differ, and then this says so.
 */
export function receipt(kind: Transfer, block: string[], source: Sides, target?: Sides): string {
  const only = (sides: Sides) => ({
    before: textLines(sides.before),
    after: textLines(sides.after)
  });
  if (!holds(kind, textLines(block), only(source), target && only(target))) return '';
  // exact when the block, alone or with one separator, accounts for every byte
  const blank = block[0]?.endsWith('\r') ? '\r' : '';
  const exact = [block, [blank, ...block], [...block, blank]].some((b) =>
    holds(kind, b, source, target)
  );
  const aside = exact ? '' : ' (blank lines aside)';
  return `\n${block.length} lines ${VERB[kind]}, nothing else changed${aside}`;
}

/** The receipt of a split: every part is a run of lines of the unchanged source, in order */
export function splitReceipt(source: Sides, parts: string[][]): string {
  if (!sameLines(source.before, source.after)) return '';
  const lines = textLines(source.before);
  let from = 0;
  let copied = 0;
  for (const part of parts.map(textLines)) {
    while (from + part.length <= lines.length && !equalAt(lines, from, part)) from++;
    if (from + part.length > lines.length) return '';
    from += part.length;
    copied += part.length;
  }
  return `\n${copied} non-blank lines split off unaltered, source unchanged`;
}
