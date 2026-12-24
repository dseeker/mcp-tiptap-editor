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
import { assertLines } from '../tiptap/coords.js';
import { blockLines, type Lines } from './blocks.js';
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

const LINES = ['startLine', 'endLine'];
const BLOCKS = ['within', 'block', 'toBlock'];
const isLineOp = (operation: string) => REQUIRED[operation]?.includes('startLine') ?? false;
const isCaseOp = (operation: string) => REQUIRED[operation]?.join() === 'range';

const OPTIONS: Record<string, string[]> = {
  indent: ['indentString'],
  dedent: ['indentString'],
  toggle_list_type: ['listType'],
  toggle_comment: ['commentSyntax'],
  sort_lines: ['descending']
};

/** Operations for which a heading alone names its only list */
const LIST_OPS = ['to_list', 'toggle_list_type', 'sort_lines', 'deduplicate_lines'];

/** Line operations also take blocks under a heading; case operations take those and whole lines */
const PARAMS: ParamTable = {
  required: REQUIRED,
  optional: Object.fromEntries(
    Object.keys(REQUIRED).map((operation) => [
      operation,
      [
        ...(isCaseOp(operation) ? LINES : []),
        ...(isCaseOp(operation) || isLineOp(operation) ? BLOCKS : []),
        ...(OPTIONS[operation] ?? [])
      ]
    ])
  )
};

/** The same params with none required, to refuse unused ones before the target is worked out */
const ACCEPTED: ParamTable = {
  required: {},
  optional: Object.fromEntries(
    Object.keys(PARAMS.optional).map((op) => [op, [...REQUIRED[op], ...PARAMS.optional[op]]])
  )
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

/** Range of whole lines */
function wholeLines(documentId: string, { startLine, endLine }: Lines) {
  return {
    from: { line: startLine, column: 1 },
    to: { line: endLine, column: endColumn(documentId, endLine) }
  };
}

function endColumn(documentId: string, line: number): number {
  const [text = ''] = tiptapClient.getLines(documentId, line, line);
  return text.replace(/\r$/, '').length + 1;
}

/** Models guess the end of a long line, so a column past it means its end */
function clampEnd(documentId: string, range: Args['range']): Args['range'] {
  const { line, column } = range.to;
  if (!Number.isInteger(line) || line < 1) return range;
  return { ...range, to: { line, column: Math.min(column, endColumn(documentId, line)) } };
}

/**
 * Rewrites `within`/`block`, and lines sent to a case operation, to the params the operation reads.
 * `start` is how the named block begins, for the reply: the caller may not have read it.
 */
function resolveTarget(args: Args): { args: Args; start?: string } {
  const { documentId, operation } = args;
  const caseOp = isCaseOp(operation);
  const sent = (names: string[]) => names.some((name) => args[name as keyof Args] != null);
  if (!caseOp && !isLineOp(operation)) return { args };
  if ([['range'], LINES, BLOCKS].filter(sent).length > 1) {
    const forms = `${caseOp ? 'range, ' : ''}startLine/endLine or within/block`;
    throw new UserError(`format.${operation}: send only one of ${forms}; nothing applied`);
  }
  if (sent(BLOCKS)) {
    if (args.within == null) {
      throw new UserError(`format.${operation} requires: within, the heading above the block`);
    }
    const { start, ...lines } = blockLines(documentId, args, LIST_OPS.includes(operation));
    const target = caseOp ? { range: wholeLines(documentId, lines) } : lines;
    return { args: { ...args, ...target }, start };
  }
  if (caseOp && sent(LINES)) {
    checkParams('format', args, { ...PARAMS, required: { [operation]: LINES } });
    const { length } = tiptapClient.getContent(documentId, 'text').split('\n');
    assertLines(args.startLine, args.endLine, length);
    return { args: { ...args, range: wholeLines(documentId, args) } };
  }
  return {
    args: caseOp && args.range ? { ...args, range: clampEnd(documentId, args.range) } : args
  };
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
    .optional(),
  startLine: z.number().optional(),
  endLine: z.number().optional(),
  listType: z.enum(['bullet', 'numbered']).optional(),
  indentString: z.string().optional().describe('default two spaces'),
  commentSyntax: z.string().optional().describe('default "// "'),
  fromLevel: z.number().min(1).max(6).optional(),
  toLevel: z.number().min(1).max(6).optional(),
  line: z.number().optional(),
  within: z.string().optional().describe('heading path; without block: its only block or list'),
  block: z.number().optional().describe('1 = first below the heading'),
  toBlock: z.number().optional(),
  descending: z.boolean().optional()
});
type Args = Required<z.infer<typeof inputSchema>>; // required params are checked by checkParams at runtime

export const formatTool = {
  name: 'format',
  description: `Transform existing text in place: case, lists, quotes, sort, whitespace. Never read or retype the text for it: name the heading (within) and the block below it (block, toBlock; blocks are separated by blank lines).
e.g. {operation:"wrap_quote",within:"Setup",block:2,toBlock:4}
Or startLine/endLine; case ops also range. normalize_whitespace, trim_trailing, ensure_newline act on the whole document.`,

  inputSchema,
  params: PARAMS,

  handler: async (sent: Args) => {
    assertWholeLines(sent);
    checkParams('format', sent, ACCEPTED);
    try {
      const { args, start } = resolveTarget(sent);
      checkParams('format', args, PARAMS);
      const block = start === undefined ? '' : `, block "${start}"`;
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
                text: `Indented lines ${startLine}-${endLine}${block}`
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
                text: `Dedented lines ${startLine}-${endLine}${block}`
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
                text: `Converted lines ${startLine}-${endLine} to ${listType} list${block}`
              }
            ]
          };
        }

        case 'toggle_list_type': {
          const { startLine, endLine, listType } = args;

          const before = tiptapClient.getRevision(documentId);
          tiptapClient.convertListType(documentId, startLine, endLine, listType);
          const changed = tiptapClient.getRevision(documentId) !== before;

          return {
            content: [
              {
                type: 'text',
                text: changed
                  ? `Toggled list type for lines ${startLine}-${endLine}${block}`
                  : `Unchanged: no list items to convert in lines ${startLine}-${endLine}${block}`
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
                text: `Wrapped lines ${startLine}-${endLine} in blockquote${block}`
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
                text: `Removed blockquote formatting from lines ${startLine}-${endLine}${block}`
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
                text: `Transformed text to ${operation} from ${range.from.line}:${range.from.column} to ${range.to.line}:${range.to.column}${block}`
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
                text: `Sorted lines ${startLine}-${endLine} ${descending ? 'descending' : 'ascending'}${block}`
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
                text: `Deduplicated lines ${startLine}-${endLine}${block}`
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
                  text: `Uncommented lines ${startLine}-${endLine}${block}`
                }
              ]
            };
          } else {
            tiptapClient.commentLines(documentId, startLine, endLine, commentSyntax);
            return {
              content: [
                {
                  type: 'text',
                  text: `Commented lines ${startLine}-${endLine}${block}`
                }
              ]
            };
          }
        }

        default:
          throw new Error(`Unknown operation: ${operation}`);
      }
    } catch (error) {
      if (error instanceof UserError) throw error;
      throw new UserError(`Error in format.${sent.operation}: ${errorMessage(error)}`);
    }
  }
};
