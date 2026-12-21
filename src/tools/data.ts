/**
 * Data Tool - markdown tables and lists as data operations (cell values, not rewritten blocks).
 */

import { z } from 'zod';
import { UserError } from 'fastmcp';
import { errorMessage } from '../utils/error-message.js';
import { tiptapClient, createFenceTracker } from '../tiptap/client.js';
import { requireParams, type RequiredParams } from './validate.js';
import { resolveSection } from './section.js';

const REQUIRED: RequiredParams = {
  set_cell: ['row', 'col', 'value'],
  add_row: ['values'],
  delete_row: ['row'],
  sort_by: ['col'],
  list_add_item: ['text']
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
  desc: z.boolean().optional(),
  numeric: z.boolean().optional(),
  maxRows: z.number().optional(),
  text: z.string().optional(),
  task: z.boolean().optional(),
  item: z.number().optional()
});
type Args = z.infer<typeof inputSchema> & { documentId: string };

type Row = { cells: string[]; raw?: string };
type Block = { start: number; end: number }; // 0-based inclusive line indexes
type Table = Block & { header: Row; sep: string; rows: Row[] };

const SEPARATOR = /^\s*\|?\s*:?-+:?\s*(\|\s*:?-+:?\s*)*\|?\s*$/;
const LIST_ITEM = /^(\s*)([-*+]|\d+[.)])\s+(\[[ xX]\]\s+)?(.*)$/;

const reply = (text: string) => ({ content: [{ type: 'text' as const, text }] });
const linesOf = (id: string) => tiptapClient.getContent(id, 'text').split('\n');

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

/** Per-line flag: true inside fenced code (so blocks there are ignored). */
function codeFlags(lines: string[]): boolean[] {
  const fence = createFenceTracker();
  return lines.map((l) => fence.isCode(l));
}

function tableAt(lines: string[], start: number, end: number): Table {
  const rows: Row[] = [];
  for (let i = start + 2; i < lines.length && lines[i].includes('|') && lines[i].trim(); i++) {
    rows.push({ cells: splitCells(lines[i]), raw: lines[i] });
  }
  const last = start + 1 + rows.length;
  const header = { cells: splitCells(lines[start]), raw: lines[start] };
  return { start, end: Math.min(last, end), header, sep: lines[start + 1], rows };
}

