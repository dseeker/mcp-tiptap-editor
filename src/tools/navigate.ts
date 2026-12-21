/**
 * Navigate Tool Group - Smart navigation through document structure
 * Operations: get_next, get_previous, get_parent, get_siblings, get_boundaries,
 *             get_block, move_block, select_paragraph, select_word, expand_selection
 */

import { createHash } from 'crypto';
import { z } from 'zod';
import { errorMessage } from '../utils/error-message.js';
import { UserError } from 'fastmcp';
import { tiptapClient } from '../tiptap/client.js';
import { requireParams, type RequiredParams } from './validate.js';

// Define range schema
const PositionSchema = z.object({
  line: z.number(),
  column: z.number()
});

const RangeSchema = z.object({
  from: PositionSchema,
  to: PositionSchema
});

const REQUIRED: RequiredParams = {
  get_next: ['fromLine'],
  get_previous: ['fromLine'],
  get_parent: ['fromLine'],
  get_siblings: ['fromLine'],
  get_boundaries: ['startLine'],
  get_block: ['headingText'],
  move_block: ['headingText', 'targetLine'],
  select_paragraph: ['line'],
  select_word: ['position'],
  expand_selection: ['range'],
  outline: []
};

const inputSchema = z.object({
  documentId: z.string(),
  operation: z.enum([
    'get_next',
    'get_previous',
    'get_parent',
    'get_siblings',
    'get_boundaries',
    'get_block',
    'move_block',
    'select_paragraph',
    'select_word',
    'expand_selection',
    'outline'
  ]),

  // Operation-specific parameters (all optional)
  fromLine: z.number().optional(),
  level: z.number().min(1).max(6).optional(),
  startLine: z.number().optional(),
  headingText: z.string().optional(),
  targetLine: z.number().optional(),
  line: z.number().optional(),
  position: PositionSchema.optional(),
  range: RangeSchema.optional(),
  maxDepth: z.number().min(1).max(6).optional().describe('Deepest heading level for outline'),
  rangeLevel: z
    .enum(['word', 'sentence', 'paragraph'])
    .optional()
    .describe('Expansion level for expand_selection')
});
type Args = Required<z.infer<typeof inputSchema>>; // required params are checked by requireParams at runtime

function sectionEnd(
  toc: Array<{ line: number; level: number }>,
  index: number,
  totalLines: number
): number {
  const next = toc.slice(index + 1).find((h) => h.level <= toc[index].level);
  return next ? next.line - 1 : totalLines;
}

function countWords(text: string): number {
  return text.split(/\s+/).filter(Boolean).length;
}

function buildOutline(documentId: string, maxDepth = 6): string {
  const lines = (tiptapClient.getContent(documentId, 'text') as string).split('\n');
  const toc = tiptapClient.getTableOfContents(documentId);
  const totalWords = countWords(lines.join(' '));
  const out = [`Outline "${documentId}": ${lines.length} lines, ${totalWords} words`];
  toc.forEach((h, i) => {
    if (h.level > maxDepth) return;
    const body = lines.slice(h.line, sectionEnd(toc, i, lines.length)).join('\n');
    const hash = createHash('sha1').update(body).digest('hex').slice(0, 6);
    const indent = '  '.repeat(h.level - 1);
    out.push(
      `L${h.line} ${indent}${'#'.repeat(h.level)} ${h.text}  (words ${countWords(body)}, sec-hash ${hash})`
    );
  });
  return out.join('\n');
}

