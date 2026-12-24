/**
 * Data Tool - markdown tables and lists as data operations (cell values, not rewritten blocks).
 */

import { assertLine } from '../tiptap/coords.js';
import { z } from 'zod';
import { UserError } from 'fastmcp';
import { errorMessage } from '../utils/error-message.js';
import { tiptapClient } from '../tiptap/client.js';
import {
  lineEnding,
  literalFlags,
  LIST_ITEM,
  THEMATIC_BREAK,
  isListItem
} from '../tiptap/literal.js';
import { checkParams, type ParamTable, type RequiredParams } from './validate.js';
import { resolveSection } from './section.js';
import { headingPath } from './headings.js';

const REQUIRED: RequiredParams = {
  set_cell: ['row', 'col', 'value'],
  add_row: ['values'],
  delete_row: ['row'],
  sort_by: ['col'],
  list_add_item: ['text']
};

const PARAMS: ParamTable = {
  required: REQUIRED,
  optional: {
    table_get: ['nth', 'within', 'line', 'maxRows'],
    set_cell: ['nth', 'within', 'line'],
    add_row: ['nth', 'within', 'line', 'at'],
    delete_row: ['nth', 'within', 'line'],
    sort_by: ['nth', 'within', 'line', 'desc', 'numeric'],
    list_add_item: ['nth', 'within', 'line', 'at', 'after', 'task'],
    list_toggle_task: ['nth', 'within', 'line', 'item', 'text'],
    list_sort: ['nth', 'within', 'line', 'desc']
  }
};

const inputSchema = z.object({
  documentId: z.string(),
  operation: z.enum([
    'table_get',
    'set_cell',
    'add_row',
    'delete_row',
    'sort_by',
    'list_add_item',
    'list_toggle_task',
    'list_sort'
  ]),
  nth: z.number().optional(),
  within: z.string().optional(),
  line: z.number().optional(),
  row: z.number().optional(),
  col: z.union([z.number(), z.string()]).optional(),
  value: z.string().optional(),
  values: z.union([z.array(z.string()), z.record(z.string(), z.string())]).optional(),
  at: z.number().optional(),
  after: z.string().optional(),
  desc: z.boolean().optional(),
  numeric: z.boolean().optional(),
  maxRows: z.number().optional(),
  text: z.string().optional(),
  task: z.boolean().optional(),
  item: z.number().optional()
});
type Args = z.infer<typeof inputSchema> & { documentId: string };

/** `raw` is the untouched source line; edited rows keep it as `template` for style. */
type Row = { cells: string[]; raw?: string; template?: string };
type Block = { start: number; end: number }; // 0-based inclusive line indexes
type Table = Block & { header: Row; sep: string; rows: Row[]; padded: boolean };

const SEPARATOR = /^\s*\|?\s*:?-+:?\s*(\|\s*:?-+:?\s*)*\|?\s*$/;
/** Splits what follows an item's marker into the task box and the text */
const TASK = /^(\[[ xX]\][^\S\r]+)?(.*)$/;
const BLOCK_START =
  /^\s*(?:(?:[-*+]|\d{1,9}[.)])\s|>|#{1,6}(?:\s|$)|```|~~~|<(?:!--|\/?(?:address|article|aside|blockquote|details|dialog|div|dl|figure|footer|form|h[1-6]|header|hr|main|nav|ol|p|pre|script|section|style|summary|table|ul)\b))/i;

const startsBlock = (line: string) => BLOCK_START.test(line) || THEMATIC_BREAK.test(line);
const indentOf = (line: string) => line.length - line.trimStart().length;

const reply = (text: string) => ({ content: [{ type: 'text' as const, text }] });
const rawLines = (id: string) => tiptapClient.getContent(id, 'text').split('\n');

/** Lines to edit: in a CRLF document an unterminated last line gets a '\r' too, so it can move. */
function linesOf(id: string): string[] {
  const lines = rawLines(id);
  const eol = lineEnding(lines);
  const last = lines[lines.length - 1];
  if (last && !last.endsWith(eol)) lines[lines.length - 1] = last + eol;
  return lines;
}

const eolOf = (line: string) => (line.endsWith('\r') ? '\r' : '');