function findTables(lines: string[], from: number, to: number): Table[] {
  const code = codeFlags(lines);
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

function findLists(lines: string[], from: number, to: number): Block[] {
  const code = codeFlags(lines);
  const lists: Block[] = [];
  for (let i = from; i < to; i++) {
    if (code[i] || !LIST_ITEM.test(lines[i])) continue;
    let end = i;
    while (
      end + 1 < to &&
      !code[end + 1] &&
      /^\s+\S|^(\s*)([-*+]|\d+[.)])\s/.test(lines[end + 1])
    ) {
      end++;
    }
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

function pick<T extends Block>(blocks: T[], args: Args, kind: string): [T, number] {
  if (args.line !== undefined) {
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

const isPadded = (table: Table) =>
  [table.header, ...table.rows].some(
    (r) => r.raw !== undefined && r.raw.trim() !== compactLine(r.cells)
  );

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
  const all = [table.header, ...table.rows];
  const count = table.header.cells.length;
  const widths = Array.from({ length: count }, (_, i) =>
    Math.max(3, ...all.map((r) => (r.cells[i] ?? '').length))
  );
  const specs = splitCells(table.sep);
  const pad = (r: Row) =>
    compactLine(
      widths.map((w, i) => {
        const cell = r.cells[i] ?? '';
        const spec = specs[i] ?? '';
        const right = spec.endsWith(':') && !spec.startsWith(':');
        return right ? cell.padStart(w) : cell.padEnd(w);
      })
    );
  return [pad(table.header), paddedSeparator(table.sep, widths), ...table.rows.map(pad)];
}

/**
 * Compact tables: untouched rows and the alignment row stay verbatim, edited rows are compact.
 * Padded (aligned) tables are re-padded as a whole so columns stay aligned.
 */
function renderTable(table: Table): string[] {
  if (isPadded(table)) return renderPadded(table);
  const line = (r: Row) => r.raw ?? compactLine(r.cells);
  return [line(table.header), table.sep, ...table.rows.map(line)];
}

/** Replaces lines [start,end] with `text` lines in a single transaction (one undo step). */
function replaceLines(id: string, lines: string[], block: Block, text: string[]) {
  tiptapClient.replaceRanges(id, [
    {
      range: {
        from: { line: block.start + 1, column: 1 },
        to: { line: block.end + 1, column: lines[block.end].length + 1 }
      },
      text: text.join('\n')
    }
  ]);
}

function commitTable(args: Args, lines: string[], table: Table, nth: number, what: string) {
  const out = renderTable(table);
  replaceLines(args.documentId, lines, table, out);
  const end = table.start + out.length;
  return reply(`${what} (table ${nth}, L${table.start + 1}-${end})`);
}

function loadTable(args: Args) {
  const lines = linesOf(args.documentId);
  const [from, to] = scope(args, lines);
  const [table, nth] = pick(findTables(lines, from, to), args, 'table');
  return { lines, table, nth };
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
  const { lines, table, nth } = loadTable(args);
  const r = rowIndex(table, args.row!);
  const c = columnIndex(table, args.col!);
  const cells = [...table.rows[r].cells];
  while (cells.length < table.header.cells.length) cells.push('');
  cells[c] = escapeCell(args.value!);
  table.rows[r] = { cells };
  return commitTable(args, lines, table, nth, `set_cell r${args.row} c${c + 1} '${args.value}'`);
}

function valuesToCells(table: Table, values: NonNullable<Args['values']>): string[] {
  const names = table.header.cells;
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
  const { lines, table, nth } = loadTable(args);
  const row = { cells: valuesToCells(table, args.values!) };
  const at = Math.min(Math.max(args.at ?? table.rows.length + 1, 1), table.rows.length + 1);
  table.rows.splice(at - 1, 0, row);
  return commitTable(args, lines, table, nth, `add_row r${at}`);
}

function deleteRow(args: Args) {
  const { lines, table, nth } = loadTable(args);
  const r = rowIndex(table, args.row!);
  table.rows.splice(r, 1);
  if (table.rows.length === 0) throw new UserError('cannot delete the only data row');
  return commitTable(args, lines, table, nth, `delete_row r${args.row}`);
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
  const { lines, table, nth } = loadTable(args);
  const c = columnIndex(table, args.col!);
  const sign = args.desc ? -1 : 1;
  table.rows.sort(
    (a, b) => sign * compareCells(a.cells[c] ?? '', b.cells[c] ?? '', !!args.numeric)
  );
  const dir = args.desc ? 'desc' : 'asc';
  return commitTable(args, lines, table, nth, `sort_by c${c + 1} ${dir}`);
}

type Item = { lines: string[]; text: string; task: string | null };

function parseItems(lines: string[], block: Block): { items: Item[]; indent: string } {
  const slice = lines.slice(block.start, block.end + 1);
  const indent = LIST_ITEM.exec(slice[0])![1];
  const items: Item[] = [];
  for (const line of slice) {
    const m = LIST_ITEM.exec(line);
    if (m && m[1] === indent) {
      items.push({ lines: [line], text: m[4], task: m[3] ? m[3].trim() : null });
    } else items[items.length - 1].lines.push(line);
  }
  return { items, indent };
}

function renumber(items: Item[]): void {
  const first = LIST_ITEM.exec(items[0].lines[0])!;
  if (!/^\d/.test(first[2])) return;
  const [start, delim] = [parseInt(first[2], 10), first[2].slice(-1)];
  items.forEach((item, i) => {
    item.lines[0] = item.lines[0].replace(/^(\s*)\d+[.)]/, `$1${start + i}${delim}`);
  });
}

function loadList(args: Args) {
  const lines = linesOf(args.documentId);
  const [from, to] = scope(args, lines);
  const [block, nth] = pick(findLists(lines, from, to), args, 'list');
  return { lines, block, nth, ...parseItems(lines, block) };
}

function commitList(
  args: Args,
  lines: string[],
  block: Block,
  items: Item[],
  nth: number,
  what: string
) {
  renumber(items);
  const out = items.flatMap((i) => i.lines);
  replaceLines(args.documentId, lines, block, out);
  return reply(`${what} (list ${nth}, L${block.start + 1}-${block.start + out.length})`);
}

function listAddItem(args: Args) {
  const { lines, block, nth, items, indent } = loadList(args);
  if (/[\r\n]/.test(args.text!)) throw new UserError('text must be a single line');
  const marker = LIST_ITEM.exec(items[0].lines[0])![2];
  const task = args.task ? '[ ] ' : '';
  const line = `${indent}${marker} ${task}${args.text}`;
  const fresh: Item = { lines: [line], text: args.text!, task: args.task ? '[ ]' : null };
  const at = Math.min(Math.max(args.at ?? items.length + 1, 1), items.length + 1);
  items.splice(at - 1, 0, fresh);
  return commitList(args, lines, block, items, nth, `list_add_item #${at} '${args.text}'`);
}

function findItem(items: Item[], args: Args): number {
  if (args.item !== undefined) {
    if (!items[args.item - 1])
      throw new UserError(`item ${args.item} not found (${items.length} items)`);
    return args.item - 1;
  }
  if (!args.text) throw new UserError('list_toggle_task requires item or text');
  const needle = args.text.toLowerCase();
  const hits = items.flatMap((it, i) => (it.text.toLowerCase().includes(needle) ? [i] : []));
  if (hits.length === 0) throw new UserError(`no item matching '${args.text}'`);
  if (hits.length > 1)
    throw new UserError(`${hits.length} items match '${args.text}'; use item index`);
  return hits[0];
}

/** Every item at any nesting level, each as its own one-line Item (for text lookups). */
function allLevelItems(items: Item[]): Array<{ owner: Item; index: number; item: Item }> {
  return items.flatMap((owner) =>
    owner.lines.flatMap((line, index) => {
      const m = LIST_ITEM.exec(line);
      return m
        ? [{ owner, index, item: { lines: [line], text: m[4], task: m[3]?.trim() ?? null } }]
        : [];
    })
  );
}

function listToggleTask(args: Args) {
  const { lines, block, nth, items } = loadList(args);
  if (args.item === undefined && args.text) {
    const flat = allLevelItems(items);
    const hit =
      flat[
        findItem(
          flat.map((f) => f.item),
          args
        )
      ];
    if (!hit.item.task) throw new UserError(`item is not a task ('${hit.item.text}')`);
    const done = hit.item.task.toLowerCase() === '[x]';
    hit.owner.lines[hit.index] = hit.owner.lines[hit.index].replace(
      /\[[ xX]\]/,
      done ? '[ ]' : '[x]'
    );
    const what = `list_toggle_task '${hit.item.text}' -> ${done ? '[ ]' : '[x]'}`;
    return commitList(args, lines, block, items, nth, what);
  }
  const i = findItem(items, args);
  const item = items[i];
  if (!item.task) throw new UserError(`item ${i + 1} is not a task ('${item.text}')`);
  const done = item.task.toLowerCase() === '[x]';
  item.lines[0] = item.lines[0].replace(/\[[ xX]\]/, done ? '[ ]' : '[x]');
  return commitList(
    args,
    lines,
    block,
    items,
    nth,
    `list_toggle_task #${i + 1} -> ${done ? '[ ]' : '[x]'}`
  );
}

function listSort(args: Args) {
  const { lines, block, nth, items } = loadList(args);
  const sign = args.desc ? -1 : 1;
  items.sort((a, b) => sign * a.text.localeCompare(b.text, undefined, { sensitivity: 'base' }));
  return commitList(args, lines, block, items, nth, `list_sort ${args.desc ? 'desc' : 'asc'}`);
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
  description: `Markdown tables/lists as data. Target: nth (default 1) [within heading path] or line.
table_get{maxRows}; set_cell{row,col,value}; add_row{values:[..]|{col:v},at}; delete_row{row}; sort_by{col,desc,numeric}. col=index|header name.
list_add_item{text,at,task}; list_toggle_task{item|text}; list_sort{desc}.`,

  inputSchema,

  handler: async (args: Args) => {
    requireParams('data', args, REQUIRED);
    try {
      return OPERATIONS[args.operation](args);
    } catch (error) {
      if (error instanceof UserError) throw error;
      throw new UserError(`Error in data.${args.operation}: ${errorMessage(error)}`);
    }
  }
};
