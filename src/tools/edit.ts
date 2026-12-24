/**
 * Edit Tool Group - Direct text manipulation at character and line level
 * Operations: insert_text, delete_range, replace_range, replace_all, get_text_range,
 *             get_lines, insert_lines, delete_lines, move_lines
 */

import { assertLines } from '../tiptap/coords.js';
import { z } from 'zod';
import { errorMessage } from '../utils/error-message.js';
import { UserError } from 'fastmcp';
import { tiptapClient } from '../tiptap/client.js';
import type { Confirmation } from '../elicitation.js';
import {
  bulkCommit,
  bulkPreview,
  bulkQuestion,
  commitConfirmation,
  type BulkSpec
} from './bulk-edit.js';
import { bodyOf, save } from './section.js';
import { receipt } from './changes.js';
import { nearQuote, resolveAnchor, sectionBounds, type Position1 } from './anchor.js';
import { clip, LISTING_CHARS, windowLine } from './listing.js';
import { headingPath } from './headings.js';
import { checkParams, type ParamTable, type RequiredParams } from './validate.js';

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
  insert_text: ['position', 'text'],
  delete_range: ['range'],
  replace_range: ['range', 'text'],
  replace_all: ['searchText', 'replaceText'],
  get_text_range: ['range'],
  get_lines: ['startLine', 'endLine'],
  insert_lines: ['line', 'lines'],
  delete_lines: ['startLine', 'endLine'],
  move_lines: ['startLine', 'endLine', 'targetLine'],
  replace_unique: ['find', 'with'],
  insert_before: ['find', 'text'],
  insert_after: ['find', 'text'],
  bulk: ['pattern', 'replacement'],
  bulk_commit: ['token']
};

const ECHO_WIDTH = 80;

/** The line(s) an edit left behind (max 3), long ones windowed around where the new text ends */
function echo(documentId: string, from: Position1, text: string): string {
  const added = text.replace(/\r\n/g, '\n').split('\n');
  const endColumn = added[added.length - 1].length + (added.length === 1 ? from.column : 1);
  const last = from.line + added.length - 1;
  // of a longer edit: the first two lines and the last
  const numbers =
    added.length > 3 ? [from.line, from.line + 1, last] : added.map((_, i) => from.line + i);
  return numbers
    .map((n) => {
      const line = tiptapClient.getLines(documentId, n, n)[0] ?? '';
      const center = n === last ? endColumn - 1 : n === from.line ? from.column - 1 : 0;
      const start = Math.max(0, Math.min(center - ECHO_WIDTH / 2, line.length - ECHO_WIDTH));
      const head = start > 0 ? '...' : '';
      const tail = start + ECHO_WIDTH < line.length ? '...' : '';
      return `\nL${n}: ${head}${line.slice(start, start + ECHO_WIDTH)}${tail}`;
    })
    .join('');
}

/** move_lines into another document, or as a copy */
function transferLines(args: Args): string {
  const { documentId, startLine, endLine, targetLine, copy = false } = args;
  const target = args.toDocumentId ?? documentId;
  const count = tiptapClient.getLineCount(documentId);
  assertLines(startLine, endLine, count);
  const targetCount = tiptapClient.getLineCount(target);
  if (targetLine < 1 || targetLine > targetCount + 1) {
    throw new Error(`Invalid targetLine ${targetLine} (1-${targetCount + 1})`);
  }
  const source = bodyOf(documentId);
  const chunk = source.lines.slice(startLine - 1, endLine);
  if (chunk.length === 0) throw new Error('no lines to transfer');
  const before = bodyOf(target).lines;
  if (target === documentId) {
    tiptapClient.insertLines(documentId, targetLine, chunk);
  } else {
    const to = bodyOf(target);
    const index = Math.min(targetLine - 1, to.lines.length);
    save(target, [...to.lines.slice(0, index), ...chunk, ...to.lines.slice(index)], to.eol);
    const rest = [...source.lines.slice(0, startLine - 1), ...source.lines.slice(endLine)];
    if (!copy) save(documentId, rest, source.eol);
  }
  const where = target === documentId ? `line ${targetLine}` : `'${target}' line ${targetLine}`;
  const from = { before: source.lines, after: bodyOf(documentId).lines };
  const to = { before, after: bodyOf(target).lines };
  const kind = copy ? 'copy' : 'move';
  const proof = target === documentId ? receipt(kind, chunk, to) : receipt(kind, chunk, from, to);
  return `${copy ? 'Copied' : 'Moved'} lines ${startLine}-${endLine} (${chunk.length}) to ${where}${proof}`;
}

