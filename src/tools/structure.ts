/**
 * Structure Tool Group - Analyze and extract document structure
 * Operations: get_toc, get_hierarchy, extract_code, extract_links, extract_images,
 *             validate, auto_format_code, update_toc, get_statistics
 */

import { z } from 'zod';
import type { HeadingNode } from '../tiptap/client.js';
import { errorMessage } from '../utils/error-message.js';
import { UserError } from 'fastmcp';
import { tiptapClient, parseHeadings, createFenceTracker } from '../tiptap/client.js';
import { requireParams, type RequiredParams } from './validate.js';

const REQUIRED: RequiredParams = {
  update_toc: ['insertLine']
};

const LIST_ITEM = /^(\s*)([-*+])(\s+\S)/;
const RULE = /^\s*([-*_]\s*){3,}$/;
const HARD_BREAK = /\S {2,}$/;

type FixCounts = Record<string, number>;

const textResult = (text: string) => ({ content: [{ type: 'text' as const, text }] });

function codeFlags(lines: string[]): boolean[] {
  const fence = createFenceTracker();
  return lines.map((line) => fence.isCode(line));
}

/** Apply fn to each line outside fenced code; fenced lines pass through untouched. */
function mapOutsideFences(lines: string[], fn: (line: string, index: number) => string): string[] {
  const inCode = codeFlags(lines);
  return lines.map((line, i) => (inCode[i] ? line : fn(line, i)));
}

const isBlank = (line: string | undefined) => line !== undefined && line.trim() === '';

function continuesParagraph(lines: string[], index: number): boolean {
  const next = lines[index + 1];
  return next !== undefined && !isBlank(next);
}

function trimTrailing(lines: string[], counts: FixCounts): string[] {
  return mapOutsideFences(lines, (line, i) => {
    if (HARD_BREAK.test(line) && continuesParagraph(lines, i)) return line;
    const trimmed = line.replace(/\s+$/, '');
    if (trimmed !== line) counts['trailing-ws']++;
    return trimmed;
  });
}

function nextNonBlank(lines: string[], from: number): string | undefined {
  return lines.slice(from + 1).find((line) => !isBlank(line));
}

function normalizeListMarkers(lines: string[], counts: FixCounts): string[] {
  const markers = new Map<number, string>();
  return mapOutsideFences(lines, (line, i) => {
    if (isBlank(line)) {
      const next = nextNonBlank(lines, i);
      if (next === undefined || !/^\s/.test(next)) markers.clear();
      return line;
    }
    const item = LIST_ITEM.exec(line);
    if (!item || RULE.test(line)) {
      if (!/^\s/.test(line)) markers.clear();
      return line;
    }
    const [, indent, marker, rest] = item;
    const first = markers.get(indent.length) ?? marker;
    markers.set(indent.length, first);
    if (first === marker) return line;
    counts['list-markers']++;
    return indent + first + rest + line.slice(item[0].length);
  });
}

function collapseBlankLines(lines: string[], counts: FixCounts): string[] {
  const inText = codeFlags(lines).map((code) => !code);
  return lines.filter((line, i) => {
    const redundant = inText[i] && line === '' && i > 0 && lines[i - 1] === '' && inText[i - 1];
    if (redundant) counts['blank-lines']++;
    return !redundant;
  });
}

function padHeadings(lines: string[], counts: FixCounts): string[] {
  const headingAt = new Set(parseHeadings(lines).map((h) => h.index));
  const out: string[] = [];
  lines.forEach((line, i) => {
    if (headingAt.has(i) && out.length > 0 && out[out.length - 1] !== '') {
      out.push('');
      counts['heading-spacing']++;
    }
    out.push(line);
    if (headingAt.has(i) && i + 1 < lines.length && lines[i + 1] !== '') {
      out.push('');
      counts['heading-spacing']++;
    }
  });
  return out;
}

function ensureTrailingNewline(lines: string[], counts: FixCounts): string[] {
  if (lines.length === 0 || lines[lines.length - 1] === '') return lines;
  counts['final-newline']++;
  return [...lines, ''];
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
  if (text !== before) {
    const lines = before.split('\n');
    tiptapClient.replaceRanges(documentId, [
      {
        range: {
          from: { line: 1, column: 1 },
          to: { line: lines.length, column: lines[lines.length - 1].length + 1 }
        },
        text
      }
    ]);
  }
  return summary;
}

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
  autofix: z.boolean().optional().describe('validate: apply safe mechanical fixes'),
  title: z.string().optional().describe('TOC title (default: "## Table of Contents")')
});
type Args = Required<z.infer<typeof inputSchema>>; // required params are checked by requireParams at runtime

export const structureTool = {
  name: 'structure',
  description: `Analyze document structure. Operations:
get_toc: headings with levels and lines.
get_hierarchy: nested heading tree.
extract_code: code blocks with language and line.
extract_links: all hyperlinks.
update_toc: generate/insert a table of contents. Requires: insertLine. Optional: title.
get_statistics: detailed counts (lines, words, chars, headings...).
validate: check markdown; autofix:true applies safe fixes.
Example: { "operation": "update_toc", "insertLine": 2, "title": "# Table of Contents" }`,

  inputSchema,

  handler: async (args: Args) => {
    requireParams('structure', args, REQUIRED);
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

          const tocText = toc
            .map((h) => {
              const indent = '  '.repeat(h.level - 1);
              return `${indent}${h.level}. Line ${h.line}: ${h.text}`;
            })
            .join('\n');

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
            let result = `${indent}${node.text} (line ${node.line}, h${node.level})\n`;
            if (node.children && node.children.length > 0) {
              for (const child of node.children) {
                result += formatNode(child, depth + 1);
              }
            }
            return result;
          }

          const tree = hierarchy.map((node) => formatNode(node)).join('');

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

          const codeList = codeBlocks
            .map((block) => {
              const preview =
                block.code.length > 50 ? block.code.substring(0, 50) + '...' : block.code;
              return `  Line ${block.line} (${block.language}): ${preview}`;
            })
            .join('\n');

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

          const linkList = links
            .map((link) => `  Line ${link.line} (${link.type}): [${link.text}](${link.url})`)
            .join('\n');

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

          const imageList = images
            .map((img) => `  Line ${img.line}: ![${img.alt}](${img.url})`)
            .join('\n');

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

          if (validation.valid) {
            return {
              content: [
                {
                  type: 'text',
                  text: 'Document is valid markdown'
                }
              ]
            };
          }

          const errorList = validation.errors
            .map((err) => `  Line ${err.line}: ${err.message}`)
            .join('\n');

          return {
            content: [
              {
                type: 'text',
                text: `Found ${validation.errors.length} validation error${validation.errors.length !== 1 ? 's' : ''}:\n${errorList}`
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
          const { insertLine, title = '## Table of Contents' } = args;

          tiptapClient.updateTOC(documentId, insertLine, title);

          return {
            content: [
              {
                type: 'text',
                text: `Updated table of contents at line ${insertLine}`
              }
            ]
          };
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
