/**
 * Navigate Tool Group - Smart navigation through document structure
 * Operations: get_next, get_previous, get_parent, get_siblings, get_boundaries,
 *             get_block, move_block, select_paragraph, select_word, expand_selection
 */

import { createHash } from 'crypto';
import { z } from 'zod';
import { errorMessage } from '../utils/error-message.js';
import { UserError } from 'fastmcp';
import { tiptapClient, parseHeadings } from '../tiptap/client.js';
import { scanLiteral, isListItem } from '../tiptap/literal.js';
import { boundedRows, clip } from './listing.js';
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
  get_next: ['fromLine'],
  get_previous: ['fromLine'],
  get_parent: ['fromLine'],
  get_siblings: ['fromLine'],
  get_boundaries: ['startLine'],
  move_block: ['headingText', 'targetLine'],
  select_paragraph: ['line'],
  select_word: ['position'],
  expand_selection: ['range'],
  outline: [],
  select: ['selector']
};

const PARAMS: ParamTable = {
  required: REQUIRED,
  optional: {
    get_next: ['level'],
    get_previous: ['level'],
    get_block: ['headingText', 'line', 'level'],
    move_block: ['level'],
    expand_selection: ['rangeLevel'],
    // maxResults: sent by analogy with select; the outline is bounded by size only
    outline: ['maxDepth', 'maxResults', 'hashes'],
    select: ['maxResults']
  }
};

const inputSchema = z.object({
  documentId: z.string(),
  operation: z.enum([
    'get_next',
    'get_previous',
    'get_parent',
    'get_siblings',
    'get_boundaries',
    'get_block',
    'move_block',
    'select_paragraph',
    'select_word',
    'expand_selection',
    'outline',
    'select'
  ]),

  // Operation-specific parameters (all optional)
  fromLine: z.number().optional(),
  level: z.number().min(1).max(6).optional(),
  startLine: z.number().optional(),
  headingText: z.string().optional(),
  targetLine: z.number().optional(),
  line: z.number().optional(),
  position: PositionSchema.optional(),
  range: RangeSchema.optional(),
  selector: z.string().optional().describe('select: kind[filters]:pseudo'),
  maxResults: z.number().int().positive().optional(),
  maxDepth: z.number().min(1).max(6).optional().describe('Deepest heading level for outline'),
  rangeLevel: z.enum(['word', 'sentence', 'paragraph']).optional(),
  hashes: z.boolean().optional()
});
type Args = Required<z.infer<typeof inputSchema>>; // required params are checked by checkParams at runtime

function sectionEnd(
  toc: Array<{ line: number; level: number }>,
  index: number,
  totalLines: number
): number {
  const next = toc.slice(index + 1).find((h) => h.level <= toc[index].level);
  return next ? next.line - 1 : totalLines;
}

function countWords(text: string): number {
  return text.split(/\s+/).filter(Boolean).length;
}

export function buildOutline(
  documentId: string,
  maxDepth = 6,
  hashes = false,
  bounded = true
): string {
  const lines = (tiptapClient.getContent(documentId, 'text') as string).split('\n');
  const toc = tiptapClient.getTableOfContents(documentId);
  const totalWords = countWords(lines.join(' '));
  const header = `Outline "${documentId}": ${lines.length} lines, ${totalWords} words, rev ${tiptapClient.getRevision(documentId)}`;
  const rows = toc
    .map((h, i) => ({ h, i }))
    .filter(({ h }) => h.level <= maxDepth)
    .map(({ h, i }) => {
      const body = lines.slice(h.endLine, sectionEnd(toc, i, lines.length)).join('\n');
      const hash = hashes
        ? `, sec-hash ${createHash('sha1').update(body).digest('hex').slice(0, 6)}`
        : '';
      return `L${h.line} ${'#'.repeat(h.level)} ${clip(h.text)} (${countWords(body)}w${hash})`;
    });
  const shown = bounded ? boundedRows(rows, 'narrow with maxDepth or search find_heading') : rows;
  return [header, ...shown].join('\n');
}

const GRAMMAR =
  "Selector: kind[k=v][k~='v']:pseudo. kinds: heading|codeblock|list|paragraph|blockquote|line; filters: level,text,lang; pseudo: :nth(N) :first :last :containing('x')";
const FENCE_LANG = /^\s*(?:`{3,}|~{3,})\s*([^\s`]*)/;

