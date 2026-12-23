/**
 * Edit Tool Group - Direct text manipulation at character and line level
 * Operations: insert_text, delete_range, replace_range, replace_all, get_text_range,
 *             get_lines, insert_lines, delete_lines, move_lines
 */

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

type Position1 = { line: number; column: number };
type Anchor = { find: string; occurrence?: number; within?: string };

function offsetToPosition(text: string, offset: number): Position1 {
  const before = text.slice(0, offset).split('\n');
  return { line: before.length, column: before[before.length - 1].length + 1 };
}

type Heading = { text: string; level: number; line: number; endLine: number };

const norm = (s: string) => s.trim().toLowerCase();

function hasAncestors(toc: Heading[], index: number, parents: string[]): boolean {
  let level = toc[index].level;
  for (let i = parents.length - 1, j = index - 1; i >= 0; i--) {
    while (j >= 0 && toc[j].level >= level) j--;
    if (j < 0 || norm(toc[j].text) !== parents[i]) return false;
    level = toc[j].level;
  }
  return true;
}

function matchHeadings(toc: Heading[], within: string): number[] {
  const path = within.split('>').map(norm);
  const last = path.pop();
  return toc.flatMap((h, i) => (norm(h.text) === last && hasAncestors(toc, i, path) ? [i] : []));
}

/** Body range of a section: lines after the heading up to the next heading of same or higher level. */
function sectionBounds(documentId: string, text: string, within: string): [number, number] {
  const toc = tiptapClient.getTableOfContents(documentId);
  const matches = matchHeadings(toc, within);
  if (matches.length === 0) throw new UserError(`heading not found: "${within}"`);
  if (matches.length > 1) {
    const list = matches.map((i) => `  L${toc[i].line} ${toc[i].text}`).join('\n');
    throw new UserError(
      `${matches.length} headings match "${within}"; use 'Parent > Child' to disambiguate:\n${list}`
    );
  }
  const index = matches[0];
  const next = toc.slice(index + 1).find((h) => h.level <= toc[index].level);
  const lineStarts = [0];
  for (let i = 0; i < text.length; i++) if (text[i] === '\n') lineStarts.push(i + 1);
  const start = lineStarts[toc[index].endLine] ?? text.length;
  const end = next ? lineStarts[next.line - 1] : text.length;
  return [start, end];
}

function findAll(text: string, find: string, from: number, to: number): number[] {
  const hits: number[] = [];
  let at = text.indexOf(find, from);
  while (at !== -1 && at + find.length <= to) {
    hits.push(at);
    at = text.indexOf(find, at + 1);
  }
  return hits;
}

const snippet = (s: string) => (s.length > 80 ? s.slice(0, 77) + '...' : s);

function nearestLines(text: string, find: string): string[] {
  const words = new Set(find.toLowerCase().split(/\s+/).filter(Boolean));
  return text
    .split('\n')
    .map((line) => ({
      line,
      score: line
        .toLowerCase()
        .split(/\s+/)
        .filter((w) => words.has(w)).length
    }))
    .filter((c) => c.score > 0)
    .sort((a, b) => b.score - a.score)
    .slice(0, 3)
    .map((c) => `  ${snippet(c.line.trim())}`);
}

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

/** Names the matches (1-based occurrence) that are an entire line */
function wholeLineNote(text: string, hits: number[], length: number): string {
  const whole = hits.flatMap((h, i) => {
    const starts = h === 0 || text[h - 1] === '\n';
    const ends = /^\r?(\n|$)/.test(text.slice(h + length, h + length + 2));
    return starts && ends ? [i + 1] : [];
  });
  if (whole.length === 0) return '';
  const verb = whole.length === 1 ? 'is a whole line' : 'are whole lines';
  return `\noccurrence ${whole.slice(0, 5).join(', ')} ${verb}`;
}

function describeMatches(text: string, hits: number[], length: number): string {
  return hits
    .slice(0, 5)
    .map((h) => {
      const p = offsetToPosition(text, h);
      const around = text.slice(Math.max(0, h - 30), h + length + 30).replace(/\n/g, ' ');
      return `  ${p.line}:${p.column}  ...${around}...`;
    })
    .join('\n');
}

