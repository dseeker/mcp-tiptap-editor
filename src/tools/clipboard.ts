/**
 * Clipboard Tool Group - Cut/copy/paste operations
 * Operations: cut_text, copy_text, paste_text, cut_block, copy_block, paste_block
 */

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
  cut_text: ['range'],
  copy_text: ['range'],
  paste_text: ['position'],
  cut_block: ['headingText'],
  copy_block: ['headingText'],
  paste_block: ['line']
};

const inputSchema = z.object({
  documentId: z.string(),
  operation: z.enum([
    'cut_text',
    'copy_text',
    'paste_text',
    'cut_block',
    'copy_block',
    'paste_block'
  ]),

  // Operation-specific parameters (all optional)
  range: RangeSchema.optional(),
  position: PositionSchema.optional(),
  headingText: z.string().optional(),
  level: z.number().min(1).max(6).optional(),
  line: z.number().optional()
});
type Args = Required<z.infer<typeof inputSchema>>; // required params are checked by requireParams at runtime

export const clipboardTool = {
  name: 'clipboard',
  description: `Cut/copy/paste text ranges and heading blocks; each document has its own clipboard. Operations:
cut_text: delete range into clipboard. Requires: range.
copy_text: Requires: range.
paste_text: Requires: position.
cut_block: cut a heading section (to the next heading of same or higher level). Requires: headingText.
copy_block: Requires: headingText. Optional: level.
paste_block: Requires: line.
Example: { "operation": "cut_text", "range": { "from": { "line": 15, "column": 1 }, "to": { "line": 15, "column": 25 } } }`,

  inputSchema,

  handler: async (args: Args) => {
    requireParams('clipboard', args, REQUIRED);
    try {
      const { documentId, operation } = args;

      switch (operation) {
        case 'cut_text': {
          const { range } = args;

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
    } catch (error) {
      throw new UserError(`Error in clipboard.${args.operation}: ${errorMessage(error)}`);
    }
  }
};
