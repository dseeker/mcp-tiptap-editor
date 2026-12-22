/** Converts the list markers of a run of lines, keeping nested items nested. */

export type ListType = 'bullet' | 'numbered';

interface Frame {
  /** Smallest old indentation that nests under this item */
  childFrom: number;
  /** Old content column; null for a plain line that had no marker */
  oldContent: number | null;
  newContent: number;
  /** Number of the last numbered item on this level */
  count: number;
}

const ITEM = /^([ \t]*)([-*+]|\d{1,9}[.)])(?:([ \t]+)(.*))?$/;
const THEMATIC_BREAK = /^ {0,3}([-*_])([ \t]*\1){2,}\s*$/;

const reindent = (line: string, from: number, to: number): string =>
  from === to ? line : ' '.repeat(Math.max(0, to)) + line.slice(from);

/** Moves a continuation line or nested block together with the item that holds it. */
function followParent(stack: Frame[], line: string, indent: number): string | null {
  const parent = [...stack].reverse().find((f) => f.oldContent !== null && indent >= f.oldContent);
  if (!parent) return null;
  return reindent(line, indent, indent + parent.newContent - parent.oldContent!);
}

/**
 * `target` picks the new list type from the old marker (undefined for a plain line); returning
 * null leaves a line without a marker alone.
 */
export function convertItems(
  source: string[],
  literal: boolean[],
  target: (marker: string | undefined) => ListType | null
): string[] {
  const stack: Frame[] = [];
  // '.' and '$' in ITEM stop at the '\r' of a CRLF ending: match without it, then put it back
  const lines = source.map((line) => line.replace(/\r$/, ''));
  const converted = lines.map((line, i) => {
    if (line.trim() === '') return line;
    const indent = line.length - line.trimStart().length;
    const item = literal[i] || THEMATIC_BREAK.test(line) ? null : ITEM.exec(line);
    const nested = item ? null : followParent(stack, line, indent);
    if (nested !== null) return nested;
    const type = literal[i] || THEMATIC_BREAK.test(line) ? null : target(item?.[2]);
    if (type === null) return line;

    let sibling: Frame | undefined;
    while (stack.length && indent < stack[stack.length - 1].childFrom) sibling = stack.pop();
    const parent = stack[stack.length - 1];
    const newIndent = parent
      ? parent.newContent + (parent.oldContent === null ? 0 : indent - parent.oldContent)
      : indent;
    const count = (sibling?.count ?? 0) + (type === 'numbered' ? 1 : 0);
    const marker = type === 'numbered' ? `${count}.` : '-';
    const gap = item?.[3] ?? ' ';
    const oldContent = item ? indent + item[2].length + gap.length : null;
    stack.push({
      childFrom: oldContent ?? indent + 1,
      oldContent,
      newContent: newIndent + marker.length + gap.length,
      count
    });
    return ' '.repeat(newIndent) + marker + gap + (item ? (item[4] ?? '') : line.trimStart());
  });
  return converted.map((line, i) => line + source[i].slice(lines[i].length));
}