const at = (p: Position1) => `${p.line}:${p.column}`;

/** Which section a scoped match landed in, and that it was the only one there */
function scopeOf(documentId: string, line: number, { occurrence }: Args): string {
  const path = headingPath(tiptapClient.getTableOfContents(documentId), line);
  const which = occurrence === undefined ? 'the only match' : `match ${occurrence}`;
  return `, ${which} in ${path ? `[${clip(path, 80)}]` : 'the given section'}`;
}

/** get_lines text within the listing budget; over-long lines are windowed by column */
function boundedLines(lines: string[], startLine: number): string {
  const out: string[] = [];
  let used = 0;
  for (const [i, line] of lines.entries()) {
    const row = windowLine(line, startLine + i, LISTING_CHARS);
    used += row.length + 1;
    if (used > LISTING_CHARS && out.length > 0) {
      out.push(`[truncated; continue with startLine=${startLine + i}]`);
      break;
    }
    out.push(row);
  }
  return out.join('\n');
}

const PARAMS: ParamTable = {
  required: REQUIRED,
  optional: {
    move_lines: ['toDocumentId', 'copy'],
    replace_all: ['caseSensitive'],
    replace_unique: ['occurrence', 'within'],
    insert_before: ['occurrence', 'within'],
    insert_after: ['occurrence', 'within'],
    bulk: ['regex', 'caseSensitive', 'within', 'dryRun', 'maxPreview']
  }
};

const inputSchema = z.object({
  documentId: z.string(),
  operation: z.enum([
    'insert_text',
    'delete_range',
    'replace_range',
    'replace_all',
    'get_text_range',
    'get_lines',
    'insert_lines',
    'delete_lines',
    'move_lines',
    'replace_unique',
    'insert_before',
    'insert_after',
    'bulk',
    'bulk_commit'
  ]),

  // Operation-specific parameters (all optional)
  position: PositionSchema.optional(),
  range: RangeSchema.optional(),
  text: z.string().optional().describe('insert_text/before/after, replace_range'),
  searchText: z.string().optional(),
  replaceText: z.string().optional(),
  caseSensitive: z.boolean().optional().describe('default true'),
  startLine: z.number().optional(),
  endLine: z.number().optional(),
  lines: z.array(z.string()).optional(),
  line: z
    .number()
    .optional()
    .describe('insert_lines: before this line (lineCount+1 appends); adds no blank lines'),
  find: z.string().optional().describe('literal anchor text'),
  with: z.string().optional().describe('replace_unique: new text'),
  occurrence: z.number().optional().describe('1-based, if several matches'),
  within: z.string().optional().describe("replace_unique/insert_*/bulk: 'Parent > Child'"),
  targetLine: z.number().optional().describe('move_lines: before original line'),
  toDocumentId: z.string().optional(),
  copy: z.boolean().optional(),
  pattern: z.string().optional().describe('bulk: text/regex (single-line)'),
  replacement: z.string().optional().describe('bulk: new text; regex allows $1'),
  regex: z.boolean().optional(),
  dryRun: z.boolean().optional().describe('bulk: default true'),
  token: z.string().optional(),
  maxPreview: z.number().optional()
});
type Args = Required<z.infer<typeof inputSchema>>; // required params are checked by checkParams at runtime

const bulkSpec = (args: Args): BulkSpec => ({
  pattern: args.pattern,
  replacement: args.replacement,
  regex: args.regex ?? false,
  caseSensitive: args.caseSensitive ?? true,
  within: args.within
});

function confirmationFor(args: Args): Confirmation | null {
  const { operation, documentId, token } = args;
  if (operation === 'bulk_commit') return commitConfirmation(documentId, token, sectionBounds);
  if (operation !== 'bulk' || args.dryRun !== false) return null;
  const question = bulkQuestion(documentId, bulkSpec(args), sectionBounds);
  return question ? { question, onRefused: () => {} } : null;
}

const editError = (operation: string, error: unknown) =>
  new UserError(`Error in edit.${operation}: ${errorMessage(error)}`);

