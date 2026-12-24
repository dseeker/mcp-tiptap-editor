/** Lines named by a heading and block numbers, so a caller need not read them first */

import { UserError } from 'fastmcp';
import { tiptapClient } from '../tiptap/client.js';
import { LIST_ITEM, literalFlags } from '../tiptap/literal.js';
import { findHeadingIndex } from './headings.js';

export type Lines = { startLine: number; endLine: number };

const LISTED = 20;
const PREVIEW = 60;
const preview = (line: string) =>
  line.length > PREVIEW ? `${line.slice(0, PREVIEW)}...` : line.trimEnd();

/** Runs of non-blank lines from a heading to the next one; a fence keeps its blank lines */
function blocksUnder(documentId: string, lines: string[], within: string): Lines[] {
  const toc = tiptapClient.getTableOfContents(documentId);
  const index = findHeadingIndex(toc, within);
  const end = toc[index + 1] ? toc[index + 1].line - 1 : lines.length;
  const literal = literalFlags(lines);
  const blocks: Lines[] = [];
  let open: Lines | null = null;
  for (let line = toc[index].endLine + 1; line <= end; line++) {
    const text = lines[line - 1];
    if (text.trim() === '' && !(open && literal[line - 1])) {
      open = null;
    } else if (open) {
      open.endLine = line;
    } else {
      open = { startLine: line, endLine: line };
      blocks.push(open);
    }
  }
  return blocks;
}

interface Target {
  within: string;
  block?: number;
  toBlock?: number;
}

/**
 * Lines of blocks `block` to `toBlock` (1-based) under heading `within`, and how they begin.
 * Without `block` it is the only block, or with `listOnly` the only list.
 */
export function blockLines(
  documentId: string,
  { within, block, toBlock }: Target,
  listOnly = false
): Lines & { start: string } {
  const lines = tiptapClient.getContent(documentId, 'text').split('\n');
  const blocks = blocksUnder(documentId, lines, within);
  const isList = (b: Lines) => LIST_ITEM.test(lines[b.startLine - 1]);
  const candidates = blocks.length > 1 && listOnly ? blocks.filter(isList) : blocks;
  const only = candidates.length === 1 ? blocks.indexOf(candidates[0]) + 1 : 0;
  const first = block ?? only;
  const last = toBlock ?? first;
  if (blocks[first - 1] && blocks[last - 1] && first <= last) {
    const { startLine } = blocks[first - 1];
    return { startLine, endLine: blocks[last - 1].endLine, start: preview(lines[startLine - 1]) };
  }
  const list = blocks
    .slice(0, LISTED)
    .map((b, i) => `  ${i + 1}: L${b.startLine}-${b.endLine} ${preview(lines[b.startLine - 1])}`);
  const more = blocks.length > LISTED ? [`  ... (${blocks.length} blocks)`] : [];
  throw new UserError(
    [
      `"${within}" has ${blocks.length} blocks; send block, and toBlock for several; nothing applied`,
      ...list,
      ...more
    ].join('\n')
  );
}
