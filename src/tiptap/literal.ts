/**
 * Finds the lines of a markdown text that are literal (code, math, raw html, comments, front
 * matter) and must never be rewritten or read as markdown.
 */

export interface Fence {
  /** 0-based opener line */
  open: number;
  /** 0-based first line after the content (the closing fence when `closed`) */
  contentEnd: number;
  marker: string;
  info: string;
  /** Columns of indentation before the opener, inside any blockquote */
  indent: number;
  closed: boolean;
  /** Ran into the end of the document at top level without a closing fence */
  unterminated: boolean;
}

interface Block {
  depth: number;
  /** Content column of the list item holding the block; a shallower line ends it */
  listIndent: number;
  closes(body: string): boolean;
  fence?: Fence;
}

interface State {
  block: Block | null;
  /** Content column of the current list item */
  list: number | null;
  /** An indented code block may start on the next line */
  codeMayStart: boolean;
  inIndentedCode: boolean;
}

const QUOTE_PREFIX = /^(?: {0,3}>[ \t]?)*/;
const LIST_MARKER = /^[ \t]*(?:[-*+]|\d{1,9}[.)])(?:[ \t]+|$)/;
const FENCE = /^([ \t]*(?:(?:[-*+]|\d{1,9}[.)])[ \t]+)?)(`{3,}|~{3,})(.*)$/;
const RAW_HTML = /^<(pre|script|style|textarea)(\s|>|$)/i;
const RAW_HTML_END = /<\/(pre|script|style|textarea)>/i;

const indentOf = (body: string): number => /^[ \t]*/.exec(body)![0].replace(/\t/g, '    ').length;

function openFence(body: string, index: number, list: number | null): Fence | null {
  const m = FENCE.exec(body);
  if (!m || (m[2][0] === '`' && m[3].includes('`'))) return null;
  const indent = m[1].length;
  if (indent > 3 && list === null) return null;
  const [marker, info] = [m[2], m[3]];
  return {
    open: index,
    contentEnd: index + 1,
    marker,
    info,
    indent,
    closed: false,
    unterminated: false
  };
}

function closesFence(fence: Fence): (body: string) => boolean {
  return (body) => {
    const m = /^[ \t]*(`{3,}|~{3,})[ \t]*$/.exec(body);
    if (!m || indentOf(body) > fence.indent + 3) return false;
    return m[1][0] === fence.marker[0] && m[1].length >= fence.marker.length;
  };
}

/** The multi-line block opened by this line, or 'line' when the line alone is literal. */
function openBlock(
  body: string,
  index: number,
  list: number | null
): Omit<Block, 'depth' | 'listIndent'> | 'line' | null {
  const fence = openFence(body, index, list);
  if (fence) return { fence, closes: closesFence(fence) };
  const start = body.trimStart();
  if (start.startsWith('<!--')) {
    return start.includes('-->', 4) ? null : { closes: (b) => b.includes('-->') };
  }
  if (RAW_HTML.test(start)) {
    return RAW_HTML_END.test(start) ? 'line' : { closes: (b) => RAW_HTML_END.test(b) };
  }
  if (start.startsWith('$$')) {
    return start.includes('$$', 2) ? 'line' : { closes: (b) => b.includes('$$') };
  }
  return null;
}

function trackList(state: State, body: string): void {
  const item = LIST_MARKER.exec(body);
  if (item) state.list = item[0].length;
  else if (state.codeMayStart && indentOf(body) < 2) state.list = null;
}

/** Feed one line outside any block; returns true when it is literal. */
function scanText(state: State, body: string, index: number, depth: number): boolean {
  if (body.trim() === '') {
    state.codeMayStart = true;
    return false;
  }
  const indent = indentOf(body);
  if ((state.codeMayStart || state.inIndentedCode) && indent >= (state.list ?? 0) + 4) {
    state.inIndentedCode = true;
    state.codeMayStart = false;
    return true;
  }
  state.inIndentedCode = false;
  trackList(state, body);
  state.codeMayStart = /^ {0,3}#{1,6}(\s|$)/.test(body);
  const opened = openBlock(body, index, state.list);
  if (opened === null) return false;
  if (opened !== 'line') {
    const inList = state.list !== null && indent >= 2 && indent >= state.list;
    state.block = { ...opened, depth, listIndent: inList ? state.list! : 0 };
  }
  return true;
}

/** True when the open block's container (blockquote or list item) ends before this line. */
const leavesContainer = (block: Block, body: string, depth: number): boolean =>
  depth < block.depth || (body.trim() !== '' && indentOf(body) < block.listIndent);

function frontMatterEnd(lines: string[]): number {
  if (lines[0]?.trimEnd() !== '---') return 0;
  const end = lines.findIndex((line, i) => i > 0 && /^(---|\.\.\.)\s*$/.test(line));
  return end === -1 ? lines.length : end + 1;
}

/** Blank lines between two lines of one indented code block belong to it. */
function includeInnerBlanks(lines: string[], literal: boolean[], index: number): void {
  let i = index - 1;
  while (i >= 0 && lines[i].trim() === '') i--;
  if (i >= 0 && literal[i]) literal.fill(true, i + 1, index);
}

export function scanLiteral(source: string[]): { literal: boolean[]; fences: Fence[] } {
  // The '\r' of a CRLF ending would keep fences from being recognised
  const lines = source.map((line) => line.replace(/\r$/, ''));
  const literal = lines.map(() => false);
  const fences: Fence[] = [];
  const state: State = { block: null, list: null, codeMayStart: true, inIndentedCode: false };
  const start = frontMatterEnd(lines);
  literal.fill(true, 0, start);
  for (let i = start; i < lines.length; i++) {
    const prefix = QUOTE_PREFIX.exec(lines[i])![0];
    const depth = prefix.split('>').length - 1;
    const body = lines[i].slice(prefix.length);
    if (state.block && leavesContainer(state.block, body, depth)) state.block = null;
    const block = state.block;
    if (block) {
      literal[i] = true;
      const closing = block.closes(body);
      if (closing) {
        state.block = null;
        state.codeMayStart = true;
      }
      if (block.fence) {
        block.fence.closed = closing;
        block.fence.contentEnd = closing ? i : i + 1;
      }
      continue;
    }
    const continuesCode = state.inIndentedCode;
    literal[i] = scanText(state, body, i, depth);
    if (literal[i] && continuesCode && state.inIndentedCode) includeInnerBlanks(lines, literal, i);
    if (state.block && (state.block as Block).fence) fences.push((state.block as Block).fence!);
  }
  const last = state.block as Block | null;
  if (last?.fence && last.depth === 0 && last.listIndent === 0) last.fence.unterminated = true;
  return { literal, fences };
}

export const literalFlags = (lines: string[]): boolean[] => scanLiteral(lines).literal;

/** The content of a fence without its container prefix and opener indentation. */
export function fenceContent(lines: string[], fence: Fence): string[] {
  const quote = QUOTE_PREFIX.exec(lines[fence.open])![0];
  const indent = new RegExp(`^[ \\t]{0,${fence.indent}}`);
  return lines.slice(fence.open + 1, fence.contentEnd).map((line) => {
    const body = quote ? line.replace(QUOTE_PREFIX, '') : line;
    return body.replace(indent, '');
  });
}

/** `line` with the content of inline code spans blanked out, same length. */
export function maskInlineCode(line: string): string {
  return line.replace(
    /(?<!`)(`+)(?!`)(.*?)(?<!`)\1(?!`)/g,
    (_span, ticks: string, code: string) => ticks + '_'.repeat(code.length) + ticks
  );
}
