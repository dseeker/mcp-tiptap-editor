/**
 * Search Tool Group - Finding text and patterns
 * Operations: find_text, find_heading, format_matches, delete_matches, get_changes
 */

import vm from 'node:vm';
import { z } from 'zod';
import { errorMessage } from '../utils/error-message.js';
import { UserError } from 'fastmcp';
import { tiptapClient } from '../tiptap/client.js';
import { checkParams, type ParamTable, type RequiredParams } from './validate.js';
import { boundedRows, clip } from './listing.js';
import { headingPath } from './headings.js';

const MAX_PATTERN_LENGTH = 200;
const MAX_MATCHES_SCANNED = 1000;
const MAX_CHARS_SCANNED = 2_000_000;
const DEFAULT_MAX_RESULTS = 20;
const SNIPPET_RADIUS = 40;

const REQUIRED: RequiredParams = {
  find_text: ['searchText'],
  find_heading: ['text'],
  format_matches: ['searchText', 'format'],
  delete_matches: ['searchText']
};

const PARAMS: ParamTable = {
  required: REQUIRED,
  optional: {
    find_text: ['caseSensitive', 'regex', 'allDocuments', 'maxResults'],
    find_heading: ['level', 'searchText'], // alias of text, by analogy with find_text
    format_matches: ['caseSensitive'],
    delete_matches: ['caseSensitive']
  }
};

const inputSchema = z.object({
  documentId: z
    .string()
    .optional()
    .describe('Document identifier (optional only for find_text with allDocuments: true)'),
  operation: z.enum([
    'find_text',
    'find_heading',
    'format_matches',
    'delete_matches',
    'get_changes'
  ]),

  // Operation-specific parameters (all optional)
  searchText: z
    .string()
    .optional()
    .describe('Text to search for (find_text/format_matches/delete_matches)'),
  caseSensitive: z.boolean().optional().describe('default false'),
  regex: z
    .boolean()
    .optional()
    .describe(`find_text: treat searchText as a regex (max ${MAX_PATTERN_LENGTH} chars)`),
  allDocuments: z.boolean().optional().describe('find_text: search every open document'),
  maxResults: z
    .number()
    .int()
    .min(1)
    .optional()
    .describe(`find_text: max matches listed (default ${DEFAULT_MAX_RESULTS})`),
  text: z.string().optional(),
  level: z.number().min(1).max(6).optional(),
  format: z
    .enum(['bold', 'italic', 'strike', 'code', 'h1', 'h2', 'h3', 'h4', 'h5', 'h6'])
    .optional()
    .describe('Format to apply for format_matches')
});
type Args = Required<z.infer<typeof inputSchema>>;

interface Match {
  documentId: string;
  line: number;
  column: number;
  length: number;
  lineText: string;
}

