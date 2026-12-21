/**
 * Navigate Tool Group - Smart navigation through document structure
 * Operations: get_next, get_previous, get_parent, get_siblings, get_boundaries,
 *             get_block, move_block, select_paragraph, select_word, expand_selection
 */

import { createHash } from 'crypto';
import { z } from 'zod';
import { errorMessage } from '../utils/error-message.js';
import { UserError } from 'fastmcp';
import { tiptapClient, parseHeadings, createFenceTracker } from '../tiptap/client.js';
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
  get_next: ['fromLine'],
  get_previous: ['fromLine'],
  get_parent: ['fromLine'],
  get_siblings: ['fromLine'],
  get_boundaries: ['startLine'],
  get_block: ['headingText'],
  move_block: ['headingText', 'targetLine'],
  select_paragraph: ['line'],
  select_word: ['position'],
  expand_selection: ['range'],
  outline: [],
  select: ['selector']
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
  rangeLevel: z
    .enum(['word', 'sentence', 'paragraph'])
    .optional()
    .describe('Expansion level for expand_selection')
});
type Args = Required<z.infer<typeof inputSchema>>; // required params are checked by requireParams at runtime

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

function buildOutline(documentId: string, maxDepth = 6): string {
  const lines = (tiptapClient.getContent(documentId, 'text') as string).split('\n');
  const toc = tiptapClient.getTableOfContents(documentId);
  const totalWords = countWords(lines.join(' '));
  const out = [`Outline "${documentId}": ${lines.length} lines, ${totalWords} words`];
  toc.forEach((h, i) => {
    if (h.level > maxDepth) return;
    const body = lines.slice(h.line, sectionEnd(toc, i, lines.length)).join('\n');
    const hash = createHash('sha1').update(body).digest('hex').slice(0, 6);
    const indent = '  '.repeat(h.level - 1);
    out.push(
      `L${h.line} ${indent}${'#'.repeat(h.level)} ${h.text}  (words ${countWords(body)}, sec-hash ${hash})`
    );
  });
  return out.join('\n');
}

const GRAMMAR =
  "Selector: kind[k=v][k~='v']:pseudo. kinds: heading|codeblock|list|paragraph|blockquote|line; filters: level,text,lang; pseudo: :nth(N) :first :last :containing('x')";
const FENCE_LANG = /^\s*(?:`{3,}|~{3,})\s*([^\s`]*)/;
const THEMATIC_BREAK = /^\s*([-*_])(\s*\1){2,}\s*$/;
const LIST_ITEM = /^\s*([-*+]|\d+\.)\s+/;

interface Block {
  kind: string;
  start: number;
  end: number;
  tag?: string;
  text: string;
}

const opensFence = (line: string): boolean => createFenceTracker().isCode(line);
const isListItem = (line: string): boolean => LIST_ITEM.test(line) && !THEMATIC_BREAK.test(line);
const isIndented = (line: string): boolean => /^\s{2,}\S/.test(line);

function isBlockStart(line: string): boolean {
  return opensFence(line) || isListItem(line) || /^\s*>/.test(line) || /^#{1,6}\s/.test(line);
}

function takeWhile(lines: string[], from: number, keep: (l: string) => boolean): number {
  let i = from;
  while (i < lines.length && keep(lines[i])) i++;
  return i;
}

/** Index after the fenced block opening at `from` (closer line included). */
function fenceEnd(lines: string[], from: number): number {
  const tracker = createFenceTracker();
  tracker.isCode(lines[from]);
  let j = from + 1;
  while (j < lines.length && tracker.isCode('x')) tracker.isCode(lines[j++]);
  return j;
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
  const blocks: Block[] = [];
  const add = (kind: string, from: number, to: number, tag?: string): void => {
    blocks.push({ kind, start: from + 1, end: to, tag, text: lines.slice(from, to).join('\n') });
  };
  let i = 0;
  while (i < lines.length) {
    const line = lines[i];
    const heading = headings.get(i);
    let next = i + 1;
    if (opensFence(line)) {
      next = fenceEnd(lines, i);
      add('codeblock', i, next, FENCE_LANG.exec(line)?.[1] || undefined);
    } else if (heading) {
      add('heading', i, next, String(heading.level));
    } else if (isListItem(line)) {
      next = listEnd(lines, i);
      add('list', i, next);
    } else if (/^\s*>/.test(line)) {
      next = takeWhile(lines, i, (l) => /^\s*>/.test(l));
      add('blockquote', i, next);
    } else if (line.trim()) {
      next = takeWhile(lines, i, (l) => l.trim() !== '' && !isBlockStart(l));
      add('paragraph', i, Math.max(next, i + 1));
      next = Math.max(next, i + 1);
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
    const actual = key === 'text' ? b.text.replace(/^#+\s*/, '') : (b.tag ?? '');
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
  const tag = b.tag ? `[${b.tag}]` : '';
  const count = b.end - b.start + 1;
  const first = b.text.split('\n')[0].trim().slice(0, 60);
  return `${range} ${b.kind}${tag} (${count} line${count === 1 ? '' : 's'}) | ${first}`;
}

function runSelect(documentId: string, selector: string, maxResults = 10): string {
  const sel = parseSelector(selector);
  const lines = (tiptapClient.getContent(documentId, 'text') as string).split('\n');
  const matches = selectBlocks(lines, sel);
  if (matches.length === 0) return `No match for ${selector}`;
  const out = matches.slice(0, maxResults).map(formatMatch);
  if (matches.length > maxResults) out.push(`[+${matches.length - maxResults} more]`);
  return out.join('\n');
}

export const navigateTool = {
  name: 'navigate',
  description: `Structure navigation. Operations:
get_next / get_previous: Requires: fromLine. Optional: level.
get_parent / get_siblings: Requires: fromLine.
get_boundaries: block line range. Requires: startLine.
get_block: block text. Requires: headingText.
move_block: Requires: headingText, targetLine.
select_paragraph: range of paragraph. Requires: line.
select_word: Requires: position.
expand_selection: grow range to word|sentence|paragraph. Requires: range. Optional: level.
outline: heading map (line, level, words, hash; hashes show changed sections). Optional: maxDepth (1-6).
select: line ranges by selector. Requires: selector e.g. codeblock[lang=ts]:last, paragraph:containing('TODO'). Optional: maxResults.
Example: { "operation": "get_next", "fromLine": 25, "level": 2 }`,

  inputSchema,

  handler: async (args: Args) => {
    requireParams('navigate', args, REQUIRED);
    try {
      const { documentId, operation } = args;

      switch (operation) {
        case 'select':
          return {
            content: [{ type: 'text', text: runSelect(documentId, args.selector, args.maxResults) }]
          };

        case 'outline':
          return { content: [{ type: 'text', text: buildOutline(documentId, args.maxDepth) }] };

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

          const siblingList = siblings
            .map((s) => `  Line ${s.line}: ${s.text} (h${s.level})`)
            .join('\n');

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
          const { headingText, level } = args;
          if (!headingText) throw new Error('headingText is required for get_block');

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

          tiptapClient.moveBlock(documentId, headingText, targetLine, level);

          return {
            content: [
              {
                type: 'text',
                text: `Moved block "${headingText}" to line ${targetLine}`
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

          const expanded = tiptapClient.expandSelection(documentId, range);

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
