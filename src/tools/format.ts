/**
 * Format Tool Group - Text styling, layout, and transformations
 * Operations: apply_style, apply_heading, convert_levels, indent, dedent, to_list,
 *             toggle_list_type, wrap_quote, extract_quote, uppercase, lowercase,
 *             titlecase, camelcase, snakecase, kebabcase, slugify, reverse,
 *             sort_lines, deduplicate_lines, normalize_whitespace, trim_trailing,
 *             ensure_newline, toggle_comment
 */

import { z } from 'zod';
import { errorMessage } from '../utils/error-message.js';
import { UserError } from 'fastmcp';
import { tiptapClient } from '../tiptap/client.js';
import { checkParams, unusedParams, type ParamTable, type RequiredParams } from './validate.js';

// Define range schema
const PositionSchema = z
  .object({
    line: z.number(),
    column: z.number()
  })
  .strict();

const RangeSchema = z
  .object({
    from: PositionSchema,
    to: PositionSchema
  })
  .strict();

const REQUIRED: RequiredParams = {
  apply_style: ['range', 'format'],
  apply_heading: ['line', 'format'],
  convert_levels: ['fromLevel', 'toLevel'],
  indent: ['startLine', 'endLine'],
  dedent: ['startLine', 'endLine'],
  to_list: ['startLine', 'endLine', 'listType'],
  toggle_list_type: ['startLine', 'endLine'],
  wrap_quote: ['startLine', 'endLine'],
  extract_quote: ['startLine', 'endLine'],
  sort_lines: ['startLine', 'endLine'],
  deduplicate_lines: ['startLine', 'endLine'],
  toggle_comment: ['startLine', 'endLine'],
  uppercase: ['range'],
  lowercase: ['range'],
  titlecase: ['range'],
  camelcase: ['range'],
  snakecase: ['range'],
  kebabcase: ['range'],
  slugify: ['range'],
  reverse: ['range']
};

const PARAMS: ParamTable = {
  required: REQUIRED,
  optional: {
    indent: ['indentString'],
    dedent: ['indentString'],
    toggle_comment: ['commentSyntax'],
    sort_lines: ['descending']
  }
};

/** Models send line operations the `range` of the case operations, or a single `line` */
function assertWholeLines(args: Args): void {
  const unused = unusedParams('format', args, PARAMS);
  const sentOther = args.range != null || args.line != null;
  if (unused && sentOther && REQUIRED[args.operation]?.includes('startLine')) {
    throw new UserError(
      `${unused}; it takes whole lines, so send startLine and endLine; nothing applied`
    );
  }
}

const inputSchema = z.object({
  documentId: z.string(),
  operation: z.enum([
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
  ]),

  // Operation-specific parameters (all optional)
  range: RangeSchema.optional(),
  format: z
    .enum(['bold', 'italic', 'strike', 'code', 'h1', 'h2', 'h3', 'h4', 'h5', 'h6'])
    .optional()
    .describe('Format for apply_style/apply_heading'),
  startLine: z.number().optional(),
  endLine: z.number().optional(),
  listType: z.enum(['bullet', 'numbered']).optional().describe('List type for to_list'),
  indentString: z.string().optional().describe('Indent string (default: "  ")'),
  commentSyntax: z.string().optional().describe('Comment syntax (default: "// ")'),
  fromLevel: z.number().min(1).max(6).optional(),
  toLevel: z.number().min(1).max(6).optional(),
  line: z.number().optional(),
  descending: z.boolean().optional().describe('Sort descending (default: false)')
});
type Args = Required<z.infer<typeof inputSchema>>; // required params are checked by checkParams at runtime

export const formatTool = {
  name: 'format',
  description: `Transform existing text in place: case, sort, lists, quotes, whitespace. You send the range, not the text.
Case/transform ops take range; normalize_whitespace, trim_trailing, ensure_newline act on the whole document.`,

  inputSchema,
  params: PARAMS,

  handler: async (args: Args) => {
    assertWholeLines(args);
    checkParams('format', args, PARAMS);
    try {
      const { documentId, operation } = args;

      switch (operation) {
        case 'apply_style': {
          const { range, format } = args;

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
          if (!format || !format.match(/^h[1-6]$/))
            throw new Error('format must be h1-h6 for apply_heading');

          const start = { line, column: 1 };
          tiptapClient.applyFormatting(documentId, { from: start, to: start }, format);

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

          // Check if lines are commented
          const lines = tiptapClient.getLines(documentId, startLine, endLine);
          const allCommented = lines.every((line) => line.trim().startsWith(commentSyntax.trim()));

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
    } catch (error) {
      throw new UserError(`Error in format.${args.operation}: ${errorMessage(error)}`);
    }
  }
};
