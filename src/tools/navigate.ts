/**
 * Navigate Tool Group - Smart navigation through document structure
 * Operations: get_next, get_previous, get_parent, get_siblings, get_boundaries,
 *             get_block, move_block, select_paragraph, select_word, expand_selection
 */

import { z } from 'zod';
import { tiptapClient } from '../tiptap/client.js';

// Define range schema
const PositionSchema = z.object({
  line: z.number().describe('Line number (1-indexed)'),
  column: z.number().describe('Column number (1-indexed)')
});

const RangeSchema = z.object({
  from: PositionSchema.describe('Start position'),
  to: PositionSchema.describe('End position')
});

export const navigateTool = {
  name: 'navigate',
  description: `A suite for structure-aware navigation and selection. These tools understand the document's hierarchy (headings, paragraphs) to enable intelligent movement and content selection.

---
get_next / get_previous
Navigate to the next or previous heading from a given line, optionally filtering by level.

USE CASES
 Iterate through sections of a document.
 Find the start of the next chapter.
EXAMPLE
    { "operation": "get_next", "fromLine": 25, "level": 2 }

---
get_parent / get_siblings
Navigate the document's hierarchy. Find the parent heading of the current section or list all sibling headings at the same level.

USE CASES
 Build a breadcrumb trail for the current location.
 List all subsections within a chapter.
EXAMPLE
    { "operation": "get_parent", "fromLine": 45 }

---
get_boundaries
Get the start and end line numbers for a markdown block, defined as the content from one heading to the next of the same or higher level.

USE CASES
 Determine the line range for a \`edit.move_lines\` operation.
 Get the scope for applying a bulk format change.
EXAMPLE
    { "operation": "get_boundaries", "startLine": 15 }

---
get_block
Extract the full text content of a markdown block by its heading text.

EXAMPLE
    { "operation": "get_block", "headingText": "API Reference" }

---
move_block
Atomically move an entire markdown block to a new line. Far more token-efficient than cutting and pasting.

USE CASES
 Reorder chapters in a document.
 Move a section to an appendix.
EXAMPLE
    { "operation": "move_block", "headingText": "Conclusion", "targetLine": 50 }

---
select_paragraph / select_word
Get the precise character-level range for a paragraph or a word at a given position.

USE CASES
 Get the range of a paragraph to cut it to the clipboard.
 Select a variable name to replace it.
EXAMPLE
    { "operation": "select_word", "position": { "line": 10, "column": 15 } }

---
expand_selection
Intelligently expand a given text range to the next semantic boundary (word, sentence, or paragraph).

EXAMPLE
    { "operation": "expand_selection", "range": { "from": { "line": 20, "column": 5 }, "to": { "line": 20, "column": 6 } }, "level": "sentence" }`,

  inputSchema: z.object({
    documentId: z.string().describe('Document identifier'),
    operation: z
      .enum([
        'get_next',
        'get_previous',
        'get_parent',
        'get_siblings',
        'get_boundaries',
        'get_block',
        'move_block',
        'select_paragraph',
        'select_word',
        'expand_selection'
      ])
      .describe('Navigation operation to perform'),

    // Operation-specific parameters (all optional)
    fromLine: z.number().optional().describe('Starting line for navigation'),
    level: z.number().min(1).max(6).optional().describe('Heading level filter'),
    startLine: z.number().optional().describe('Start line for get_boundaries'),
    headingText: z.string().optional().describe('Heading text for get_block/move_block'),
    targetLine: z.number().optional().describe('Target line for move_block'),
    line: z.number().optional().describe('Line for select_paragraph'),
    position: PositionSchema.optional().describe('Position for select_word'),
    range: RangeSchema.optional().describe('Range for expand_selection'),
    rangeLevel: z
      .enum(['word', 'sentence', 'paragraph'])
      .optional()
      .describe('Expansion level for expand_selection')
  }),

  handler: async (args: any) => {
    try {
      const { documentId, operation } = args;

      switch (operation) {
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
          if (startLine === undefined)
            throw new Error('startLine is required for get_boundaries');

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
    } catch (error: any) {
      return {
        content: [
          {
            type: 'text',
            text: `Error in navigate.${args.operation}: ${error.message}`
          }
        ]
      };
    }
  }
};