function splitCells(line: string): string[] {
  const body = line
    .trim()
    .replace(/^\|/, '')
    .replace(/(?<!\\)\|$/, '');
  return body.split(/(?<!\\)\|/).map((c) => c.trim());
}

const isSeparatorOf = (line: string, header: string) =>
  line.includes('-') &&
  SEPARATOR.test(line) &&
  splitCells(line).length === splitCells(header).length;

function tableAt(lines: string[], start: number, end: number): Table {
  const rows: Row[] = [];
  const isRow = (line: string) => line.includes('|') && line.trim() && !startsBlock(line);
  for (let i = start + 2; i < lines.length && isRow(lines[i]); i++) {
    rows.push({ cells: splitCells(lines[i]), raw: lines[i] });
  }
  const last = start + 1 + rows.length;
  const header = { cells: splitCells(lines[start]), raw: lines[start] };
  const source = { header, sep: lines[start + 1], rows };
  return { start, end: Math.min(last, end), ...source, padded: isPadded(source) };
}

function findTables(lines: string[], from: number, to: number): Table[] {
  const code = literalFlags(lines);
  const tables: Table[] = [];
  for (let i = from; i < to; i++) {
    const isStart =
      !code[i] &&
      lines[i].includes('|') &&
      i + 1 < to &&
      !code[i + 1] &&
      isSeparatorOf(lines[i + 1], lines[i]);
    if (!isStart) continue;
    const table = tableAt(lines, i, to - 1);
    tables.push(table);
    i = table.end;
  }
  return tables;
}

/** Index of the line closing the fence opened at `at` (any indentation); `at` if none opens. */
function fenceEnd(lines: string[], at: number, to: number): number {
  const open = /^(`{3,}(?=[^`]*$)|~{3,})/.exec(lines[at].trimStart());
  if (!open) return at;
  const close = new RegExp(`^\\s*${open[1][0]}{${open[1].length},}\\s*$`);
  let end = at + 1;
  while (end < to - 1 && !close.test(lines[end])) end++;
  return Math.min(end, to - 1);
}

/** Bullet character or ordered delimiter: a sibling with another one starts a new list. */
const markerKind = (marker: string) => marker.slice(-1);

