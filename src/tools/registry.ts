/**
 * The one list of operation tools and of what execute_sequence has to know about each operation.
 * A new operation needs an entry here; registry.test.ts fails without one.
 */
import { documentTool } from './document.js';
import { clipboardTool } from './clipboard.js';
import { historyTool } from './history.js';
import { editTool } from './edit.js';
import { searchTool } from './search.js';
import { navigateTool } from './navigate.js';
import { structureTool } from './structure.js';
import { formatTool } from './format.js';
import { sectionTool } from './section.js';
import { dataTool } from './data.js';

/** Every tool a sequence step can name; the order is that of the schema's enum */
export const operationTools = {
  document: documentTool,
  clipboard: clipboardTool,
  history: historyTool,
  edit: editTool,
  search: searchTool,
  navigate: navigateTool,
  structure: structureTool,
  format: formatTool,
  section: sectionTool,
  data: dataTool
};

/**
 * Coordinate params per operation, original-document based in mapped mode.
 * Bias (prosemirror assoc): insert points and range starts use 1 and range ends use -1, so text another
 * step inserts at a range boundary stays outside the range, and inserts at the same point keep step order.
 * (A start with assoc -1 would pull a neighbour's insertion into the range.)
 * pos: line:column insert point; range: {from,to}; start/end/insert: line numbers.
 */
export type Kind = 'pos' | 'range' | 'start' | 'end' | 'insert';

type Params = Record<string, unknown>;

export interface Operation {
  /** Whether the call edits the document it names; absent: never */
  mutates?: true | ((params: Params, documentId: string) => boolean);
  coords?: Record<string, Kind>;
}

const LINE = { line: 'start' } as const;
const FROM_LINE = { fromLine: 'start' } as const;
const LINES = { startLine: 'start', endLine: 'end' } as const;
const RANGE_OR_LINES = { range: 'range', ...LINES } as const;

const inPlace = (params: Params, documentId: string): boolean =>
  (params.toDocumentId ?? documentId) === documentId;

