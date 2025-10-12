/**
 * Format Tool Group - Text styling, layout, and transformations
 * Operations: apply_style, apply_heading, convert_levels, indent, dedent, to_list,
 *             toggle_list_type, wrap_quote, extract_quote, uppercase, lowercase,
 *             titlecase, camelcase, snakecase, kebabcase, slugify, reverse,
 *             sort_lines, deduplicate_lines, normalize_whitespace, trim_trailing,
 *             ensure_newline, toggle_comment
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

export const formatTool = {
  name: 'format',
  description: `A comprehensive suite for text styling, layout, and transformation. These tools are designed for token-efficient, surgical edits that avoid regenerating large blocks of content.

---
apply_style
Apply inline styling (bold, italic, etc.) to a specific text range.

USE CASES
 Emphasize a word or phrase.
 Mark text as code.
EXAMPLE
    { "operation": "apply_style", "range": { "from": { "line": 5, "column": 10 }, "to": { "line": 5, "column": 20 } }, "format": "bold" }

---
apply_heading
Convert a line of text into a markdown heading (h1-h6).

USE CASES
 Create a new section.
 Change the level of an existing heading.
EXAMPLE
    { "operation": "apply_heading", "line": 10, "format": "h2" }

---
convert_levels
Change all headings of a specific level to another level throughout the document.

USE CASES
 Demote all h2s to h3s when restructuring.
 Promote all h4s to h3s to flatten hierarchy.
EXAMPLE
    { "operation": "convert_levels", "fromLevel": 2, "toLevel": 3 }

---
indent
Indent a range of lines.

USE CASES
 Nest list items.
 Format a code block.
EXAMPLE
    { "operation": "indent", "startLine": 15, "endLine": 20, "indentString": "  " }

---
dedent
Remove one level of indentation from a range of lines.

USE CASES
 Un-nest list items.
 Fix over-indented code.
EXAMPLE
    { "operation": "dedent", "startLine": 15, "endLine": 20, "indentString": "  " }

---
to_list
Convert a range of lines into a bulleted or numbered list.

EXAMPLE
    { "operation": "to_list", "startLine": 25, "endLine": 30, "listType": "bullet" }

---
toggle_list_type
Switch a list between bulleted and numbered formats.

EXAMPLE
    { "operation": "toggle_list_type", "startLine": 25, "endLine": 30 }

---
wrap_quote
Wrap a range of lines in a markdown blockquote.

EXAMPLE
    { "operation": "wrap_quote", "startLine": 40, "endLine": 45 }

---
extract_quote
Remove blockquote formatting from a range of lines.

EXAMPLE
    { "operation": "extract_quote", "startLine": 40, "endLine": 45 }

---
Text Transformations (uppercase, lowercase, titlecase, camelcase, snakecase, kebabcase, slugify, reverse)
Apply a case or format transformation to a specific text range.

EXAMPLE
    { "operation": "uppercase", "range": { "from": { "line": 50, "column": 1 }, "to": { "line": 50, "column": 15 } } }

---
sort_lines
Sort a range of lines alphabetically, either ascending or descending.

EXAMPLE
    { "operation": "sort_lines", "startLine": 60, "endLine": 70, "descending": false }

---
deduplicate_lines
Remove duplicate lines within a specified range.

EXAMPLE
    { "operation": "deduplicate_lines", "startLine": 60, "endLine": 70 }

---
normalize_whitespace
Collapse multiple consecutive blank lines into a single blank line throughout the document.

EXAMPLE
    { "operation": "normalize_whitespace" }

---
trim_trailing
Remove trailing whitespace from the end of every line in the document.

EXAMPLE
    { "operation": "trim_trailing" }

---
toggle_comment
Add or remove comment syntax from a range of lines, based on whether the lines are already commented.

EXAMPLE
    { "operation": "toggle_comment", "startLine": 80, "endLine": 85, "commentSyntax": "// " }

---
ensure_newline
Ensure the document ends with a final newline character, a common requirement for many text file formats.

EXAMPLE
    { "operation": "ensure_newline" }`,

  inputSchema: z.object({
    documentId: z.string().describe('Document identifier'),
    operation: z
      .enum([
        'apply_style',
        'apply_heading',
        'convert_levels',
        'indent',
        'dedent',
        'to_list',
        'toggle_list_type',
        'wrap_quote',
        'extract_quote',
        'uppercase',
        'lowercase',
        'titlecase',
        'camelcase',
        'snakecase',
        'kebabcase',
        'slugify',
        'reverse',
        'sort_lines',
        'deduplicate_lines',
        'normalize_whitespace',
        'trim_trailing',
        'ensure_newline',
        'toggle_comment'
      ])
      .describe('Format operation to perform'),

    // Operation-specific parameters (all optional)
    range: RangeSchema.optional().describe('Range for apply_style/transformations'),
    format: z
      .enum(['bold', 'italic', 'strike', 'code', 'h1', 'h2', 'h3', 'h4', 'h5', 'h6'])
      .optional()
      .describe('Format for apply_style/apply_heading'),
    startLine: z.number().optional().describe('Start line for line-based operations'),
    endLine: z.number().optional().describe('End line for line-based operations'),
    listType: z
      .enum(['bullet', 'numbered'])
      .optional()
      .describe('List type for to_list'),
    indentString: z.string().optional().describe('Indent string (default: "  ")'),
    commentSyntax: z.string().optional().describe('Comment syntax (default: "// ")'),
    fromLevel: z.number().min(1).max(6).optional().describe('Source heading level'),
    toLevel: z.number().min(1).max(6).optional().describe('Target heading level'),
    line: z.number().optional().describe('Line number for apply_heading'),
    descending: z.boolean().optional().describe('Sort descending (default: false)')
  }),

  handler: async (args: any) => {
    try {
      const { documentId, operation } = args;

      switch (operation) {
        case 'apply_style': {
          const { range, format } = args;
          if (!range) throw new Error('range is required for apply_style');
          if (!format) throw new Error('format is required for apply_style');

          tiptapClient.applyFormatting(documentId, range, format);

          return {
            content: [
              {
                type: 'text',
                text: `Applied ${format} style to range ${range.from.line}:${range.from.column} to ${range.to.line}:${range.to.column}`
              }
            ]
          };
        }

        case 'apply_heading': {
          const { line, format } = args;
          if (line === undefined) throw new Error('line is required for apply_heading');
          if (!format || !format.match(/^h[1-6]$/))
            throw new Error('format must be h1-h6 for apply_heading');

          const level = parseInt(format.substring(1));
          const lines = tiptapClient
            .getContent(documentId, 'text')
            .split('\n');
          const lineText = lines[line - 1];

          // Remove existing heading markers and apply new level
          const cleanText = lineText.replace(/^#+\s+/, '');
          const newHeading = '#'.repeat(level) + ' ' + cleanText;

          tiptapClient.deleteLines(documentId, line, line);
          tiptapClient.insertLines(documentId, line, [newHeading]);

          return {
            content: [
              {
                type: 'text',
                text: `Applied ${format} to line ${line}`
              }
            ]
          };
        }

        case 'convert_levels': {
          const { fromLevel, toLevel } = args;
          if (fromLevel === undefined)
            throw new Error('fromLevel is required for convert_levels');
          if (toLevel === undefined) throw new Error('toLevel is required for convert_levels');

          tiptapClient.convertHeadingLevels(documentId, fromLevel, toLevel);

          return {
            content: [
              {
                type: 'text',
                text: `Converted all h${fromLevel} headings to h${toLevel}`
              }
            ]
          };
        }

        case 'indent': {
          const { startLine, endLine, indentString = '  ' } = args;
          if (startLine === undefined) throw new Error('startLine is required for indent');
          if (endLine === undefined) throw new Error('endLine is required for indent');

          tiptapClient.indentLines(documentId, startLine, endLine, indentString);

          return {
            content: [
              {
                type: 'text',
                text: `Indented lines ${startLine}-${endLine}`
              }
            ]
          };
        }

        case 'dedent': {
          const { startLine, endLine, indentString = '  ' } = args;
          if (startLine === undefined) throw new Error('startLine is required for dedent');
          if (endLine === undefined) throw new Error('endLine is required for dedent');

          tiptapClient.dedentLines(documentId, startLine, endLine, indentString);

          return {
            content: [
              {
                type: 'text',
                text: `Dedented lines ${startLine}-${endLine}`
              }
            ]
          };
        }

        case 'to_list': {
          const { startLine, endLine, listType } = args;
          if (startLine === undefined) throw new Error('startLine is required for to_list');
          if (endLine === undefined) throw new Error('endLine is required for to_list');
          if (!listType) throw new Error('listType is required for to_list');

          tiptapClient.convertToList(documentId, startLine, endLine, listType);

          return {
            content: [
              {
                type: 'text',
                text: `Converted lines ${startLine}-${endLine} to ${listType} list`
              }
            ]
          };
        }

        case 'toggle_list_type': {
          const { startLine, endLine } = args;
          if (startLine === undefined)
            throw new Error('startLine is required for toggle_list_type');
          if (endLine === undefined) throw new Error('endLine is required for toggle_list_type');

          tiptapClient.convertListType(documentId, startLine, endLine);

          return {
            content: [
              {
                type: 'text',
                text: `Toggled list type for lines ${startLine}-${endLine}`
              }
            ]
          };
        }

        case 'wrap_quote': {
          const { startLine, endLine } = args;
          if (startLine === undefined) throw new Error('startLine is required for wrap_quote');
          if (endLine === undefined) throw new Error('endLine is required for wrap_quote');

          tiptapClient.wrapInBlockquote(documentId, startLine, endLine);

          return {
            content: [
              {
                type: 'text',
                text: `Wrapped lines ${startLine}-${endLine} in blockquote`
              }
            ]
          };
        }

        case 'extract_quote': {
          const { startLine, endLine } = args;
          if (startLine === undefined)
            throw new Error('startLine is required for extract_quote');
          if (endLine === undefined) throw new Error('endLine is required for extract_quote');

          tiptapClient.extractBlockquote(documentId, startLine, endLine);

          return {
            content: [
              {
                type: 'text',
                text: `Removed blockquote formatting from lines ${startLine}-${endLine}`
              }
            ]
          };
        }

        case 'uppercase':
        case 'lowercase':
        case 'titlecase':
        case 'camelcase':
        case 'snakecase':
        case 'kebabcase':
        case 'slugify':
        case 'reverse': {
          const { range } = args;
          if (!range) throw new Error(`range is required for ${operation}`);

          tiptapClient.transformText(documentId, range, operation);

          return {
            content: [
              {
                type: 'text',
                text: `Transformed text to ${operation} from ${range.from.line}:${range.from.column} to ${range.to.line}:${range.to.column}`
              }
            ]
          };
        }

        case 'sort_lines': {
          const { startLine, endLine, descending = false } = args;
          if (startLine === undefined) throw new Error('startLine is required for sort_lines');
          if (endLine === undefined) throw new Error('endLine is required for sort_lines');

          tiptapClient.sortLines(documentId, startLine, endLine, descending);

          return {
            content: [
              {
                type: 'text',
                text: `Sorted lines ${startLine}-${endLine} ${descending ? 'descending' : 'ascending'}`
              }
            ]
          };
        }

        case 'deduplicate_lines': {
          const { startLine, endLine } = args;
          if (startLine === undefined)
            throw new Error('startLine is required for deduplicate_lines');
          if (endLine === undefined)
            throw new Error('endLine is required for deduplicate_lines');

          tiptapClient.deduplicateLines(documentId, startLine, endLine);

          return {
            content: [
              {
                type: 'text',
                text: `Deduplicated lines ${startLine}-${endLine}`
              }
            ]
          };
        }

        case 'normalize_whitespace': {
          tiptapClient.normalizeWhitespace(documentId);

          return {
            content: [
              {
                type: 'text',
                text: 'Normalized whitespace (collapsed multiple blank lines)'
              }
            ]
          };
        }

        case 'trim_trailing': {
          tiptapClient.trimTrailingWhitespace(documentId);

          return {
            content: [
              {
                type: 'text',
                text: 'Trimmed trailing whitespace from all lines'
              }
            ]
          };
        }

        case 'ensure_newline': {
          tiptapClient.ensureFinalNewline(documentId);

          return {
            content: [
              {
                type: 'text',
                text: 'Ensured document ends with newline'
              }
            ]
          };
        }

        case 'toggle_comment': {
          const { startLine, endLine, commentSyntax = '// ' } = args;
          if (startLine === undefined)
            throw new Error('startLine is required for toggle_comment');
          if (endLine === undefined) throw new Error('endLine is required for toggle_comment');

          // Check if lines are commented
          const lines = tiptapClient.getLines(documentId, startLine, endLine);
          const allCommented = lines.every((line) =>
            line.trim().startsWith(commentSyntax.trim())
          );

          if (allCommented) {
            tiptapClient.uncommentLines(documentId, startLine, endLine, commentSyntax);
            return {
              content: [
                {
                  type: 'text',
                  text: `Uncommented lines ${startLine}-${endLine}`
                }
              ]
            };
          } else {
            tiptapClient.commentLines(documentId, startLine, endLine, commentSyntax);
            return {
              content: [
                {
                  type: 'text',
                  text: `Commented lines ${startLine}-${endLine}`
                }
              ]
            };
          }
        }

        default:
          throw new Error(`Unknown operation: ${operation}`);
      }
    } catch (error: any) {
      return {
        content: [
          {
            type: 'text',
            text: `Error in format.${args.operation}: ${error.message}`
          }
        ]
      };
    }
  }
};
