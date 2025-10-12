/**
 * Edit Tool Group - Direct text manipulation at character and line level
 * Operations: insert_text, delete_range, replace_range, replace_all, get_text_range,
 *             get_lines, insert_lines, delete_lines, move_lines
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

export const editTool = {
  name: 'edit',
  description: `A comprehensive suite for direct text manipulation, offering both character-level and line-level editing capabilities. These tools are designed for token-efficient, surgical edits that avoid regenerating large blocks of content.

---
insert_text
Insert text at a precise line:column position. Ideal for surgical edits like adding a missing word, punctuation, or injecting a code snippet.

USE CASES
 Add a missing word or punctuation.
 Insert a line break to split a paragraph (\`\\n\\n\`).
 Inject a code snippet or a JSON key-value pair.
EXAMPLE
    { "operation": "insert_text", "position": { "line": 8, "column": 15 }, "text": ",\\"newKey\\":\\"value\\"" }

---
delete_range
Delete text from a precise character-level range. Perfect for removing a specific word, phrase, or sentence without regenerating content.

USE CASES
 Remove a single word or phrase.
 Strip quotes or punctuation around a string.
 Join paragraphs by deleting the blank lines between them.
EXAMPLE
    { "operation": "delete_range", "range": { "from": { "line": 5, "column": 10 }, "to": { "line": 5, "column": 20 } } }
    \`-]\`\`

---
replace_range
Replace text in a specific range. The go-to tool for single-occurrence edits like fixing a typo, renaming a single variable, or updating a value.

USE CASES
 Fix a typo or change wording.
 Update a JSON value or a function name.
 Change a Markdown heading level.
EXAMPLE
    { "operation": "replace_range", "range": { "from": { "line": 10, "column": 15 }, "to": { "line": 10, "column": 22 } }, "text": "receive" }

---
replace_all
Atomically replace all occurrences of a search text. Massively token-efficient for global find-and-replace operations.

USE CASES
 Rename a variable or function across an entire file.
 Fix a recurring typo or update terminology globally.
 Standardize formatting, like changing list bullets from '-' to '*'.
EXAMPLE
    { "operation": "replace_all", "searchText": "oldName", "replaceText": "newName", "caseSensitive": true }

---
get_text_range
Extract and retrieve the text content from a specific character-level range.

USE CASES
 Read a specific word, sentence, or value before deciding to edit it.
 Verify the content of a range before performing a deletion or replacement.
EXAMPLE
    { "operation": "get_text_range", "range": { "from": { "line": 1, "column": 1 }, "to": { "line": 1, "column": 6 } } }

---
get_lines
Retrieve a specific range of lines for inspection or processing. More efficient than reading the entire document.

USE CASES
 Preview a section or paragraph before editing.
 Extract a function's implementation for analysis.
 Review content before moving or deleting it.
EXAMPLE
    { "operation": "get_lines", "startLine": 50, "endLine": 60 }

---
insert_lines
Insert an array of new lines at a specific line number.

USE CASES
 Add a new function or block of code.
 Insert a paragraph of text.
 Add a list of items.
EXAMPLE
    { "operation": "insert_lines", "line": 10, "lines": ["First new line", "Second new line"] }

---
delete_lines
Delete a range of lines by their line numbers.

USE CASES
 Remove an entire function, paragraph, or configuration block.
 Delete a section of a document.
EXAMPLE
    { "operation": "delete_lines", "startLine": 10, "endLine": 15 }

---
move_lines
Move a range of lines to a new position without rewriting content. Extremely token-efficient for reorganizing document structure.

USE CASES
 Reorder functions or import statements in a code file.
 Move a paragraph or section to a different part of a document.
 Restructure a document's flow.
EXAMPLE
    { "operation": "move_lines", "startLine": 50, "endLine": 65, "targetLine": 10 }
`,

  inputSchema: z.object({
    documentId: z.string().describe('Document identifier'),
    operation: z
      .enum([
        'insert_text',
        'delete_range',
        'replace_range',
        'replace_all',
        'get_text_range',
        'get_lines',
        'insert_lines',
        'delete_lines',
        'move_lines'
      ])
      .describe('Edit operation to perform'),

    // Operation-specific parameters (all optional)
    position: PositionSchema.optional().describe('Position for insert_text'),
    range: RangeSchema.optional().describe('Range for delete_range/replace_range/get_text_range'),
    text: z.string().optional().describe('Text for insert_text/replace_range'),
    searchText: z.string().optional().describe('Search text for replace_all'),
    replaceText: z.string().optional().describe('Replacement text for replace_all'),
    caseSensitive: z.boolean().optional().describe('Case sensitive for replace_all'),
    startLine: z.number().optional().describe('Start line for line operations'),
    endLine: z.number().optional().describe('End line for line operations'),
    lines: z.array(z.string()).optional().describe('Array of lines for insert_lines'),
    line: z.number().optional().describe('Line number for insert_lines'),
    targetLine: z.number().optional().describe('Target line for move_lines')
  }),

  handler: async (args: any) => {
    try {
      const { documentId, operation } = args;

      switch (operation) {
        case 'insert_text': {
          const { position, text } = args;
          if (!position) throw new Error('position is required for insert_text');
          if (text === undefined) throw new Error('text is required for insert_text');

          tiptapClient.insertText(documentId, position, text);

          return {
            content: [
              {
                type: 'text',
                text: `Inserted text at ${position.line}:${position.column}`
              }
            ]
          };
        }

        case 'delete_range': {
          const { range } = args;
          if (!range) throw new Error('range is required for delete_range');

          tiptapClient.deleteRange(documentId, range);

          return {
            content: [
              {
                type: 'text',
                text: `Deleted range from ${range.from.line}:${range.from.column} to ${range.to.line}:${range.to.column}`
              }
            ]
          };
        }

        case 'replace_range': {
          const { range, text } = args;
          if (!range) throw new Error('range is required for replace_range');
          if (text === undefined) throw new Error('text is required for replace_range');

          tiptapClient.replaceRange(documentId, range, text);

          return {
            content: [
              {
                type: 'text',
                text: `Replaced range from ${range.from.line}:${range.from.column} to ${range.to.line}:${range.to.column}`
              }
            ]
          };
        }

        case 'replace_all': {
          const { searchText, replaceText, caseSensitive = false } = args;
          if (!searchText) throw new Error('searchText is required for replace_all');
          if (replaceText === undefined)
            throw new Error('replaceText is required for replace_all');

          const count = tiptapClient.replaceAll(documentId, searchText, replaceText, caseSensitive);

          return {
            content: [
              {
                type: 'text',
                text: `Replaced ${count} occurrence${count !== 1 ? 's' : ''} of "${searchText}" with "${replaceText}"`
              }
            ]
          };
        }

        case 'get_text_range': {
          const { range } = args;
          if (!range) throw new Error('range is required for get_text_range');

          const text = tiptapClient.getTextInRange(documentId, range);

          return {
            content: [
              {
                type: 'text',
                text: text
              }
            ]
          };
        }

        case 'get_lines': {
          const { startLine, endLine } = args;
          if (startLine === undefined) throw new Error('startLine is required for get_lines');
          if (endLine === undefined) throw new Error('endLine is required for get_lines');

          const lines = tiptapClient.getLines(documentId, startLine, endLine);

          return {
            content: [
              {
                type: 'text',
                text: lines.join('\n')
              }
            ]
          };
        }

        case 'insert_lines': {
          const { line, lines } = args;
          if (line === undefined) throw new Error('line is required for insert_lines');
          if (!lines) throw new Error('lines is required for insert_lines');

          tiptapClient.insertLines(documentId, line, lines);

          return {
            content: [
              {
                type: 'text',
                text: `Inserted ${lines.length} lines at line ${line}`
              }
            ]
          };
        }

        case 'delete_lines': {
          const { startLine, endLine } = args;
          if (startLine === undefined) throw new Error('startLine is required for delete_lines');
          if (endLine === undefined) throw new Error('endLine is required for delete_lines');

          tiptapClient.deleteLines(documentId, startLine, endLine);

          return {
            content: [
              {
                type: 'text',
                text: `Deleted lines ${startLine}-${endLine}`
              }
            ]
          };
        }

        case 'move_lines': {
          const { startLine, endLine, targetLine } = args;
          if (startLine === undefined) throw new Error('startLine is required for move_lines');
          if (endLine === undefined) throw new Error('endLine is required for move_lines');
          if (targetLine === undefined) throw new Error('targetLine is required for move_lines');

          tiptapClient.moveLines(documentId, startLine, endLine, targetLine);

          return {
            content: [
              {
                type: 'text',
                text: `Moved lines ${startLine}-${endLine} to line ${targetLine}`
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
            text: `Error in edit.${args.operation}: ${error.message}`
          }
        ]
      };
    }
  }
};