export const navigateTool = {
  name: 'navigate',
  description: `Structure-aware navigation over headings/paragraphs. Operations:
get_next / get_previous: Requires: fromLine. Optional: level.
get_parent / get_siblings: Requires: fromLine.
get_boundaries: line range of the block (heading to next heading of same/higher level). Requires: startLine.
get_block: block text. Requires: headingText.
move_block: Requires: headingText, targetLine.
select_paragraph: range of paragraph. Requires: line.
select_word: Requires: position.
expand_selection: grow range to word|sentence|paragraph. Requires: range. Optional: level.
outline: cheap heading map (line, level, section words, hash; compare hashes to spot changed sections). Optional: maxDepth (1-6).
Example: { "operation": "get_next", "fromLine": 25, "level": 2 }`,

  inputSchema,

  handler: async (args: Args) => {
    requireParams('navigate', args, REQUIRED);
    try {
      const { documentId, operation } = args;

      switch (operation) {
        case 'outline':
          return { content: [{ type: 'text', text: buildOutline(documentId, args.maxDepth) }] };

        case 'get_next': {
          const { fromLine, level } = args;
          if (fromLine === undefined) throw new Error('fromLine is required for get_next');

          const heading = tiptapClient.getNextHeading(documentId, fromLine, level);

          if (!heading) {
            return {
              content: [
                {
                  type: 'text',
                  text: `No next heading found${level ? ` at level ${level}` : ''}`
                }
              ]
            };
          }

          return {
            content: [
              {
                type: 'text',
                text: `Next heading: "${heading.text}" at line ${heading.line} (level ${heading.level})`
              }
            ]
          };
        }

        case 'get_previous': {
          const { fromLine, level } = args;
          if (fromLine === undefined) throw new Error('fromLine is required for get_previous');

          const heading = tiptapClient.getPreviousHeading(documentId, fromLine, level);

          if (!heading) {
            return {
              content: [
                {
                  type: 'text',
                  text: `No previous heading found${level ? ` at level ${level}` : ''}`
                }
              ]
            };
          }

          return {
            content: [
              {
                type: 'text',
                text: `Previous heading: "${heading.text}" at line ${heading.line} (level ${heading.level})`
              }
            ]
          };
        }

        case 'get_parent': {
          const { fromLine } = args;
          if (fromLine === undefined) throw new Error('fromLine is required for get_parent');

          const heading = tiptapClient.getParentHeading(documentId, fromLine);

          if (!heading) {
            return {
              content: [
                {
                  type: 'text',
                  text: 'No parent heading found (at top level)'
                }
              ]
            };
          }

          return {
            content: [
              {
                type: 'text',
                text: `Parent heading: "${heading.text}" at line ${heading.line} (level ${heading.level})`
              }
            ]
          };
        }

        case 'get_siblings': {
          const { fromLine } = args;
          if (fromLine === undefined) throw new Error('fromLine is required for get_siblings');

          const siblings = tiptapClient.getSiblingHeadings(documentId, fromLine);

          if (siblings.length === 0) {
            return {
              content: [
                {
                  type: 'text',
                  text: 'No sibling headings found'
                }
              ]
            };
          }

          const siblingList = siblings
            .map((s) => `  Line ${s.line}: ${s.text} (h${s.level})`)
            .join('\n');

          return {
            content: [
              {
                type: 'text',
                text: `Found ${siblings.length} sibling heading${siblings.length !== 1 ? 's' : ''}:\n${siblingList}`
              }
            ]
          };
        }

        case 'get_boundaries': {
          const { startLine } = args;
          if (startLine === undefined) throw new Error('startLine is required for get_boundaries');

          const boundaries = tiptapClient.getBlockBoundaries(documentId, startLine);

          return {
            content: [
              {
                type: 'text',
                text: `Block boundaries: lines ${boundaries.start}-${boundaries.end}`
              }
            ]
          };
        }

        case 'get_block': {
          const { headingText, level } = args;
          if (!headingText) throw new Error('headingText is required for get_block');

          const block = tiptapClient.getBlock(documentId, headingText, level);

          if (!block) {
            return {
              content: [
                {
                  type: 'text',
                  text: `Block "${headingText}"${level ? ` (level ${level})` : ''} not found`
                }
              ]
            };
          }

          return {
            content: [
              {
                type: 'text',
                text: block.join('\n')
              }
            ]
          };
        }

        case 'move_block': {
          const { headingText, targetLine, level } = args;
          if (!headingText) throw new Error('headingText is required for move_block');
          if (targetLine === undefined) throw new Error('targetLine is required for move_block');

          tiptapClient.moveBlock(documentId, headingText, targetLine, level);

          return {
            content: [
              {
                type: 'text',
                text: `Moved block "${headingText}" to line ${targetLine}`
              }
            ]
          };
        }

        case 'select_paragraph': {
          const { line } = args;
          if (line === undefined) throw new Error('line is required for select_paragraph');

          const range = tiptapClient.selectParagraphAtLine(documentId, line);

          return {
            content: [
              {
                type: 'text',
                text: `Selected paragraph: lines ${range.from.line}-${range.to.line}`
              }
            ]
          };
        }

        case 'select_word': {
          const { position } = args;
          if (!position) throw new Error('position is required for select_word');

          const range = tiptapClient.selectWordAtPosition(documentId, position);

          return {
            content: [
              {
                type: 'text',
                text: `Selected word: ${range.from.line}:${range.from.column} to ${range.to.line}:${range.to.column}`
              }
            ]
          };
        }

        case 'expand_selection': {
          const { range } = args;
          if (!range) throw new Error('range is required for expand_selection');

          const expanded = tiptapClient.expandSelection(documentId, range);

          return {
            content: [
              {
                type: 'text',
                text: `Expanded selection: ${expanded.from.line}:${expanded.from.column} to ${expanded.to.line}:${expanded.to.column}`
              }
            ]
          };
        }

        default:
          throw new Error(`Unknown operation: ${operation}`);
      }
    } catch (error) {
      throw new UserError(`Error in navigate.${args.operation}: ${errorMessage(error)}`);
    }
  }
};
