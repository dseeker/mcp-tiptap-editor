/**
 * The one validator for the line coordinates callers pass in (1-based, integers). Columns are
 * checked where a position is resolved (positionResolver in client.ts).
 */

export class TipTapError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'TipTapError';
  }
}

export class PositionError extends TipTapError {
  constructor(message: string) {
    super(message);
    this.name = 'PositionError';
  }
}

export const isLine = (line: number, lineCount: number): boolean =>
  Number.isInteger(line) && line >= 1 && line <= lineCount;

/** An existing line; `where` names the document version the number refers to */
export function assertLine(line: number, lineCount: number, where = ''): void {
  if (!isLine(line, lineCount)) {
    throw new PositionError(`Line ${line} out of range (1-${lineCount})${where}`);
  }
}

/** A line range to edit */
export function assertLines(startLine: number, endLine: number, lineCount: number): void {
  if (!isLine(startLine, endLine) || !isLine(endLine, lineCount)) {
    throw new PositionError(
      `Invalid line range: ${startLine}-${endLine} (need integers, 1 <= startLine <= endLine <= ${lineCount})`
    );
  }
}

/** A line range to read: it may run past the end, and an inverted one is empty */
export function assertReadLines(startLine: number, endLine: number): void {
  if (!Number.isInteger(startLine) || !Number.isInteger(endLine) || startLine < 1) {
    throw new PositionError(
      `Invalid line range: ${startLine}-${endLine} (need integers, startLine >= 1)`
    );
  }
}

/** A line to insert before, or to search from; lineCount+1 is the end */
export function assertInsertLine(line: number, lineCount: number): void {
  if (!isLine(line, lineCount + 1)) {
    throw new PositionError(`Line ${line} out of range (insert before 1-${lineCount + 1})`);
  }
}
