/**
 * Structure Tool Group - Analyze and extract document structure
 * Operations: get_toc, get_hierarchy, extract_code, extract_links, extract_images,
 *             validate, auto_format_code, update_toc, get_statistics
 */

import { z } from 'zod';
import type { HeadingNode, Range } from '../tiptap/client.js';
import { errorMessage } from '../utils/error-message.js';
import { UserError } from 'fastmcp';
import { tiptapClient, parseHeadings } from '../tiptap/client.js';
import { findHeadingIndex } from './headings.js';
import { lineEnding, literalFlags, LIST_ITEM } from '../tiptap/literal.js';
import { boundedRows, clip } from './listing.js';
import { checkParams, type ParamTable, type RequiredParams } from './validate.js';

const REQUIRED: RequiredParams = {};

const RULE = /^\s*([-*_]\s*){3,}$/;
const HARD_BREAK = /\S {2,}$/;

type FixCounts = Record<string, number>;

const textResult = (text: string) => ({ content: [{ type: 'text' as const, text }] });

/** Apply fn to each line outside code and literal blocks; those lines pass through untouched. */
function mapOutsideFences(lines: string[], fn: (line: string, index: number) => string): string[] {
  const inCode = literalFlags(lines);
  return lines.map((line, i) => (inCode[i] ? line : fn(line, i)));
}

const isBlank = (line: string | undefined) => line !== undefined && line.trim() === '';
const isEmpty = (line: string | undefined) => line === '' || line === '\r';

function continuesParagraph(lines: string[], index: number): boolean {
  const next = lines[index + 1];
  return next !== undefined && !isBlank(next);
}

function trimTrailing(lines: string[], counts: FixCounts): string[] {
  return mapOutsideFences(lines, (line, i) => {
    const body = line.replace(/\r$/, '');
    if (HARD_BREAK.test(body) && continuesParagraph(lines, i)) return line;
    const trimmed = body.replace(/\s+$/, '') + line.slice(body.length);
    if (trimmed !== line) counts['trailing-ws']++;
    return trimmed;
  });
}

/** The next non-blank line after `from`; calls must have increasing `from` (one pass in total) */
function nextNonBlank(lines: string[]): (from: number) => string | undefined {
  let at = 0;
  return (from) => {
    if (at <= from) at = from + 1;
    while (at < lines.length && isBlank(lines[at])) at++;
    return lines[at];
  };
}

function normalizeListMarkers(lines: string[], counts: FixCounts): string[] {
  const markers = new Map<number, string>();
  const nextAfter = nextNonBlank(lines);
  return mapOutsideFences(lines, (line, i) => {
    if (isBlank(line)) {
      const next = nextAfter(i);
      if (next === undefined || !/^\s/.test(next)) markers.clear();
      return line;
    }
    const item = LIST_ITEM.exec(line);
    // only bullets with content: numbers keep their marker
    if (!item || !item[4] || !'-*+'.includes(item[2]) || RULE.test(line)) {
      if (!/^\s/.test(line)) markers.clear();
      return line;
    }
    const [, indent, marker] = item;
    const first = markers.get(indent.length) ?? marker;
    markers.set(indent.length, first);
    if (first === marker) return line;
    counts['list-markers']++;
    return indent + first + line.slice(indent.length + marker.length);
  });
}

function collapseBlankLines(lines: string[], counts: FixCounts): string[] {
  const inText = literalFlags(lines).map((code) => !code);
  return lines.filter((line, i) => {
    // Keep the last of a run: it may be the '' after the final line break
    const redundant = inText[i] && isEmpty(line) && isEmpty(lines[i + 1]) && inText[i + 1];
    if (redundant) counts['blank-lines']++;
    return !redundant;
  });
}

function padHeadings(lines: string[], counts: FixCounts): string[] {
  const literal = literalFlags(lines);
  const headings = parseHeadings(lines).filter((h) => !literal[h.index]);
  const starts = new Set(headings.map((h) => h.index));
  const ends = new Set(headings.map((h) => h.endIndex));
  const blank = lineEnding(lines);
  const out: string[] = [];
  lines.forEach((line, i) => {
    if (starts.has(i) && out.length > 0 && !isEmpty(out[out.length - 1])) {
      out.push(blank);
      counts['heading-spacing']++;
    }
    out.push(line);
    if (ends.has(i) && i + 1 < lines.length && !isEmpty(lines[i + 1])) {
      out.push(blank);
      counts['heading-spacing']++;
    }
  });
  return out;
}

