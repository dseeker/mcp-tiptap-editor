/**
 * Execute Sequence Tool - Execute multiple operations in sequence
 * Standalone tool for batch operations
 */

import { z } from 'zod';
import { errorMessage } from '../utils/error-message.js';
import { UserError } from 'fastmcp';
import type { Confirmation } from '../elicitation.js';
import { tiptapClient } from '../tiptap/client.js';

// Import all grouped tools for execution
import {
  documentTool,
  autosaveEnabled,
  captureFileState,
  boundPath,
  isBoundTarget
} from './document.js';
import { clipboardTool } from './clipboard.js';
import { historyTool } from './history.js';
import { editTool } from './edit.js';
import { searchTool } from './search.js';
import { navigateTool } from './navigate.js';
import { structureTool } from './structure.js';
import { formatTool } from './format.js';
import { sectionTool } from './section.js';
import { expectFailed } from './rev-history.js';
import { dataTool } from './data.js';
import { checkParams, unusedParams, RolledBackError, type ParamTable } from './validate.js';

// Map of tool groups
interface ToolGroup {
  inputSchema: z.AnyZodObject;
  params: ParamTable;
  handler: (args: never) => Promise<{ content: Array<{ text: string }> }>;
}

const toolGroups: Record<string, ToolGroup> = {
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

/** Clients show the tools as mcp__<server>__<tool>; a step may name them that way */
const shortName = (tool: unknown): unknown =>
  typeof tool === 'string' ? tool.replace(/^mcp__.+__/, '') : tool;

/** Still a plain enum to clients and tools/list; only parsing also takes the client's name */
const toolName = z.enum(Object.keys(toolGroups) as [string, ...string[]]);
const parseToolName = toolName._parse.bind(toolName);
toolName._parse = (input) => {
  input.data = shortName(input.data);
  return parseToolName(input);
};

const inputSchema = z.object({
  documentId: z.string(),
  operations: z.array(
    // passthrough: a param written next to `params` must be refused, not dropped
    z
      .object({
        tool: toolName,
        operation: z.string(),
        params: z.record(z.any()).optional(),
        expect: z
          .object({
            rev: z.number().int().optional(),
            text: z.string().optional().describe('whole-document includes check, not range-scoped')
          })
          .strict()
          .optional()
      })
      .passthrough()
  ),
  mode: z
    .enum(['sequential', 'mapped'])
    .optional()
    .describe('mapped: every line/column in ALL steps refers to the document as of this call'),
  atomic: z.boolean().optional().describe('Roll back everything if a step fails')
});
type Args = Omit<z.infer<typeof inputSchema>, 'operations' | 'mode' | 'atomic'> & {
  operations: Step[];
  mode?: 'sequential' | 'mapped';
  atomic?: boolean;
}; // required params are checked at runtime

interface Step {
  tool: string;
  operation: string;
  params?: Params;
  expect?: Expect;
}
type Params = Record<string, unknown>;
type Pos = { line: number; column: number };
type Expect = { rev?: number; text?: string };

/**
 * Coordinate params per operation, original-document based in mapped mode.
 * Bias (prosemirror assoc): insert points and range starts use 1 and range ends use -1, so text another
 * step inserts at a range boundary stays outside the range, and inserts at the same point keep step order.
 * (A start with assoc -1 would pull a neighbour's insertion into the range.)
 * pos: line:column insert point; range: {from,to}; start/end/insert: line numbers.
 */
type Kind = 'pos' | 'range' | 'start' | 'end' | 'insert';
const LINES = { startLine: 'start', endLine: 'end' } as const;
const COORDS: Record<string, Record<string, Kind>> = {
  'edit.insert_text': { position: 'pos' },
  'edit.delete_range': { range: 'range' },
  'edit.replace_range': { range: 'range' },
  'edit.get_text_range': { range: 'range' },
  'edit.get_lines': LINES,
  'edit.insert_lines': { line: 'insert' },
  'edit.delete_lines': LINES,
  'edit.move_lines': { ...LINES, targetLine: 'insert' },
  'clipboard.cut_text': { range: 'range', ...LINES },
  'clipboard.copy_text': { range: 'range', ...LINES },
  'clipboard.paste_text': { position: 'pos' },
  'clipboard.paste_block': { line: 'insert' },
  'format.apply_style': { range: 'range' },
  'format.apply_heading': { line: 'start' },
  'format.indent': LINES,
  'format.dedent': LINES,
  'format.to_list': LINES,
  'format.toggle_list_type': LINES,
  'format.wrap_quote': LINES,
  'format.extract_quote': LINES,
  'format.sort_lines': LINES,
  'format.deduplicate_lines': LINES,
  'format.toggle_comment': LINES,
  'format.uppercase': { range: 'range', ...LINES },
  'format.lowercase': { range: 'range', ...LINES },
  'format.titlecase': { range: 'range', ...LINES },
  'format.camelcase': { range: 'range', ...LINES },
  'format.snakecase': { range: 'range', ...LINES },
  'format.kebabcase': { range: 'range', ...LINES },
  'format.slugify': { range: 'range', ...LINES },
  'format.reverse': { range: 'range', ...LINES },
  'navigate.get_next': { fromLine: 'start' },
  'navigate.get_previous': { fromLine: 'start' },
  'navigate.get_parent': { fromLine: 'start' },
  'navigate.get_siblings': { fromLine: 'start' },
  'navigate.get_boundaries': { startLine: 'start' },
  'navigate.select_paragraph': { line: 'start' },
  'navigate.select_word': { position: 'pos' },
  'navigate.expand_selection': { range: 'range' },
  'navigate.move_block': { targetLine: 'insert' },
  'structure.update_toc': { insertLine: 'insert' },
  'data.table_get': { line: 'start' },
  'data.set_cell': { line: 'start' },
  'data.add_row': { line: 'start' },
  'data.delete_row': { line: 'start' },
  'data.sort_by': { line: 'start' },
  'data.list_add_item': { line: 'start' },
  'data.list_toggle_task': { line: 'start' },
  'data.list_sort': { line: 'start' }
};

const LINE_PARAMS = ['line', 'startLine', 'endLine', 'targetLine', 'insertLine', 'fromLine'];
const COORD_PARAMS = [...LINE_PARAMS, 'position', 'range'];
const INTEGER_PARAMS = new Set([...LINE_PARAMS, 'column']);

/** Name of the first line/column value that is a fraction, or null */
function fractionalParam(value: unknown): string | null {
  if (typeof value !== 'object' || value === null) return null;
  for (const [name, child] of Object.entries(value)) {
    if (INTEGER_PARAMS.has(name) && typeof child === 'number' && !Number.isInteger(child)) {
      return name;
    }
    const nested = fractionalParam(child);
    if (nested) return nested;
  }
  return null;
}

const STEP_KEYS = ['tool', 'operation', 'params', 'expect'];

/** Keys next to `params`; a documentId repeating the sequence's is harmless */
function strayKeys(documentId: string, step: Step): string | null {
  const stray = Object.entries(step)
    .filter(([key, value]) => !STEP_KEYS.includes(key) && value != null)
    .filter(([key, value]) => key !== 'documentId' || value !== documentId)
    .map(([key]) => key);
  return stray.length > 0
    ? `a step does not use: ${stray.join(', ')} (accepts: ${STEP_KEYS.join(', ')}); operation params go inside params`
    : null;
}

/** What is wrong with a step's params against its tool schema, or null */
function paramsProblem(documentId: string, step: Step): string | null {
  const { tool, operation, params = {} } = step;
  const stray = strayKeys(documentId, step);
  if (stray) return stray;
  const group = toolGroups[tool];
  if (!group) return null; // reported when the step runs
  if ('expect' in params) return 'put expect on the step, next to params, not inside params';
  if (params.documentId !== undefined && params.documentId !== documentId) {
    return 'params.documentId differs from the sequence documentId';
  }
  // a repeat of the step's own value is harmless; a different one would be ignored
  if ((params.operation ?? operation) !== operation || (params.tool ?? tool) !== tool) {
    return 'params names another tool or operation than the step; put them on the step only';
  }
  // an unknown operation is left to fail in its turn, like an unknown tool
  if (!group.inputSchema.shape.operation.options.includes(operation)) return null;
  const unused = unusedParams(tool, { ...params, operation }, group.params);
  if (unused) return unused;
  const parsed = group.inputSchema.safeParse({ ...params, documentId, operation });
  if (!parsed.success) {
    return parsed.error.issues
      .map((i) => `${i.path.join('.') || 'params'}: ${i.message}`)
      .join('; ');
  }
  const fraction = fractionalParam(params);
  return fraction ? `${fraction} must be an integer` : null;
}

/** Why mapped mode cannot translate this step's coordinates, or null */
function mappingProblem({ tool, operation, params = {} }: Step): string | null {
  const key = `${tool}.${operation}`;
  const patchLines = key === 'document.apply_patch' && typeof params.patch === 'object';
  const unmappable = !COORDS[key] && COORD_PARAMS.some((name) => params[name] !== undefined);
  return patchLines || unmappable ? `mapped mode cannot map the line numbers of ${key}` : null;
}

type Mode = { mapped: boolean; atomic: boolean };

function stepProblem(documentId: string, step: Step, { mapped, atomic }: Mode): string | null {
  if (atomic && step.tool === 'document' && step.operation === 'delete') {
    return 'document.delete cannot be rolled back; call it outside an atomic sequence';
  }
  return paramsProblem(documentId, step) ?? (mapped ? mappingProblem(step) : null);
}

/** Refuses the whole call, before anything runs, when any step is invalid */
function assertStepsValid(documentId: string, steps: Step[], mode: Mode): void {
  steps.forEach((step, i) => {
    const problem = stepProblem(documentId, step, mode);
    if (!problem) return;
    throw new UserError(
      `step ${i + 1} (${step.tool}.${step.operation}) rejected, nothing applied: ${problem}`
    );
  });
}

/** Returns a rollback for every document the steps can write to or create */
function captureRollback(documentId: string, steps: Step[]): () => void {
  const known = new Set(tiptapClient.listDocuments());
  const targets = steps.map((step) => step.params?.toDocumentId);
  const restores = [...new Set([documentId, ...targets])]
    .filter((id): id is string => typeof id === 'string' && known.has(id))
    .flatMap((id) => [tiptapClient.captureState(id), captureFileState(id)]);
  return () => {
    tiptapClient
      .listDocuments()
      .filter((id) => !known.has(id))
      .forEach((id) => tiptapClient.deleteDocument(id));
    restores.forEach((restore) => restore());
  };
}

class DeletedTarget extends Error {}

function mapPos(documentId: string, p: Pos, assoc: 1 | -1): Pos {
  if (tiptapClient.isPositionDeleted(documentId, p, assoc)) throw new DeletedTarget();
  return tiptapClient.mapPosition(documentId, p, assoc);
}

function mapRange(documentId: string, r: { from: Pos; to: Pos }) {
  const before = (a: Pos, b: Pos) => a.line < b.line || (a.line === b.line && a.column < b.column);
  if (before(r.to, r.from)) throw new Error('Invalid range: end is before start');
  const from = mapPos(documentId, r.from, 1);
  const to = mapPos(documentId, r.to, -1);
  // only an inversion caused by the mapping itself is collapsed
  return { from, to: before(to, from) ? from : to };
}

function mapLines(documentId: string, startLine: number, endLine: number) {
  const span = tiptapClient.mapLineRange(documentId, startLine, endLine);
  if (!span) throw new DeletedTarget();
  return span;
}

function mapCoord(documentId: string, kind: Kind, value: unknown): unknown {
  switch (kind) {
    case 'pos':
      return mapPos(documentId, value as Pos, 1);
    case 'range':
      return mapRange(documentId, value as { from: Pos; to: Pos });
    case 'start': // single-line ops; startLine/endLine pairs go through mapLines
      return mapLines(documentId, value as number, value as number).startLine;
    case 'end':
      return value;
    case 'insert':
      return tiptapClient.mapLine(documentId, value as number);
  }
}

/** Rewrites original-document coordinates to the current document; returns null when op is unmapped */
function mapParams(documentId: string, key: string, params: Params, step: number): Params | null {
  let table = COORDS[key];
  if (!table) return null;
  // a line of another document is not part of this one's mapping
  if ((params.toDocumentId ?? documentId) !== documentId) {
    table = Object.fromEntries(Object.entries(table).filter(([name]) => name !== 'targetLine'));
  }
  const mapped: Params = { ...params };
  const { startLine, endLine } = params;
  const isSpan =
    'startLine' in table && typeof startLine === 'number' && typeof endLine === 'number';
  try {
    if (isSpan) Object.assign(mapped, mapLines(documentId, startLine, endLine));
    for (const [name, kind] of Object.entries(table)) {
      if (params[name] === undefined || (isSpan && (kind === 'start' || kind === 'end'))) continue;
      mapped[name] = mapCoord(documentId, kind, params[name]);
    }
  } catch (error) {
    if (error instanceof DeletedTarget)
      throw new UserError(`step ${step} targets text deleted by an earlier step`);
    throw error;
  }
  return mapped;
}

function checkStepExpect(documentId: string, expect: Expect | undefined, step: number): void {
  if (!expect) return;
  const rev = tiptapClient.getRevision(documentId);
  if (expect.rev !== undefined && expect.rev !== rev) {
    throw new Error(
      expectFailed(`document is at rev ${rev}, expected ${expect.rev}`, rev, expect.rev, step)
    );
  }
  if (
    expect.text !== undefined &&
    !(tiptapClient.getContent(documentId, 'text') as string).includes(expect.text)
  ) {
    throw new Error(expectFailed('text not found', rev, undefined, step));
  }
}

const READ_OPS = /^(get_|extract_)/;

/** Operations that edit the document; `format` is left out because all of its operations do */
const MUTATING_OPS: Record<string, readonly string[]> = {
  document: ['create', 'set_content', 'load_from_file', 'delete'],
  edit: [
    'insert_text',
    'delete_range',
    'replace_range',
    'replace_all',
    'insert_lines',
    'delete_lines',
    'move_lines',
    'replace_unique',
    'insert_before',
    'insert_after',
    'bulk_commit'
  ],
  clipboard: ['cut_text', 'paste_text', 'cut_block', 'paste_block'],
  history: ['undo', 'redo', 'revert'],
  search: ['format_matches', 'delete_matches'],
  navigate: ['move_block'],
  structure: ['auto_format_code', 'update_toc'],
  section: ['replace_body', 'delete', 'move', 'swap', 'rename', 'concat'],
  data: [
    'set_cell',
    'add_row',
    'delete_row',
    'sort_by',
    'list_add_item',
    'list_toggle_task',
    'list_sort'
  ]
};

function isMutating(documentId: string, { tool, operation, params = {} }: Step): boolean {
  switch (`${tool}.${operation}`) {
    case 'edit.bulk':
      return params.dryRun === false;
    case 'document.apply_patch':
      return params.dryRun !== true;
    case 'structure.validate':
      return params.autofix === true;
    case 'edit.move_lines':
      return !params.copy || (params.toDocumentId ?? documentId) === documentId;
    case 'clipboard.copy_text': {
      const placed = params.into ?? params.after;
      return placed != null && (params.toDocumentId ?? documentId) === documentId;
    }
    case 'section.duplicate':
      return !params.toDocumentId || params.toDocumentId === documentId;
    default:
      return tool === 'format' || (MUTATING_OPS[tool]?.includes(operation) ?? false);
  }
}

/** 1-based bulk_commit step that follows an edit, which always makes its token stale; 0 if none */
function staleCommitStep(documentId: string, steps: Step[]): number {
  const firstEdit = steps.findIndex((step) => isMutating(documentId, step));
  if (firstEdit < 0) return 0;
  const isCommit = (s: Step, i: number) =>
    i > firstEdit && s.tool === 'edit' && s.operation === 'bulk_commit';
  return steps.findIndex(isCommit) + 1;
}

/** Whether the document is file-bound after this step, given whether it was before */
function boundAfter(bound: boolean, { tool, operation, params = {} }: Step): boolean {
  if (tool !== 'document' || !autosaveEnabled()) return bound;
  const isText = (params.format ?? 'text') === 'text';
  if (operation === 'load_from_file') return true;
  if (operation === 'save_to_file') return bound || isText;
  return operation === 'set_content' ? bound && isText : bound;
}

const DISCARDING = new Set(['document.delete', 'document.load_from_file']);

/** A bound document is saved once, at the end: these would drop its edits before that */
function assertSavable(documentId: string, steps: Step[]): void {
  let bound = boundPath(documentId) !== undefined;
  let unsaved = false;
  steps.forEach((step, i) => {
    const name = `${step.tool}.${step.operation}`;
    if (unsaved && DISCARDING.has(name)) {
      throw new UserError(
        `step ${i + 1} (${name}) rejected, nothing applied: it would discard unsaved edits of a file-bound document; use a separate call`
      );
    }
    const next = boundAfter(bound, step);
    // loading, and the save that binds, leave the document equal to its file
    const inSync = name === 'document.load_from_file' || (next && !bound);
    unsaved = next && !inSync && (unsaved || isMutating(documentId, step));
    bound = next;
  });
}

/** The end-of-sequence auto-save does this; writing now would survive a later failure */
function isDeferredSave(documentId: string, { tool, operation, params = {} }: Step): boolean {
  return (
    tool === 'document' &&
    operation === 'save_to_file' &&
    (params.format ?? 'text') === 'text' &&
    isBoundTarget(documentId, params.filePath)
  );
}

const withShortNames = (steps: Step[]): Step[] =>
  steps.map((step) =>
    typeof step?.tool === 'string' ? { ...step, tool: shortName(step.tool) as string } : step
  );

/** Judged on the current document; a step that is invalid now is left to fail (or not) in its turn */
function stepConfirmation(documentId: string, step: Step): Confirmation | null {
  if (step.tool !== 'edit') return null;
  try {
    const args = { ...step.params, documentId, operation: step.operation };
    return editTool.confirmation(args as never);
  } catch {
    return null;
  }
}

/** The call's own keys; the steps are checked one by one */
const PARAMS: ParamTable = {
  required: {},
  optional: { undefined: ['operations', 'mode', 'atomic'] }
};

export const sequenceTool = {
  name: 'execute_sequence',
  description: `Run several edits in one call instead of many.
Runs in order: operations: [{tool, operation, params, expect?}].
Default mode aborts on first error (may leave partial edits, except in auto-saved files; history.undo). mode "mapped": ALL line/column coordinates refer to the document as of the call, so no offset arithmetic (e.g. delete_lines 3-4 then insert_lines line:10 = original L10); atomic by default (any failure rolls everything back).`,

  inputSchema,

  /** Everything the steps would ask, in one prompt up front, so no step waits inside the batch */
  confirmation: ({ documentId, operations: steps }: Args): Confirmation | null => {
    if (!Array.isArray(steps)) return null;
    const operations = withShortNames(steps);
    if (staleCommitStep(documentId, operations)) return null;
    if (operations.some((step) => paramsProblem(documentId, step))) return null;
    const pending = operations
      .map((step) => stepConfirmation(documentId, step))
      .filter((c): c is Confirmation => c !== null);
    if (pending.length === 0) return null;
    return {
      question: pending.map((c) => c.question).join('\n'),
      onRefused: () => pending.forEach((c) => c.onRefused())
    };
  },

  handler: async (args: Args) => {
    if ((args as { operation?: unknown }).operation !== undefined) {
      throw new UserError(
        'execute_sequence does not use: operation (each step has its own); nothing applied'
      );
    }
    checkParams('execute_sequence', args, PARAMS);
    const { documentId } = args;
    if (!Array.isArray(args.operations)) {
      throw new UserError('execute_sequence requires: operations (array)');
    }
    const operations = withShortNames(args.operations);
    const staleStep = staleCommitStep(documentId, operations);
    if (staleStep) {
      throw new UserError(
        `step ${staleStep}: bulk_commit cannot follow a step that edits the document (its token would be stale); commit first or in a separate call`
      );
    }
    const mapped = args.mode === 'mapped';
    const atomic = args.atomic ?? mapped;
    assertStepsValid(documentId, operations, { mapped, atomic });
    assertSavable(documentId, operations);
    const rollback = atomic ? captureRollback(documentId, operations) : null;
    const results: Array<{ step: number; tool: string; operation: string; result: string }> = [];
    const unmapped = new Set<string>();
    const written: string[] = []; // files a rollback does not restore

    const runStep = async (i: number) => {
      const op = operations[i];
      const toolGroup = toolGroups[op.tool];
      if (!toolGroup) throw new Error(`Unknown tool group: ${op.tool}`);
      checkStepExpect(documentId, op.expect, i + 1);
      let stepParams: Params = op.params || {};
      if (mapped) {
        const m = mapParams(documentId, `${op.tool}.${op.operation}`, stepParams, i + 1);
        if (m) stepParams = m;
        else unmapped.add(`${op.tool}.${op.operation}`);
      }
      const deferred = isDeferredSave(documentId, { ...op, params: stepParams });
      const result = deferred
        ? { content: [{ text: `"${documentId}" is saved when the sequence ends` }] }
        : await toolGroup.handler({
            ...stepParams,
            documentId,
            operation: op.operation
          } as never);
      if (!deferred && op.tool === 'document' && op.operation === 'save_to_file') {
        written.push(String(stepParams.filePath));
      }
      if (op.operation === 'split_by_heading' && stepParams.toFiles != null) {
        written.push(String(stepParams.toFiles));
      }
      results.push({
        step: i + 1,
        tool: op.tool,
        operation: op.operation,
        result: result.content[0].text
      });
    };

    if (mapped) tiptapClient.beginMapping(documentId);
    try {
      for (let i = 0; i < operations.length; i++) await runStep(i);
    } catch (error) {
      rollback?.();
      const failed = results.length + 1;
      if (atomic) {
        const kept = written.length ? `; still written: ${written.join(', ')}` : '';
        throw new RolledBackError(
          `Sequence rolled back at step ${failed}: ${errorMessage(error)} (clipboard not restored; rev advanced${kept})`
        );
      }
      const completedSteps =
        results.length > 0
          ? '\n\nCompleted steps:\n' +
            results.map((r) => `${r.step}. ${r.tool}.${r.operation}: ${r.result}`).join('\n')
          : '';
      throw new UserError(
        `Sequence aborted at step ${failed}: ${errorMessage(error)}${completedSteps}`
      );
    } finally {
      if (mapped) tiptapClient.endMapping(documentId);
    }

    const lines = mapped
      ? results.map((r) =>
          READ_OPS.test(r.operation) || r.result.includes('not auto-saved')
            ? `${r.step} ok: ${r.result}`
            : `${r.step} ok`
        )
      : results.map((r) => `${r.step}. ${r.tool}.${r.operation}: ${r.result}`);
    const note = unmapped.size ? `\nunmapped: ${[...unmapped].join(', ')}` : '';
    const sep = mapped ? '\n' : '\n\n';
    return {
      content: [
        {
          type: 'text',
          text: `Executed ${operations.length} operation(s) successfully:${sep}${lines.join('\n')}${note}`
        }
      ]
    };
  }
};