export const editTool = {
  name: 'edit',
  description: `Change existing text by quoted anchor or line range. Not for drafting.
Positions line:column (1-indexed, UTF-16).
replace_unique/insert_before/insert_after: literal match; 0 or several matches error with candidates unless occurrence.
bulk: find/replace, case-sensitive; dryRun (default) returns token for bulk_commit, refused if doc changed.
replace_all: searchText/replaceText.
move_lines: toDocumentId (new file ok), copy.
e.g. {operation:"replace_unique",find:"teh",with:"the",within:"Intro",expect:{rev:7}}
Edits end [rev N | lines a-b | Δlines d | hash]: pass expect {rev:N} next; don't re-read to verify.`,

  inputSchema,
  params: PARAMS,

  confirmation: (args: Args): Confirmation | null => {
    checkParams('edit', args, PARAMS);
    try {
      return confirmationFor(args);
    } catch (error) {
      throw editError(args.operation, error);
    }
  },

  handler: async (args: Args) => {
    checkParams('edit', args, PARAMS);
    try {
      const { documentId, operation } = args;

      switch (operation) {
        case 'insert_text': {
          const { position, text } = args;

          tiptapClient.insertText(documentId, position, text);

          return {
            content: [
              {
                type: 'text',
                text: `Inserted text at ${position.line}:${position.column}${echo(documentId, position, text)}`
              }
            ]
          };
        }

        case 'delete_range': {
          const { range } = args;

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

          tiptapClient.replaceRange(documentId, range, text);

          return {
            content: [
              {
                type: 'text',
                text: `Replaced range from ${at(range.from)} to ${at(range.to)}${echo(documentId, range.from, text)}`
              }
            ]
          };
        }

        case 'replace_all': {
          const { searchText, replaceText, caseSensitive = true } = args;
          if (!searchText) throw new Error('searchText is required for replace_all');

          const count = tiptapClient.replaceAll(documentId, searchText, replaceText, caseSensitive);

          const miss =
            count === 0 ? nearQuote(tiptapClient.getContent(documentId, 'text'), searchText) : '';

          return {
            content: [
              {
                type: 'text',
                text: `Replaced ${count} occurrence${count !== 1 ? 's' : ''} of "${searchText}" with "${replaceText}"${miss}`
              }
            ]
          };
        }

        case 'get_text_range': {
          const { range } = args;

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
                text: boundedLines(lines, startLine)
              }
            ]
          };
        }

        case 'insert_lines': {
          const { line, lines } = args;

          const inserted = tiptapClient.insertLines(documentId, line, lines);

          return {
            content: [
              {
                type: 'text',
                text: `Inserted ${inserted} lines at line ${line}${echo(documentId, { line, column: 1 }, lines.join('\n'))}`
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

          if (args.copy || (args.toDocumentId ?? documentId) !== documentId) {
            return { content: [{ type: 'text', text: transferLines(args) }] };
          }

          const before = bodyOf(documentId).lines;
          const block = before.slice(startLine - 1, endLine);
          const moved = tiptapClient.moveLines(documentId, startLine, endLine, targetLine);

          return {
            content: [
              {
                type: 'text',
                text: moved
                  ? `Moved lines ${startLine}-${endLine} to line ${targetLine}${receipt('move', block, { before, after: bodyOf(documentId).lines })}`
                  : `Lines ${startLine}-${endLine} are already at line ${targetLine}; unchanged`
              }
            ]
          };
        }

        case 'replace_unique': {
          const { from, to } = resolveAnchor(documentId, args);
          tiptapClient.replaceRange(documentId, { from, to }, args.with);
          const where = args.within === undefined ? '' : scopeOf(documentId, from.line, args);
          return { content: [{ type: 'text', text: `replaced at ${at(from)}${where}` }] };
        }

        case 'insert_before':
        case 'insert_after': {
          const side = operation === 'insert_before' ? 'before' : 'after';
          const insert = { side, text: args.text } as const;
          const { from, to } = resolveAnchor(documentId, { ...args, insert });
          const pos = operation === 'insert_before' ? from : to;
          tiptapClient.insertText(documentId, pos, args.text);
          const result = `inserted at ${at(pos)}${echo(documentId, pos, args.text)}`;
          return { content: [{ type: 'text', text: result }] };
        }

        case 'bulk': {
          const text = bulkPreview(documentId, bulkSpec(args), args.maxPreview ?? 3, sectionBounds);
          if (args.dryRun === false && !text.startsWith('0 matches')) {
            const applied = bulkCommit(
              documentId,
              text.slice(text.lastIndexOf('token: ') + 7),
              sectionBounds
            );
            return { content: [{ type: 'text', text: applied }] };
          }
          return { content: [{ type: 'text', text }] };
        }

        case 'bulk_commit': {
          const text = bulkCommit(documentId, args.token, sectionBounds);
          return { content: [{ type: 'text', text }] };
        }

        default:
          throw new Error(`Unknown operation: ${operation}`);
      }
    } catch (error) {
      throw editError(args.operation, error);
    }
  }
};