interface Block {
  kind: string;
  start: number;
  end: number;
  tag?: string;
  text: string;
  /** Headings only: the text without markers or underline */
  title?: string;
}

// A fence on a list marker line belongs to the list block
const opensFence = (line: string): boolean =>
  !isListItem(line) && scanLiteral([line]).fences.length > 0;
const isIndented = (line: string): boolean => /^\s{2,}\S/.test(line);

function isBlockStart(line: string): boolean {
  return opensFence(line) || isListItem(line) || /^\s*>/.test(line) || /^#{1,6}\s/.test(line);
}

function takeWhile(lines: string[], from: number, keep: (l: string) => boolean): number {
  let i = from;
  while (i < lines.length && keep(lines[i])) i++;
  return i;
}

/** List block end: blank lines are skipped when another item or indented line follows. */
function listEnd(lines: string[], from: number): number {
  let i = from;
  while (i < lines.length) {
    if (isListItem(lines[i]) || isIndented(lines[i])) i++;
    else if (lines[i].trim() === '') {
      const nextLine = lines.slice(i).find((l) => l.trim() !== '');
      if (nextLine !== undefined && (isListItem(nextLine) || isIndented(nextLine))) i++;
      else break;
    } else break;
  }
  return i;
}

function scanBlocks(lines: string[]): Block[] {
  const headings = new Map(parseHeadings(lines).map((h) => [h.index, h]));
  const fences = new Map(scanLiteral(lines).fences.map((f) => [f.open, f]));
  const blocks: Block[] = [];
  const add = (kind: string, from: number, to: number, tag?: string, title?: string): void => {
    const text = lines.slice(from, to).join('\n');
    blocks.push({ kind, start: from + 1, end: to, tag, text, title });
  };
  let i = 0;
  while (i < lines.length) {
    const line = lines[i];
    const heading = headings.get(i);
    let next = i + 1;
    const fence = isListItem(line) ? undefined : fences.get(i);
    if (fence) {
      next = fence.closed ? fence.contentEnd + 1 : fence.contentEnd;
      add('codeblock', i, next, FENCE_LANG.exec(line)?.[1] || undefined);
    } else if (heading) {
      next = heading.endIndex + 1;
      add('heading', i, next, String(heading.level), heading.text);
    } else if (isListItem(line)) {
      next = listEnd(lines, i);
      add('list', i, next);
    } else if (/^\s*>/.test(line)) {
      next = takeWhile(lines, i, (l) => /^\s*>/.test(l));
      add('blockquote', i, next);
    } else if (line.trim()) {
      while (next < lines.length && lines[next].trim() !== '' && !headings.has(next)) {
        if (isBlockStart(lines[next])) break;
        next++;
      }
      add('paragraph', i, next);
    }
    i = next;
  }
  return blocks;
}

interface Selector {
  kind: string;
  filters: Array<{ key: string; op: string; value: string }>;
  nth?: number | 'last';
  containing?: string;
}

function parseSelector(input: string): Selector {
  const fail = (): never => {
    throw new Error(`Bad selector "${input}". ${GRAMMAR}`);
  };
  const head = /^(heading|codeblock|list|paragraph|blockquote|line)/.exec(input.trim());
  if (!head) return fail();
  const sel: Selector = { kind: head[1], filters: [] };
  let rest = input.trim().slice(head[1].length);
  const filter = /^\[(level|text|lang)(=|~=)(?:'((?:[^'\\]|\\.)*)'|([^'\]]*))\]/;
  while (rest) {
    const f = filter.exec(rest);
    const p = /^:(?:nth\((\d+)\)|(first|last)|containing\(\s*'([^']*)'\s*\))/.exec(rest);
    if (f) {
      sel.filters.push({ key: f[1], op: f[2], value: (f[3] ?? f[4]).replace(/\\(.)/g, '$1') });
      rest = rest.slice(f[0].length);
    } else if (p) {
      if (p[3] !== undefined) sel.containing = p[3];
      else sel.nth = p[1] ? Number(p[1]) : p[2] === 'first' ? 1 : 'last';
      rest = rest.slice(p[0].length);
    } else return fail();
  }
  if (sel.nth === 0) fail();
  return sel;
}