/** Heuristic: a quantified group that itself contains a quantifier, e.g. (a+)+ or (a*)*. */
const NESTED_QUANTIFIER = /\([^)]*[+*][^)]*\)\s*[+*{]/;

export function buildRegex(pattern: string, caseSensitive: boolean): RegExp {
  if (pattern.length > MAX_PATTERN_LENGTH) {
    throw new UserError(`regex pattern too long (max ${MAX_PATTERN_LENGTH} chars)`);
  }
  if (NESTED_QUANTIFIER.test(pattern)) {
    throw new UserError(
      'regex rejected: nested quantifiers like (a+)+ risk catastrophic backtracking'
    );
  }
  try {
    return new RegExp(pattern, caseSensitive ? 'g' : 'gi');
  } catch (error) {
    throw new UserError(`invalid regex: ${errorMessage(error)}`);
  }
}

export function escapeRegex(text: string): string {
  return text.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

const REGEX_TIMEOUT_MS = 300;
const SCAN_SCRIPT = `(function(){
  var re = new RegExp(pattern, flags), out = [];
  for (var i = 0; i < lines.length; i++) {
    re.lastIndex = 0;
    var m;
    while ((m = re.exec(lines[i])) !== null) {
      if (m[0].length === 0) { re.lastIndex++; continue; }
      out.push(i, m.index, m[0].length);
      if (out.length >= limit * 3) return out;
    }
  }
  return out;
})()`;

/** Runs the regex scan in a vm context with a wall-clock timeout (ReDoS safety net). */
export function runScan(lines: string[], matcher: RegExp, limit: number): number[] {
  const sandbox = { lines, pattern: matcher.source, flags: matcher.flags, limit };
  try {
    return Array.from(
      vm.runInNewContext(SCAN_SCRIPT, sandbox, { timeout: REGEX_TIMEOUT_MS }) as number[]
    );
  } catch (error) {
    if ((error as { code?: string }).code === 'ERR_SCRIPT_EXECUTION_TIMEOUT') {
      throw new UserError('regex timed out; simplify the pattern');
    }
    throw error;
  }
}

function withinBudget(lines: string[], budget: { chars: number }): string[] {
  const kept: string[] = [];
  for (const line of lines) {
    if (line.length > budget.chars) {
      budget.chars = -1;
      break;
    }
    budget.chars -= line.length;
    kept.push(line);
  }
  return kept;
}

function scanDocument(documentId: string, matcher: RegExp, budget: { chars: number }): Match[] {
  const all = (tiptapClient.getContent(documentId, 'text') as string).split('\n');
  const lines = withinBudget(all, budget);
  const raw = runScan(lines, matcher, MAX_MATCHES_SCANNED);
  const matches: Match[] = [];
  for (let k = 0; k < raw.length; k += 3) {
    const i = raw[k];
    matches.push({
      documentId,
      line: i + 1,
      column: raw[k + 1] + 1,
      length: raw[k + 2],
      lineText: lines[i]
    });
  }
  return matches;
}

/** Literal search spanning lines, matched like delete_matches; newlines show as \n */
function scanMultiline(documentId: string, searchText: string, caseSensitive: boolean): Match[] {
  const lines = (tiptapClient.getContent(documentId, 'text') as string).split('\n');
  const newlines = searchText.split('\n').length - 1;
  return tiptapClient
    .findMatchRanges(documentId, searchText, caseSensitive)
    .map(({ from, to }) => ({
      documentId,
      line: from.line,
      column: from.column,
      length: searchText.length + newlines,
      lineText: lines.slice(from.line - 1, to.line).join('\\n')
    }));
}

function sectionResolver(documentId: string): (line: number) => string {
  const toc = tiptapClient.getTableOfContents(documentId);
  return (line) => headingPath(toc, line);
}

function snippetOf(match: Match): string {
  const start = Math.max(0, match.column - 1 - SNIPPET_RADIUS);
  const matchEnd = match.column - 1 + match.length;
  const end = Math.min(match.lineText.length, matchEnd + SNIPPET_RADIUS);
  const before = match.lineText.slice(start, match.column - 1);
  const hit = clip(match.lineText.slice(match.column - 1, matchEnd));
  const after = match.lineText.slice(matchEnd, end);
  return `…${before}«${hit}»${after}…`;
}

function formatMatch(
  match: Match,
  showDocument: boolean,
  sections: Map<string, (line: number) => string>
): string {
  let resolve = sections.get(match.documentId);
  if (!resolve) {
    resolve = sectionResolver(match.documentId);
    sections.set(match.documentId, resolve);
  }
  const section = resolve(match.line);
  const parts = [
    showDocument ? match.documentId : '',
    `L${match.line}:C${match.column}`,
    section ? `[${clip(section)}]` : '',
    snippetOf(match)
  ];
  return parts.filter(Boolean).join(' ');
}

function runFindText(args: Args): string {
  const { documentId, searchText, caseSensitive = false, regex = false, allDocuments } = args;
  const maxResults = args.maxResults ?? DEFAULT_MAX_RESULTS;
  const matcher = regex
    ? buildRegex(searchText, caseSensitive)
    : new RegExp(escapeRegex(searchText), caseSensitive ? 'g' : 'gi');
  const documentIds = allDocuments ? tiptapClient.listDocuments() : [documentId];
  const budget = { chars: MAX_CHARS_SCANNED };
  const matches: Match[] = [];
  for (const id of documentIds) {
    const found =
      !regex && searchText.includes('\n')
        ? scanMultiline(id, searchText, caseSensitive)
        : scanDocument(id, matcher, budget);
    matches.push(...found.slice(0, MAX_MATCHES_SCANNED - matches.length));
    if (matches.length >= MAX_MATCHES_SCANNED || budget.chars < 0) break;
  }
  const limited = matches.length >= MAX_MATCHES_SCANNED || budget.chars < 0;
  const flag = limited ? ' [scan limit reached]' : '';
  if (matches.length === 0) return `No occurrences of "${clip(searchText)}" found${flag}`;

  const sections = new Map<string, (line: number) => string>();
  const lines = matches
    .slice(0, maxResults)
    .map((m) => formatMatch(m, Boolean(allDocuments), sections));
  const total = matches.length;
  const header = `${total} match${total !== 1 ? 'es' : ''}${limited ? ' (scan limit reached)' : ''}`;
  const rows = boundedRows(
    lines,
    'narrow searchText or lower maxResults',
    total - lines.length,
    'narrow searchText or raise maxResults'
  );
  return [header, ...rows].join('\n');
}

/** Whole numbers only: a cut one would read as another line */
function listNumbers(numbers: number[]): string {
  const all = numbers.join(', ');
  if (all.length <= CHANGED_CHARS) return all;
  const kept = all.slice(0, all.lastIndexOf(',', CHANGED_CHARS));
  const more = numbers.length - kept.split(',').length;
  return `${kept} [truncated; +${more} more lines; use document changes]`;
}

const CHANGED_CHARS = 4000;

function requireDocumentId(args: Args): string {
  if (!args.documentId) throw new UserError(`search.${args.operation} requires: documentId`);
  return args.documentId;
}
// required params are checked by checkParams at runtime

export const searchTool = {
  name: 'search',
  description: `Locate text or headings to edit, and format or delete the matches.
find_text: output "<docId> L<line>:C<col> [Section] ctx «match» ctx"; documentId optional with allDocuments:true; regex max 200 chars, 300ms; maxResults default 20, scan capped at 1000.
get_changes: line numbers modified since create/load (prefer document.changes with sinceRev).`,

  inputSchema,
  params: PARAMS,

  handler: async (args: Args) => {
    if (args.operation === 'find_heading') {
      if (args.text && args.searchText && args.text !== args.searchText) {
        throw new UserError(
          'search.find_heading: pass text or searchText, not both; nothing applied'
        );
      }
      args.text ??= args.searchText;
    }
    checkParams('search', args, PARAMS);
    try {
      const { operation } = args;
      const documentId = operation === 'find_text' ? '' : requireDocumentId(args);

      switch (operation) {
        case 'find_text': {
          if (!args.allDocuments) requireDocumentId(args);
          return { content: [{ type: 'text', text: runFindText(args) }] };
        }

        case 'find_heading': {
          const { text, level } = args;
          if (!text) throw new Error('text is required for find_heading');

          const heading = tiptapClient.findHeading(documentId, text, level);

          if (!heading) {
            return {
              content: [
                {
                  type: 'text',
                  text: `Heading "${clip(text)}"${level ? ` (level ${level})` : ''} not found`
                }
              ]
            };
          }

          return {
            content: [
              {
                type: 'text',
                text: `Found heading "${clip(heading.text)}" at line ${heading.line} (level ${heading.level})`
              }
            ]
          };
        }

        case 'format_matches': {
          const { searchText, format, caseSensitive = false } = args;
          if (!searchText) throw new Error('searchText is required for format_matches');
          if (!format) throw new Error('format is required for format_matches');

          const { changed, inCode, alreadyStyled } = tiptapClient.applyFormattingToMatches(
            documentId,
            searchText,
            format,
            caseSensitive
          );

          const skipped = [
            alreadyStyled && `${alreadyStyled} already styled`,
            inCode && `${inCode} in code`
          ].filter(Boolean);
          const note = skipped.length ? ` (skipped ${skipped.join(', ')})` : '';

          return {
            content: [
              {
                type: 'text',
                text: `Applied ${format} formatting to ${changed} occurrence${changed !== 1 ? 's' : ''} of "${searchText}"${note}`
              }
            ]
          };
        }

        case 'delete_matches': {
          const { searchText, caseSensitive = false } = args;
          if (!searchText) throw new Error('searchText is required for delete_matches');

          const count = tiptapClient.deleteAllMatches(documentId, searchText, caseSensitive);

          return {
            content: [
              {
                type: 'text',
                text: `Deleted ${count} occurrence${count !== 1 ? 's' : ''} of "${searchText}"`
              }
            ]
          };
        }

        case 'get_changes': {
          const changedLines = tiptapClient.getChangedLines(documentId);

          if (changedLines.length === 0) {
            return {
              content: [
                {
                  type: 'text',
                  text: 'No changes detected'
                }
              ]
            };
          }

          return {
            content: [
              {
                type: 'text',
                text: `Changed lines: ${listNumbers(changedLines)}`
              }
            ]
          };
        }

        default:
          throw new Error(`Unknown operation: ${operation}`);
      }
    } catch (error) {
      throw new UserError(`Error in search.${args.operation}: ${errorMessage(error)}`);
    }
  }
};