function ensureTrailingNewline(lines: string[], counts: FixCounts): string[] {
  if (lines.length === 0 || lines[lines.length - 1] === '') return lines;
  counts['final-newline']++;
  const tail = lines[lines.length - 1];
  // a '\r' already there is half of the CRLF this completes
  const last = tail.endsWith('\r') ? tail : tail + lineEnding(lines);
  return [...lines.slice(0, -1), last, ''];
}

function findHeadingJumps(lines: string[]): number[] {
  const jumps: number[] = [];
  let previous = 0;
  for (const heading of parseHeadings(lines)) {
    if (previous > 0 && heading.level > previous + 1) jumps.push(heading.index + 1);
    previous = heading.level;
  }
  return jumps;
}

export function autofixMarkdown(text: string): { text: string; summary: string } {
  const counts: FixCounts = {
    'trailing-ws': 0,
    'blank-lines': 0,
    'list-markers': 0,
    'heading-spacing': 0,
    'final-newline': 0
  };
  let lines = text.split('\n');
  lines = trimTrailing(lines, counts);
  lines = normalizeListMarkers(lines, counts);
  lines = collapseBlankLines(lines, counts);
  lines = padHeadings(lines, counts);
  lines = ensureTrailingNewline(lines, counts);
  const fixed =
    Object.entries(counts)
      .filter(([, n]) => n > 0)
      .map(([name, n]) => `${name} ${n}`)
      .join(', ') || 'none';
  const jumps = findHeadingJumps(lines);
  const remaining = jumps.length
    ? `${jumps.length} heading jump${jumps.length > 1 ? 's' : ''} at ${jumps.map((l) => `L${l}`).join(', ')}`
    : 'none';
  return { text: lines.join('\n'), summary: `fixed: ${fixed}; remaining: ${remaining}` };
}

function autofixDocument(documentId: string): string {
  const before = tiptapClient.getContent(documentId, 'text') as string;
  const { text, summary } = autofixMarkdown(before);
  if (text !== before) tiptapClient.replaceRanges(documentId, [changedLinesEdit(before, text)]);
  return summary;
}

/** One edit covering only the lines that differ (common head/tail kept: less re-rendering). */
function changedLinesEdit(before: string, after: string): { range: Range; text: string } {
  const a = before.split('\n');
  const b = after.split('\n');
  let head = 0;
  while (head < a.length - 1 && head < b.length - 1 && a[head] === b[head]) head++;
  let tail = 0;
  while (
    tail < a.length - 1 - head &&
    tail < b.length - 1 - head &&
    a[a.length - 1 - tail] === b[b.length - 1 - tail]
  )
    tail++;
  const lastLine = a.length - tail;
  const middle = b.slice(head, b.length - tail);
  const end = { line: lastLine, column: a[lastLine - 1].length + 1 };
  // Anchor on the previous line end so whole lines can be removed, not just emptied
  if (head > 0) {
    const from = { line: head, column: a[head - 1].length + 1 };
    return { range: { from, to: end }, text: ['', ...middle].join('\n') };
  }
  const from = { line: 1, column: 1 };
  if (middle.length > 0) return { range: { from, to: end }, text: middle.join('\n') };
  return { range: { from, to: { line: lastLine + 1, column: 1 } }, text: '' };
}

/** The text lines around a newly placed table, so that its place needs no read-back */
function neighbours(documentId: string, toc: { startLine: number; endLine: number }): string {
  const lines = tiptapClient.getContent(documentId, 'text').split('\n');
  const above = lines
    .slice(0, toc.startLine - 1)
    .reverse()
    .find((l) => l.trim() !== '');
  const below = lines.slice(toc.endLine).find((l) => l.trim() !== '');
  if (above === undefined) return '';
  const quoted = (line: string) => `"${clip(line.trim(), 40)}"`;
  return `; after ${quoted(above)}${below === undefined ? '' : `, before ${quoted(below)}`}`;
}

/** The 1-based line of the heading that `path` names, resolved as `within` and `path` are */
function headingLine(documentId: string, path: string): number {
  const toc = tiptapClient.getTableOfContents(documentId);
  return toc[findHeadingIndex(toc, path)].line;
}

/** A longer listing than this is grouped by target, if that at least halves it */
const LISTED_LINKS = 10;
const LINES_PER_ROW = 30;

