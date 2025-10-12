/**
 * Clipboard Tool Group - Cut/copy/paste operations
 * Operations: cut_text, copy_text, paste_text, cut_block, copy_block, paste_block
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

export const clipboardTool = {
  name: 'clipboard',
  description: `A complete suite for cut, copy, and paste operations, supporting both character-level text and structural markdown blocks. Each document maintains its own independent clipboard.

---
cut_text
Delete text from a range and save it to the document's clipboard. The first step in a "move" workflow for arbitrary text.

USE CASES
 Move a sentence or phrase to a new location.
 Relocate a code snippet.
WORKFLOW
    1. \`cut_text\` to remove and copy.
    2. \`paste_text\` to insert at the new position.
EXAMPLE
    { "operation": "cut_text", "range": { "from": { "line": 15, "column": 1 }, "to": { "line": 15, "column": 25 } } }

---
copy_text
Copy text from a range to the document's clipboard without deleting it. Ideal for duplicating content.

USE CASES
 Duplicate a line of code or configuration.
 Copy an example for modification.
WORKFLOW
    1. \`copy_text\` to copy.
    2. \`paste_text\` to insert the duplicate.
EXAMPLE
    { "operation": "copy_text", "range": { "from": { "line": 10, "column": 5 }, "to": { "line": 10, "column": 30 } } }

---
paste_text
Insert content from the document's clipboard at a precise line:column position. Completes a cut/copy workflow.

EXAMPLE
    { "operation": "paste_text", "position": { "line": 20, "column": 1 } }

---
cut_block
Cut an entire markdown block (from one heading to the next of the same or higher level) to the clipboard.

EXAMPLE
    { "operation": "cut_block", "headingText": "Introduction" }

---
copy_block
Copy an entire markdown block to the clipboard without deleting it.

EXAMPLE
    { "operation": "copy_block", "headingText": "Conclusion", "level": 2 }

---
paste_block
Paste a block from the clipboard, inserting its content at a specific line.

EXAMPLE
    { "operation": "paste_block", "line": 5 }`,

  inputSchema: z.object({
    documentId: z.string().describe('Document identifier'),
    operation: z
      .enum(['cut_text', 'copy_text', 'paste_text', 'cut_block', 'copy_block', 'paste_block'])
      .describe('Clipboard operation to perform'),

    // Operation-specific parameters (all optional)
    range: RangeSchema.optional().describe('Range for cut_text/copy_text'),
    position: PositionSchema.optional().describe('Position for paste_text'),
    headingText: z.string().optional().describe('Heading text for block operations'),
    level: z.number().min(1).max(6).optional().describe('Heading level (1-6) for block operations'),
    line: z.number().optional().describe('Line number for paste_block')
  }),

  handler: async (args: any) => {
    try {
      const { documentId, operation } = args;

      switch (operation) {
        case 'cut_text': {
          const { range } = args;
          if (!range) throw new Error('range is required for cut_text');

          const text = tiptapClient.cutText(documentId, range);

          return {
            content: [
              {
                type: 'text',
                text: `Cut text from ${range.from.line}:${range.from.column} to ${range.to.line}:${range.to.column} (${text.length} characters)`
              }
            ]
          };
        }

        case 'copy_text': {
          const { range } = args;
          if (!range) throw new Error('range is required for copy_text');

          const text = tiptapClient.copyText(documentId, range);

          return {
            content: [
              {
                type: 'text',
                text: `Copied text from ${range.from.line}:${range.from.column} to ${range.to.line}:${range.to.column} (${text.length} characters)`
              }
            ]
          };
        }

        case 'paste_text': {
          const { position } = args;
          if (!position) throw new Error('position is required for paste_text');

          tiptapClient.pasteText(documentId, position);

          return {
            content: [
              {
                type: 'text',
                text: `Pasted text at ${position.line}:${position.column}`
              }
            ]
          };
        }

        case 'cut_block': {
          const { headingText, level } = args;
          if (!headingText) throw new Error('headingText is required for cut_block');

          const block = tiptapClient.cutBlock(documentId, headingText, level);

          return {
            content: [
              {
                type: 'text',
                text: `Cut block "${headingText}" (${block.length} lines) to clipboard`
              }
            ]
          };
        }

        case 'copy_block': {
          const { headingText, level } = args;
          if (!headingText) throw new Error('headingText is required for copy_block');

          const block = tiptapClient.copyBlock(documentId, headingText, level);

          return {
            content: [
              {
                type: 'text',
                text: `Copied block "${headingText}" (${block.length} lines) to clipboard`
              }
            ]
          };
        }

        case 'paste_block': {
          const { line } = args;
          if (line === undefined) throw new Error('line is required for paste_block');

          tiptapClient.pasteBlock(documentId, line);

          return {
            content: [
              {
                type: 'text',
                text: `Pasted block at line ${line}`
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
            text: `Error in clipboard.${args.operation}: ${error.message}`
          }
        ]
      };
    }
  }
};