/** Resolve a unique anchor match to its start/end line:column positions. */
function resolveAnchor(documentId: string, anchor: Anchor): { from: Position1; to: Position1 } {
  const { find, occurrence, within } = anchor;
  if (!find) throw new Error('find must not be empty');
  const text = tiptapClient.getContent(documentId, 'text');
  const [lo, hi] = within ? sectionBounds(documentId, text, within) : [0, text.length];
  const hits = findAll(text, find, lo, hi);
  if (hits.length === 0) {
    const near = nearestLines(text, find);
    const hint = near.length ? `\nNearest candidates:\n${near.join('\n')}` : '';
    throw new Error(`no match for "${snippet(find)}"${within ? ` within "${within}"` : ''}${hint}`);
  }
  if (occurrence === undefined && hits.length > 1) {
    throw new Error(
      `${hits.length} matches; pass occurrence (1-based) or add more context:\n${describeMatches(text, hits, find.length)}${wholeLineNote(text, hits, find.length)}`
    );
  }
  const n = occurrence ?? 1;
  if (n < 1 || n > hits.length) throw new Error(`occurrence ${n} out of range (1-${hits.length})`);
  const at = hits[n - 1];
  return { from: offsetToPosition(text, at), to: offsetToPosition(text, at + find.length) };
}

/** move_lines into another document, or as a copy */
function transferLines(args: Args): string {
  const { documentId, startLine, endLine, targetLine, copy = false } = args;
  const target = args.toDocumentId ?? documentId;
  const count = tiptapClient.getLineCount(documentId);
  if (startLine < 1 || endLine < startLine || endLine > count) {
    throw new Error(`Invalid line range ${startLine}-${endLine} (document has ${count} lines)`);
  }
  const targetCount = tiptapClient.getLineCount(target);
  if (targetLine < 1 || targetLine > targetCount + 1) {
    throw new Error(`Invalid targetLine ${targetLine} (1-${targetCount + 1})`);
  }
  const source = bodyOf(documentId);
  const chunk = source.lines.slice(startLine - 1, endLine);
  if (chunk.length === 0) throw new Error('no lines to transfer');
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
  return `${copy ? 'Copied' : 'Moved'} lines ${startLine}-${endLine} (${chunk.length}) to ${where}`;
}

const at = (p: Position1) => `${p.line}:${p.column}`;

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
  text: z.string().optional().describe('insert_text/replace_range/insert_before/insert_after text'),
  searchText: z.string().optional(),
  replaceText: z.string().optional(),
  caseSensitive: z.boolean().optional().describe('default true'),
  startLine: z.number().optional(),
  endLine: z.number().optional(),
  lines: z.array(z.string()).optional(),
  line: z
    .number()
    .optional()
    .describe(
      'insert_lines: insert before this line (lineCount+1 appends); no blank separators added'
    ),
  find: z.string().optional().describe('literal anchor text'),
  with: z.string().optional().describe('replace_unique: new text'),
  occurrence: z.number().optional().describe('1-based match when several'),
  within: z
    .string()
    .optional()
    .describe("replace_unique/insert_*/bulk: heading or 'Parent > Child' path to search in"),
  targetLine: z.number().optional().describe('move_lines: before this original line'),
  toDocumentId: z.string().optional(),
  copy: z.boolean().optional(),
  pattern: z.string().optional().describe('bulk: text/regex (single-line)'),
  replacement: z.string().optional().describe('bulk: replacement; regex allows $1'),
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
  description: `Change text that already exists, by quoted anchor or line range. Not for drafting.
Positions are line:column (1-indexed, UTF-16 columns).
replace_unique/insert_before/insert_after: match literal text; error with candidates on 0 or several matches unless occurrence given.
bulk: find/replace, matches case; dryRun (default) returns a token that bulk_commit applies, refused if doc changed.
Range = { "from": {line,column}, "to": {line,column} }.
Params: replace_all searchText/replaceText; replace_unique find/with; bulk pattern/replacement.
move_lines: toDocumentId (new file ok), copy.
e.g. {operation:"replace_unique",find:"teh",with:"the",within:"Intro",expect:{rev:7}}
Edits end with [rev N | lines a-b | Δlines d | hash]: pass expect {rev:N} on the next edit; don't re-read to verify.`,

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

          const moved = tiptapClient.moveLines(documentId, startLine, endLine, targetLine);

          return {
            content: [
              {
                type: 'text',
                text: moved
                  ? `Moved lines ${startLine}-${endLine} to line ${targetLine}`
                  : `Lines ${startLine}-${endLine} are already at line ${targetLine}; unchanged`
              }
            ]
          };
        }

        case 'replace_unique': {
          const { from, to } = resolveAnchor(documentId, args);
          tiptapClient.replaceRange(documentId, { from, to }, args.with);
          return { content: [{ type: 'text', text: `replaced at ${at(from)}` }] };
        }

        case 'insert_before':
        case 'insert_after': {
          const { from, to } = resolveAnchor(documentId, args);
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