/** A paragraph line continuing the item text above without indentation. */
const isLazy = (line: string, previous: string) =>
  !startsBlock(line) &&
  !line.startsWith('|') &&
  (isListItem(previous) || !/^\s*(```|~~~|#|\|)/.test(previous));

/**
 * Last line of the list starting at `start`: siblings of the same marker kind, indented content
 * (also after blank lines), fences inside items and lazy paragraph lines.
 */
function listEnd(lines: string[], start: number, to: number, code: boolean[]): number {
  const [, indent, marker] = LIST_ITEM.exec(lines[start])!;
  let end = start;
  for (let i = start + 1; i < to; i++) {
    const line = lines[i];
    if (!line.trim()) continue;
    const afterBlank = i > end + 1;
    const item = !code[i] && isListItem(line) ? LIST_ITEM.exec(line) : null;
    if (item && item[1] === indent) {
      if (markerKind(item[2]) !== markerKind(marker)) break;
    } else if (indentOf(line) >= indent.length + (afterBlank ? 2 : 1)) {
      i = fenceEnd(lines, i, to);
    } else if (afterBlank || code[i]) {
      break;
    } else if (!item && !isLazy(line, lines[end])) {
      break;
    }
    end = i;
  }
  return end;
}

function findLists(lines: string[], from: number, to: number): Block[] {
  const code = literalFlags(lines);
  const lists: Block[] = [];
  for (let i = from; i < to; i++) {
    if (code[i] || !isListItem(lines[i])) continue;
    const end = listEnd(lines, i, to, code);
    lists.push({ start: i, end });
    i = end;
  }
  return lists;
}

function scope(args: Args, lines: string[]): [number, number] {
  if (!args.within) return [0, lines.length];
  const s = resolveSection(args.documentId, args.within);
  return [s.start - 1, s.end];
}

function pick<T extends Block>(
  blocks: T[],
  args: Args,
  kind: string,
  lineCount: number
): [T, number] {
  if (args.line !== undefined && args.nth !== undefined) {
    throw new UserError(`pass line or nth to pick the ${kind}, not both; nothing applied`);
  }
  if (args.line !== undefined) {
    assertLine(args.line, lineCount);
    const at = args.line - 1;
    const i = blocks.findIndex((b) => at >= b.start && at <= b.end);
    if (i < 0) throw new UserError(`no ${kind} at line ${args.line}`);
    return [blocks[i], i + 1];
  }
  const nth = args.nth ?? 1;
  if (!blocks[nth - 1]) {
    const where = args.within ? ` within '${args.within}'` : '';
    throw new UserError(`${kind} ${nth} not found (${blocks.length} ${kind}(s)${where})`);
  }
  return [blocks[nth - 1], nth];
}

const escapeCell = (v: string) => {
  if (/[\r\n]/.test(v)) throw new UserError('cell values must be a single line');
  return v.replace(/(?<!\\)\|/g, '\\|');
};

function columnIndex(table: Table, col: number | string): number {
  const names = table.header.cells;
  const index =
    typeof col === 'number'
      ? col - 1
      : names.findIndex((n) => n.toLowerCase() === col.trim().toLowerCase());
  if (index < 0 || index >= names.length) {
    throw new UserError(`column not found: ${col} (columns: ${names.join(', ')})`);
  }
  return index;
}

function rowIndex(table: Table, row: number): number {
  if (!Number.isInteger(row) || row < 1 || row > table.rows.length) {
    throw new UserError(`row ${row} not found (table has ${table.rows.length} data rows)`);
  }
  return row - 1;
}

const compactLine = (cells: string[]) => `| ${cells.join(' | ')} |`;

const leadingSpace = (line: string) => line.slice(0, indentOf(line));

/** Writes cells with the indentation, outer pipes and cell spacing of `template`. */
function styledLine(cells: string[], template: string): string {
  const body = template.trim();
  const space = / \||\| /.test(body) ? ' ' : '';
  const single = cells.length === 1;
  const lead = body.startsWith('|') || cells[0] === '';
  const trail = /(?<!\\)\|$/.test(body) || cells[cells.length - 1] === '' || (single && !lead);
  const inner = cells.join(`${space}|${space}`);
  const line = `${lead ? `|${space}` : ''}${inner}${trail ? `${space}|` : ''}`;
  return leadingSpace(template) + line + eolOf(template);
}

const pipeOffsets = (line: string) => [...line.matchAll(/(?<!\\)\|/g)].map((m) => m.index).join();

type TableSource = Pick<Table, 'header' | 'sep' | 'rows'>;

const overflows = (table: TableSource, row: Row) => row.cells.length > table.header.cells.length;

/** Padded = outer pipes aligned across all lines, with visible extra spacing or long dashes. */
function isPadded(table: TableSource): boolean {
  const rows = [table.header, ...table.rows.filter((r) => !overflows(table, r))];
  const lines = [...rows.map((r) => r.raw!), table.sep].map((l) => l.trimEnd());
  const aligned = lines.every(
    (l) =>
      l.trimStart().startsWith('|') && l.endsWith('|') && pipeOffsets(l) === pipeOffsets(lines[0])
  );
  return aligned && (lines.some((l) => /\S {2,}\||\| {2,}[^ ]/.test(l)) || /-{4}/.test(table.sep));
}

/** Rebuild the alignment row at the given widths, keeping each column's ':' markers. */
function paddedSeparator(sep: string, widths: number[]): string {
  const specs = splitCells(sep);
  const cells = widths.map((w, i) => {
    const spec = specs[i] ?? '-';
    const [left, right] = [spec.startsWith(':'), spec.endsWith(':')];
    const dashes = '-'.repeat(Math.max(1, w - Number(left) - Number(right)));
    return `${left ? ':' : ''}${dashes}${right ? ':' : ''}`;
  });
  return compactLine(cells);
}

/** Padded table: re-pad every row to the column widths (right-align columns marked '-:'). */
function renderPadded(table: Table): string[] {
  const all = [table.header, ...table.rows].filter((r) => !overflows(table, r));
  const count = table.header.cells.length;
  const widths = Array.from({ length: count }, (_, i) =>
    Math.max(3, ...all.map((r) => (r.cells[i] ?? '').length))
  );
  const specs = splitCells(table.sep);
  const pad = (r: Row) => {
    if (overflows(table, r)) return r.raw!;
    const cells = widths.map((w, i) => {
      const cell = r.cells[i] ?? '';
      const spec = specs[i] ?? '';
      const right = spec.endsWith(':') && !spec.startsWith(':');
      return right ? cell.padStart(w) : cell.padEnd(w);
    });
    const source = r.raw ?? r.template ?? table.header.raw!;
    return leadingSpace(source) + compactLine(cells) + eolOf(source);
  };
  const sep = leadingSpace(table.sep) + paddedSeparator(table.sep, widths) + eolOf(table.sep);
  return [pad(table.header), sep, ...table.rows.map(pad)];
}

/**
 * Compact tables: untouched rows and the alignment row stay verbatim, edited rows follow the
 * table's style. Padded (aligned) tables are re-padded as a whole so columns stay aligned.
 */
function renderTable(table: Table): string[] {
  if (table.padded) return renderPadded(table);
  const line = (r: Row) => r.raw ?? styledLine(r.cells, r.template ?? table.header.raw!);
  return [line(table.header), table.sep, ...table.rows.map(line)];
}

/** Replaces lines [start,end] with `text` lines in a single transaction (one undo step). */
function replaceLines(id: string, block: Block, text: string[]) {
  const end = rawLines(id)[block.end];
  const joined = text.join('\n');
  tiptapClient.replaceRanges(id, [
    {
      range: {
        from: { line: block.start + 1, column: 1 },
        to: { line: block.end + 1, column: end.length + 1 }
      },
      text: end.endsWith('\r') ? joined : joined.replace(/\r$/, '')
    }
  ]);
}

function commitTable(args: Args, table: Table, nth: number, what: string) {
  const out = renderTable(table);
  replaceLines(args.documentId, table, out);
  const end = table.start + out.length;
  return reply(`${what} (table ${nth}, L${table.start + 1}-${end})`);
}

function loadTable(args: Args) {
  const lines = linesOf(args.documentId);
  const [from, to] = scope(args, lines);
  const [table, nth] = pick(findTables(lines, from, to), args, 'table', lines.length);
  return { table, nth };
}

function tableGet(args: Args) {
  const { table, nth } = loadTable(args);
  const max = args.maxRows ?? 50;
  const shown = table.rows.slice(0, max).map((r, i) => `${i + 1}|${r.cells.join('|')}`);
  const more = table.rows.length > max ? [`... ${table.rows.length - max} more rows`] : [];
  const head = `table ${nth} L${table.start + 1}-${table.end + 1}, ${table.rows.length} rows`;
  return reply([head, `#|${table.header.cells.join('|')}`, ...shown, ...more].join('\n'));
}

function setCell(args: Args) {
  const { table, nth } = loadTable(args);
  const r = rowIndex(table, args.row!);
  const c = columnIndex(table, args.col!);
  if (overflows(table, table.rows[r])) {
    throw new UserError(`row ${args.row} has more cells than the header (unescaped '|'?)`);
  }
  const cells = [...table.rows[r].cells];
  while (cells.length < table.header.cells.length) cells.push('');
  cells[c] = escapeCell(args.value!);
  table.rows[r] = { cells, template: table.rows[r].raw };
  return commitTable(args, table, nth, `set_cell r${args.row} c${c + 1} '${args.value}'`);
}

function valuesToCells(table: Table, values: NonNullable<Args['values']>): string[] {
  const names = table.header.cells;
  if (Array.isArray(values) && values.length > names.length) {
    throw new UserError(
      `${values.length} values for ${names.length} columns (${names.join(', ')}); nothing applied`
    );
  }
  if (Array.isArray(values)) return names.map((_, i) => escapeCell(values[i] ?? ''));
  const keys = Object.keys(values);
  const unknown = keys.filter((k) => !names.some((n) => n.toLowerCase() === k.toLowerCase()));
  if (unknown.length > 0) {
    throw new UserError(`column not found: ${unknown.join(', ')} (columns: ${names.join(', ')})`);
  }
  return names.map((n) => {
    const key = keys.find((k) => k.toLowerCase() === n.toLowerCase());
    return escapeCell(key === undefined ? '' : values[key]);
  });
}

function addRow(args: Args) {
  const { table, nth } = loadTable(args);
  const row = { cells: valuesToCells(table, args.values!) };
  const at = Math.min(Math.max(args.at ?? table.rows.length + 1, 1), table.rows.length + 1);
  table.rows.splice(at - 1, 0, row);
  return commitTable(args, table, nth, `add_row r${at}`);
}

function deleteRow(args: Args) {
  const { table, nth } = loadTable(args);
  const r = rowIndex(table, args.row!);
  table.rows.splice(r, 1);
  if (table.rows.length === 0) throw new UserError('cannot delete the only data row');
  return commitTable(args, table, nth, `delete_row r${args.row}`);
}

const numberOf = (s: string) => {
  const n = parseFloat(s.replace(/[,\s$€£%]/g, ''));
  return Number.isNaN(n) ? null : n;
};

function compareCells(a: string, b: string, numeric: boolean): number {
  if (!numeric) return a.localeCompare(b, undefined, { numeric: false, sensitivity: 'base' });
  const [x, y] = [numberOf(a), numberOf(b)];
  if (x === null || y === null) return x === y ? 0 : x === null ? 1 : -1;
  return x - y;
}

function sortBy(args: Args) {
  const { table, nth } = loadTable(args);
  const c = columnIndex(table, args.col!);
  const sign = args.desc ? -1 : 1;
  table.rows.sort(
    (a, b) => sign * compareCells(a.cells[c] ?? '', b.cells[c] ?? '', !!args.numeric)
  );
  const dir = args.desc ? 'desc' : 'asc';
  return commitTable(args, table, nth, `sort_by c${c + 1} ${dir}`);
}

type Item = { lines: string[]; text: string; task: string | null };
/** `gaps[i]` are the blank lines between slot i and i+1; they stay put when items move. */
type ListItems = { items: Item[]; gaps: string[][]; indent: string };

/** Line indexes of the real item markers in a list (marker-like lines in fences excluded). */
function markerLines(lines: string[], block: Block): number[] {
  const found: number[] = [];
  for (let i = block.start; i <= block.end; i++) {
    const end = fenceEnd(lines, i, block.end + 1);
    if (end > i) i = end;
    else if (isListItem(lines[i])) found.push(i);
  }
  return found;
}

function itemOf(line: string): Item {
  const [, task, text] = TASK.exec(LIST_ITEM.exec(line)![4])!;
  return { lines: [line], text, task: task ? task.trim() : null };
}

const siblingLines = (lines: string[], block: Block): number[] =>
  markerLines(lines, block).filter(
    (i) => LIST_ITEM.exec(lines[i])![1] === LIST_ITEM.exec(lines[block.start])![1]
  );

function parseItems(lines: string[], block: Block): ListItems {
  const starts = siblingLines(lines, block);
  const gaps: string[][] = [];
  const items = starts.map((start, n) => {
    const body = lines.slice(start, starts[n + 1] ?? block.end + 1);
    let size = body.length;
    while (!body[size - 1].trim()) size--;
    if (n < starts.length - 1) gaps.push(body.slice(size));
    return { ...itemOf(body[0]), lines: body.slice(0, size) };
  });
  return { items, gaps, indent: LIST_ITEM.exec(lines[block.start])![1] };
}

const numbersOf = (items: Item[]): number[] =>
  items.map((i) => parseInt(LIST_ITEM.exec(i.lines[0])![2], 10));

/**
 * Numbers per slot after an add or sort: sequential lists stay sequential from the same start,
 * anything else (lazy '1.', gaps) keeps its numbers, a new slot following its predecessor.
 */
function slotNumbers(before: number[], added?: number): number[] {
  const [start] = before;
  const count = before.length + (added === undefined ? 0 : 1);
  if (before.every((n, i) => n === start + i)) {
    return Array.from({ length: count }, (_, i) => start + i);
  }
  if (added === undefined) return before;
  const lazy = before.every((n) => n === start);
  const fresh = lazy || added === 0 ? start : before[added - 1] + 1;
  return [...before.slice(0, added), fresh, ...before.slice(added)];
}

function renumber(items: Item[], numbers: number[]): void {
  items.forEach((item, i) => {
    if (Number.isNaN(numbers[i]) || numbersOf([item])[0] === numbers[i]) return;
    item.lines[0] = item.lines[0].replace(/^(\s*)\d+/, `$1${numbers[i]}`);
  });
}

function loadList(args: Args) {
  const lines = linesOf(args.documentId);
  const [from, to] = scope(args, lines);
  const [block, nth] = pick(findLists(lines, from, to), args, 'list', lines.length);
  return { lines, block, nth };
}

function commitList(
  args: Args,
  block: Block,
  { items, gaps }: ListItems,
  nth: number,
  what: string
) {
  const out = items.flatMap((item, i) => [...item.lines, ...(gaps[i] ?? [])]);
  replaceLines(args.documentId, block, out);
  return reply(`${what} (list ${nth}, L${block.start + 1}-${block.start + out.length})`);
}

type Hit = { at: number; list: Block; nth: number };

/** Items at any level whose text matches, in the selected list or else in every list in scope. */
function textHits(args: Args, lines: string[], text: string): Hit[] {
  const lists =
    args.line === undefined && args.nth === undefined
      ? findLists(lines, ...scope(args, lines)).map((list, i) => ({ list, nth: i + 1 }))
      : [loadList(args)].map(({ block, nth }) => ({ list: block, nth }));
  const needle = text.toLowerCase();
  return lists.flatMap(({ list, nth }) =>
    markerLines(lines, list)
      .filter((at) => itemOf(lines[at]).text.toLowerCase().includes(needle))
      .map((at) => ({ at, list, nth }))
  );
}

const CANDIDATES = 10;

/** One line per matching item: line number, heading path and the item as written. */
function candidates(args: Args, lines: string[], hits: Hit[]): string {
  const toc = tiptapClient.getTableOfContents(args.documentId);
  const shown = hits.slice(0, CANDIDATES).map(({ at }) => {
    const path = headingPath(toc, at + 1);
    return `  L${at + 1}${path ? ` [${path}]` : ''} ${lines[at].trim().slice(0, 80)}`;
  });
  if (hits.length > CANDIDATES) shown.push(`  (${hits.length - CANDIDATES} more)`);
  return shown.join('\n');
}

/** The one item matching `text`; `hint` says how to tell several apart */
function onlyHit(args: Args, lines: string[], hits: Hit[], text: string, hint: string): Hit {
  if (hits.length === 0) throw new UserError(`no item matching '${text}'`);
  if (hits.length > 1) {
    const where = hits.map((h) => h.at + 1).join(', ');
    throw new UserError(
      `${hits.length} items match '${text}' (lines ${where}); ${hint}:\n${candidates(args, lines, hits)}`
    );
  }
  return hits[0];
}

/** A line that holds a list item names it without its text */
function findByLine(args: Args, lines: string[]): Hit {
  if (args.line !== undefined) {
    const { block, nth } = loadList(args);
    const at = args.line - 1;
    if (markerLines(lines, block).includes(at)) return { at, list: block, nth };
  }
  throw new UserError('list_toggle_task requires item or text, or the line of the item');
}

function findByText(args: Args, lines: string[]): Hit {
  if (!args.text) return findByLine(args, lines);
  return onlyHit(args, lines, textHits(args, lines, args.text), args.text, 'use line + item');
}

/** The list to add to and the 1-based position of the new item in it (undefined: at the end) */
function addTarget(args: Args) {
  const { after } = args;
  if (after === undefined) return { ...loadList(args), position: args.at };
  if (args.at !== undefined) throw new UserError('pass after or at, not both; nothing applied');
  // as in the file ('- [ ] text') or only the text
  const wanted = (LIST_ITEM.test(after) ? itemOf(after).text : after).trim();
  if (!wanted) throw new UserError('after must name an item; nothing applied');
  const lines = linesOf(args.documentId);
  const all = textHits(args, lines, wanted);
  const same = all.filter((h) => itemOf(lines[h.at]).text.trim() === wanted);
  const named = same.length > 0 ? same : all;
  const onLine = named.filter((h) => h.at + 1 === args.line);
  const hits = onLine.length > 0 ? onLine : named;
  const { at, list, nth } = onlyHit(args, lines, hits, wanted, 'add within or line');
  const index = siblingLines(lines, list).indexOf(at);
  if (index < 0) {
    throw new UserError(`'${after}' is a nested item (line ${at + 1}); use edit insert_lines`);
  }
  return { lines, block: list, nth, position: index + 2 };
}

function listAddItem(args: Args) {
  const { lines, block, nth, position } = addTarget(args);
  const list = parseItems(lines, block);
  const { items, gaps, indent } = list;
  if (/[\r\n]/.test(args.text!)) throw new UserError('text must be a single line');
  const marker = LIST_ITEM.exec(items[0].lines[0])![2];
  const task = args.task ? '[ ] ' : '';
  const line = `${indent}${marker} ${task}${args.text}${lineEnding(lines)}`;
  const at = Math.min(Math.max(position ?? items.length + 1, 1), items.length + 1);
  const numbers = slotNumbers(numbersOf(items), at - 1);
  const gap = gaps[Math.min(at - 1, gaps.length - 1)] ?? [];
  gaps.splice(at - 1, 0, gap);
  items.splice(at - 1, 0, itemOf(line));
  renumber(items, numbers);
  return commitList(args, block, list, nth, `list_add_item #${at} '${args.text}'`);
}

function findByIndex(args: Args, lines: string[]): Hit {
  const { block, nth } = loadList(args);
  const siblings = siblingLines(lines, block);
  const at = siblings[args.item! - 1];
  if (at === undefined) {
    throw new UserError(`item ${args.item} not found (${siblings.length} items)`);
  }
  return { at, list: block, nth };
}

/** Flips one checkbox; only that line is rewritten. */
function listToggleTask(args: Args) {
  const lines = linesOf(args.documentId);
  const byIndex = args.item !== undefined;
  if (byIndex && args.text !== undefined) {
    throw new UserError('pass item or text, not both; nothing applied');
  }
  const { at, list, nth } = byIndex ? findByIndex(args, lines) : findByText(args, lines);
  const item = itemOf(lines[at]);
  const name = byIndex ? `item ${args.item}` : 'item';
  if (!item.task) throw new UserError(`${name} is not a task ('${item.text}')`);
  const box = item.task.toLowerCase() === '[x]' ? '[ ]' : '[x]';
  replaceLines(args.documentId, { start: at, end: at }, [lines[at].replace(/\[[ xX]\]/, box)]);
  const target = byIndex ? `#${args.item}` : `'${item.text}'`;
  return reply(
    `list_toggle_task ${target} -> ${box} (list ${nth}, L${list.start + 1}-${list.end + 1})`
  );
}

function listSort(args: Args) {
  const { lines, block, nth } = loadList(args);
  const list = parseItems(lines, block);
  const numbers = slotNumbers(numbersOf(list.items));
  const sign = args.desc ? -1 : 1;
  list.items.sort(
    (a, b) => sign * a.text.localeCompare(b.text, undefined, { sensitivity: 'base' })
  );
  renumber(list.items, numbers);
  return commitList(args, block, list, nth, `list_sort ${args.desc ? 'desc' : 'asc'}`);
}

const OPERATIONS: Record<string, (args: Args) => ReturnType<typeof reply>> = {
  table_get: tableGet,
  set_cell: setCell,
  add_row: addRow,
  delete_row: deleteRow,
  sort_by: sortBy,
  list_add_item: listAddItem,
  list_toggle_task: listToggleTask,
  list_sort: listSort
};

export const dataTool = {
  name: 'data',
  description: `Edit existing markdown tables and task lists by row, column or item text.
Target: nth (default 1) [within heading path] or line.
table_get{maxRows}; set_cell{row,col,value}; add_row{values:[..]|{col:v},at}; delete_row{row}; sort_by{col,desc,numeric}. col=index|header.
list_add_item{text,after:item text|at,task}; list_toggle_task{item|text}; list_sort{desc}.`,

  inputSchema,
  params: PARAMS,

  handler: async (args: Args) => {
    checkParams('data', args, PARAMS);
    try {
      return OPERATIONS[args.operation](args);
    } catch (error) {
      if (error instanceof UserError) throw error;
      throw new UserError(`Error in data.${args.operation}: ${errorMessage(error)}`);
    }
  }
};