export const OPERATIONS: Record<string, Record<string, Operation>> = {
  document: {
    create: { mutates: true },
    set_content: { mutates: true },
    load_from_file: { mutates: true },
    list_files: {},
    save_to_file: {},
    get_content: {},
    get_info: {},
    read: {},
    list: {},
    delete: { mutates: true },
    changes: {},
    compute_diff: {},
    apply_patch: { mutates: (params) => params.dryRun !== true }
  },
  edit: {
    insert_text: { mutates: true, coords: { position: 'pos' } },
    delete_range: { mutates: true, coords: { range: 'range' } },
    replace_range: { mutates: true, coords: { range: 'range' } },
    replace_all: { mutates: true },
    get_text_range: { coords: { range: 'range' } },
    get_lines: { coords: LINES },
    insert_lines: { mutates: true, coords: { line: 'insert' } },
    delete_lines: { mutates: true, coords: LINES },
    move_lines: {
      mutates: (params, documentId) => !params.copy || inPlace(params, documentId),
      coords: { ...LINES, targetLine: 'insert' }
    },
    replace_unique: { mutates: true },
    insert_before: { mutates: true },
    insert_after: { mutates: true },
    bulk: { mutates: (params) => params.dryRun === false },
    bulk_commit: { mutates: true }
  },
  clipboard: {
    cut_text: { mutates: true, coords: RANGE_OR_LINES },
    copy_text: {
      mutates: (params, documentId) =>
        (params.into ?? params.after) != null && inPlace(params, documentId),
      coords: RANGE_OR_LINES
    },
    paste_text: { mutates: true, coords: { position: 'pos' } },
    cut_block: { mutates: true },
    copy_block: {},
    paste_block: { mutates: true, coords: { line: 'insert' } }
  },
  search: {
    find_text: {},
    find_heading: {},
    format_matches: { mutates: true },
    delete_matches: { mutates: true },
    get_changes: {}
  },
  navigate: {
    get_next: { coords: FROM_LINE },
    get_previous: { coords: FROM_LINE },
    get_parent: { coords: FROM_LINE },
    get_siblings: { coords: FROM_LINE },
    get_boundaries: { coords: { startLine: 'start' } },
    get_block: {},
    move_block: { mutates: true, coords: { targetLine: 'insert' } },
    select_paragraph: { coords: LINE },
    select_word: { coords: { position: 'pos' } },
    expand_selection: { coords: { range: 'range' } },
    outline: {},
    select: {}
  },
  structure: {
    get_toc: {},
    get_hierarchy: {},
    extract_code: {},
    extract_links: {},
    extract_images: {},
    validate: { mutates: (params) => params.autofix === true },
    auto_format_code: { mutates: true },
    update_toc: { mutates: true, coords: { insertLine: 'insert' } },
    get_statistics: {}
  },
  format: {
    apply_style: { mutates: true, coords: { range: 'range' } },
    apply_heading: { mutates: true, coords: LINE },
    convert_levels: { mutates: true },
    indent: { mutates: true, coords: LINES },
    dedent: { mutates: true, coords: LINES },
    to_list: { mutates: true, coords: LINES },
    toggle_list_type: { mutates: true, coords: LINES },
    wrap_quote: { mutates: true, coords: LINES },
    extract_quote: { mutates: true, coords: LINES },
    uppercase: { mutates: true, coords: RANGE_OR_LINES },
    lowercase: { mutates: true, coords: RANGE_OR_LINES },
    titlecase: { mutates: true, coords: RANGE_OR_LINES },
    camelcase: { mutates: true, coords: RANGE_OR_LINES },
    snakecase: { mutates: true, coords: RANGE_OR_LINES },
    kebabcase: { mutates: true, coords: RANGE_OR_LINES },
    slugify: { mutates: true, coords: RANGE_OR_LINES },
    reverse: { mutates: true, coords: RANGE_OR_LINES },
    sort_lines: { mutates: true, coords: LINES },
    deduplicate_lines: { mutates: true, coords: LINES },
    normalize_whitespace: { mutates: true },
    trim_trailing: { mutates: true },
    ensure_newline: { mutates: true },
    toggle_comment: { mutates: true, coords: LINES }
  },
  section: {
    get: {},
    replace_body: { mutates: true },
    delete: { mutates: true },
    move: { mutates: true },
    duplicate: {
      mutates: (params, documentId) => !params.toDocumentId || params.toDocumentId === documentId
    },
    swap: { mutates: true },
    rename: { mutates: true },
    concat: { mutates: true },
    split_by_heading: {}
  },
  data: {
    table_get: { coords: LINE },
    set_cell: { mutates: true, coords: LINE },
    add_row: { mutates: true, coords: LINE },
    delete_row: { mutates: true, coords: LINE },
    sort_by: { mutates: true, coords: LINE },
    list_add_item: { mutates: true, coords: LINE },
    list_toggle_task: { mutates: true, coords: LINE },
    list_sort: { mutates: true, coords: LINE }
  },
  history: {
    undo: { mutates: true },
    redo: { mutates: true },
    get_history: {},
    checkpoint: {},
    revert: { mutates: true },
    list_checkpoints: {},
    diff: {}
  }
};

function lookup(tool: string, operation: string): Operation | undefined {
  const own = Object.prototype.hasOwnProperty;
  if (!own.call(OPERATIONS, tool) || !own.call(OPERATIONS[tool], operation)) return undefined;
  return OPERATIONS[tool][operation];
}

/** The coordinate params of `tool.operation`, or undefined */
export function coordsOf(key: string): Record<string, Kind> | undefined {
  const [tool, operation] = key.split('.');
  return lookup(tool, operation)?.coords;
}

export function isMutating(
  documentId: string,
  { tool, operation, params = {} }: { tool: string; operation: string; params?: Params }
): boolean {
  // an unknown format operation still counts as an edit
  const mutates = lookup(tool, operation)?.mutates ?? (tool === 'format' || undefined);
  return typeof mutates === 'function' ? mutates(params, documentId) : mutates === true;
}