/** One row per link, or one per target with its line numbers for a long list of repeated targets */
function linkRows(links: ReturnType<typeof tiptapClient.extractLinks>): string[] {
  const targets = new Map<string, number[]>();
  for (const { url, line } of links) {
    const lines = targets.get(url);
    if (lines) lines.push(line);
    else targets.set(url, [line]);
  }
  // the link texts are worth more than the little that grouping mostly distinct targets saves
  if (links.length <= LISTED_LINKS || targets.size * 2 > links.length) {
    return links.map((l) => `  Line ${l.line} (${l.type}): [${clip(l.text)}](${clip(l.url)})`);
  }
  return [...targets].flatMap(([url, lines]) =>
    Array.from(
      { length: Math.ceil(lines.length / LINES_PER_ROW) },
      (_, i) =>
        `  ${clip(url)}: L${lines.slice(i * LINES_PER_ROW, (i + 1) * LINES_PER_ROW).join(',')}`
    )
  );
}

const PARAMS: ParamTable = {
  required: REQUIRED,
  optional: {
    update_toc: ['insertLine', 'after', 'title', 'levels'],
    validate: ['autofix']
  }
};

const inputSchema = z.object({
  documentId: z.string(),
  operation: z.enum([
    'get_toc',
    'get_hierarchy',
    'extract_code',
    'extract_links',
    'extract_images',
    'validate',
    'auto_format_code',
    'update_toc',
    'get_statistics'
  ]),

  // Operation-specific parameters (all optional)
  insertLine: z.number().optional(),
  after: z.string().optional().describe("new TOC: 'intro' or a heading"),
  levels: z.array(z.number()).optional(),
  autofix: z.boolean().optional().describe('validate: apply safe fixes'),
  title: z.string().optional().describe('default "## Table of Contents"')
});
type Args = Required<z.infer<typeof inputSchema>>; // required params are checked by checkParams at runtime