function matchesFilters(b: Block, sel: Selector): boolean {
  return sel.filters.every(({ key, op, value }) => {
    const actual = key === 'text' ? (b.title ?? b.text.replace(/^#+\s*/, '')) : (b.tag ?? '');
    return op === '=' ? actual === value : actual.toLowerCase().includes(value.toLowerCase());
  });
}

function selectBlocks(lines: string[], sel: Selector): Block[] {
  const pool: Block[] =
    sel.kind === 'line'
      ? lines.map((text, i) => ({ kind: 'line', start: i + 1, end: i + 1, text }))
      : scanBlocks(lines).filter((b) => b.kind === sel.kind);
  const found = pool
    .filter((b) => matchesFilters(b, sel))
    .filter((b) => sel.containing === undefined || b.text.includes(sel.containing));
  if (sel.nth === undefined) return found;
  const pick = sel.nth === 'last' ? found[found.length - 1] : found[sel.nth - 1];
  return pick ? [pick] : [];
}

function formatMatch(b: Block): string {
  const range = b.start === b.end ? `L${b.start}` : `L${b.start}-${b.end}`;
  const tag = b.tag ? `[${clip(b.tag, 40)}]` : '';
  const count = b.end - b.start + 1;
  const first = b.text.split('\n')[0].trim().slice(0, 60);
  return `${range} ${b.kind}${tag} (${count} line${count === 1 ? '' : 's'}) | ${first}`;
}

function runSelect(documentId: string, selector: string, maxResults = 10): string {
  const sel = parseSelector(selector);
  const lines = (tiptapClient.getContent(documentId, 'text') as string).split('\n');
  const matches = selectBlocks(lines, sel);
  if (matches.length === 0) return `No match for ${clip(selector)}`;
  const out = matches.slice(0, maxResults).map(formatMatch);
  return boundedRows(
    out,
    'add filters to the selector',
    matches.length - out.length,
    'raise maxResults or add filters'
  ).join('\n');
}

/** The innermost heading section (of `level`, if given) that contains `line` */
function blockAt(documentId: string, line: number, level?: number): string {
  tiptapClient.getLines(documentId, line, line); // rejects a line outside the document
  const lines = tiptapClient.getContent(documentId, 'text').split('\n');
  const headings = parseHeadings(lines).filter((h) => level == null || h.level === level);
  const heading = headings.filter((h) => h.index < line).pop();
  if (heading) {
    const { start, end } = tiptapClient.getBlockBoundaries(documentId, heading.index + 1);
    if (line <= end) return tiptapClient.getLines(documentId, start, end).join('\n');
  }
  throw new Error(`no heading section${level ? ` of level ${level}` : ''} contains line ${line}`);
}

export const navigateTool = {
  name: 'navigate',
  description: `Map an existing document: outline, blocks, neighbours; move a block.
Read-only except move_block.
expand_selection: grow range to word|sentence|paragraph (rangeLevel).
outline: heading map (line, level, words); hashes:true shows changed sections.
select: selector e.g. codeblock[lang=ts]:last, paragraph:containing('TODO').`,

  inputSchema,
  params: PARAMS,
  // its one mutating operation, move_block, only reorders
  annotations: { destructiveHint: false },

  handler: async (args: Args) => {
    checkParams('navigate', args, PARAMS);
    try {
      const { documentId, operation } = args;

      switch (operation) {
        case 'select':
          return {
            content: [{ type: 'text', text: runSelect(documentId, args.selector, args.maxResults) }]
          };

        case 'outline':
          return {
            content: [{ type: 'text', text: buildOutline(documentId, args.maxDepth, args.hashes) }]
          };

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

          const siblingList = boundedRows(
            siblings.map((s) => `  Line ${s.line}: ${clip(s.text)} (h${s.level})`),
            'use outline with maxDepth'
          ).join('\n');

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
          if (startLine === undefined) throw new Error('startLine is required for get_boundaries');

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
          const { headingText, line, level } = args;
          if (line != null && headingText == null) {
            return { content: [{ type: 'text', text: blockAt(documentId, line, level) }] };
          }
          if (!headingText) throw new Error('navigate.get_block requires: headingText or line');
          if (line != null) throw new Error('give headingText or line, not both');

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

          const moved = tiptapClient.moveBlock(documentId, headingText, targetLine, level);

          return {
            content: [
              {
                type: 'text',
                text: `Moved block "${moved}" to line ${targetLine}`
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

          const expanded = tiptapClient.expandSelection(documentId, range, args.rangeLevel);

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
    } catch (error) {
      throw new UserError(`Error in navigate.${args.operation}: ${errorMessage(error)}`);
    }
  }
};
