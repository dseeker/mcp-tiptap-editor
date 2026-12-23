/** Size limits for listing results, so that no listing can flood the context */

/** About 2,000 tokens */
export const LISTING_CHARS = 8000;
const ROW_CHARS = 200;

/** Cuts a long piece of a row and says how long it was */
export function clip(text: string, max = ROW_CHARS): string {
  return text.length > max ? `${text.slice(0, max)}…(${text.length} chars)` : text;
}

/**
 * The rows that fit the budget, plus a note that says how to narrow the listing. `unlisted` counts
 * matches that have no row; `unlistedHint` is the advice when only those are missing.
 */
export function boundedRows(
  rows: readonly string[],
  narrow: string,
  unlisted = 0,
  unlistedHint = narrow
): string[] {
  const kept: string[] = [];
  let used = 0;
  for (const row of rows) {
    used += row.length + 1;
    if (used > LISTING_CHARS) {
      kept.push(`[truncated; +${rows.length - kept.length + unlisted} more; ${narrow}]`);
      return kept;
    }
    kept.push(row);
  }
  if (unlisted > 0) kept.push(`[+${unlisted} more] [truncated; ${unlistedHint}]`);
  return kept;
}

/** The first columns of an over-long line, saying which were cut and how to read them */
export function windowLine(line: string, lineNumber: number, max: number): string {
  if (line.length <= max) return line;
  return `${line.slice(0, max)}\n[truncated; L${lineNumber} columns 1-${max} of ${line.length}; narrow with edit get_text_range]`;
}