export const structureTool = {
  name: 'structure',
  description: `Make or refresh table of contents, validate, extract links/code. Don't type a TOC by hand.
update_toc{levels}; new TOC: after:"intro" (or insertLine), no line lookup needed.
validate also checks #anchor links.
Read-only except update_toc, validate autofix:true, auto_format_code.`,

  inputSchema,
  params: PARAMS,

  handler: async (args: Args) => {
    checkParams('structure', args, PARAMS);
    try {
      const { documentId, operation } = args;

      switch (operation) {
        case 'get_toc': {
          const toc = tiptapClient.getTableOfContents(documentId);

          if (toc.length === 0) {
            return {
              content: [
                {
                  type: 'text',
                  text: 'No headings found in document'
                }
              ]
            };
          }

          const tocText = boundedRows(
            toc.map(
              (h) => `${'  '.repeat(h.level - 1)}${h.level}. Line ${h.line}: ${clip(h.text)}`
            ),
            'use navigate outline with maxDepth'
          ).join('\n');

          return {
            content: [
              {
                type: 'text',
                text: `Table of Contents (${toc.length} headings):\n${tocText}`
              }
            ]
          };
        }

        case 'get_hierarchy': {
          const hierarchy = tiptapClient.getDocumentStructure(documentId);

          if (hierarchy.length === 0) {
            return {
              content: [
                {
                  type: 'text',
                  text: 'No hierarchical structure found'
                }
              ]
            };
          }

          // Format hierarchy as tree
          function formatNode(node: HeadingNode, depth = 0): string {
            const indent = '  '.repeat(depth);
            let result = `${indent}${clip(node.text)} (line ${node.line}, h${node.level})\n`;
            if (node.children && node.children.length > 0) {
              for (const child of node.children) {
                result += formatNode(child, depth + 1);
              }
            }
            return result;
          }

          const rows = hierarchy
            .map((node) => formatNode(node))
            .join('')
            .split('\n')
            .slice(0, -1);
          const tree = boundedRows(rows, 'use navigate outline with maxDepth')
            .map((row) => `${row}\n`)
            .join('');

          return {
            content: [
              {
                type: 'text',
                text: `Document Hierarchy:\n${tree}`
              }
            ]
          };
        }

        case 'extract_code': {
          const codeBlocks = tiptapClient.extractCodeBlocks(documentId);

          if (codeBlocks.length === 0) {
            return {
              content: [
                {
                  type: 'text',
                  text: 'No code blocks found'
                }
              ]
            };
          }

          const rows = codeBlocks.map((block) => {
            const preview =
              block.code.length > 50 ? block.code.substring(0, 50) + '...' : block.code;
            return `  Line ${block.line}-${block.endLine} (${clip(block.language, 40)}): ${preview}`;
          });
          const codeList = boundedRows(rows, 'use navigate select codeblock[lang=..]').join('\n');

          return {
            content: [
              {
                type: 'text',
                text: `Found ${codeBlocks.length} code block${codeBlocks.length !== 1 ? 's' : ''}:\n${codeList}`
              }
            ]
          };
        }

        case 'extract_links': {
          const links = tiptapClient.extractLinks(documentId);

          if (links.length === 0) {
            return {
              content: [
                {
                  type: 'text',
                  text: 'No links found'
                }
              ]
            };
          }

          const linkList = boundedRows(linkRows(links), 'use search find_text').join('\n');

          return {
            content: [
              {
                type: 'text',
                text: `Found ${links.length} link${links.length !== 1 ? 's' : ''}:\n${linkList}`
              }
            ]
          };
        }

        case 'extract_images': {
          const images = tiptapClient.extractImages(documentId);

          if (images.length === 0) {
            return {
              content: [
                {
                  type: 'text',
                  text: 'No images found'
                }
              ]
            };
          }

          const rows = images.map(
            (img) => `  Line ${img.line}: ![${clip(img.alt)}](${clip(img.url)})`
          );
          const imageList = boundedRows(rows, 'use search find_text').join('\n');

          return {
            content: [
              {
                type: 'text',
                text: `Found ${images.length} image${images.length !== 1 ? 's' : ''}:\n${imageList}`
              }
            ]
          };
        }

        case 'validate': {
          if (args.autofix) return textResult(autofixDocument(documentId));
          const validation = tiptapClient.validateMarkdown(documentId);
          const { anchors } = validation;

          if (validation.valid) {
            return {
              content: [
                {
                  type: 'text',
                  text: anchors
                    ? `Document is valid markdown; ${anchors} #anchor link(s) checked, all match`
                    : 'Document is valid markdown'
                }
              ]
            };
          }

          const errorList = boundedRows(
            validation.errors.map((err) => `  Line ${err.line}: ${clip(err.message)}`),
            'fix these, then validate again'
          ).join('\n');

          return {
            content: [
              {
                type: 'text',
                text: `Found ${validation.errors.length} validation error${validation.errors.length !== 1 ? 's' : ''}${anchors ? ` (${anchors} #anchor links checked)` : ''}:\n${errorList}`
              }
            ]
          };
        }

        case 'auto_format_code': {
          const count = tiptapClient.autoFormatCodeBlocks(documentId);

          return {
            content: [
              {
                type: 'text',
                text: `Auto-formatted ${count} code block${count !== 1 ? 's' : ''}`
              }
            ]
          };
        }

        case 'update_toc': {
          const { insertLine, after, title, levels } = args;
          const place =
            after === undefined || after === 'intro' ? after : () => headingLine(documentId, after);
          const toc = tiptapClient.updateTOC(documentId, insertLine, title, levels, place);

          const unused =
            after !== undefined
              ? 'after'
              : insertLine !== undefined && insertLine !== toc.startLine
                ? 'insertLine'
                : null;
          const note = !toc.refreshed
            ? neighbours(documentId, toc)
            : unused
              ? `; the existing one was refreshed in place, ${unused} not used`
              : '';
          return textResult(
            `Updated table of contents: L${toc.startLine}-${toc.endLine}, ${toc.entries} entries${note}`
          );
        }

        case 'get_statistics': {
          const stats = tiptapClient.getStatistics(documentId);

          return {
            content: [
              {
                type: 'text',
                text: `Document Statistics:
Lines: ${stats.lineCount}
Words: ${stats.wordCount}
Characters: ${stats.charCount}
Headings: ${stats.headingCount}
Code Blocks: ${stats.codeBlockCount}
Links: ${stats.linkCount}
Images: ${stats.imageCount}
List Items: ${stats.listItemCount}`
              }
            ]
          };
        }

        default:
          throw new Error(`Unknown operation: ${operation}`);
      }
    } catch (error) {
      throw new UserError(`Error in structure.${args.operation}: ${errorMessage(error)}`);
    }
  }
};
