/**
 * Execute Sequence Tool - Execute multiple operations in sequence
 * Standalone tool for batch operations
 */

import { z } from 'zod';
import { toolError } from '../utils/error-message.js';
import { UserError } from 'fastmcp';
import type { Confirmation } from '../elicitation.js';
import { tiptapClient } from '../tiptap/client.js';

import { autosaveEnabled, captureFileState, boundPath, isBoundTarget } from './document.js';
import { editTool } from './edit.js';
import { expectFailed } from './rev-history.js';
import { checkParams, unusedParams, RolledBackError, type ParamTable } from './validate.js';
import { changedLines } from './changes.js';
import { canonicalStep, operationHint, shortName } from './aliases.js';
import { operationTools, coordsOf, isMutating, type Kind } from './registry.js';

interface ToolGroup {
  inputSchema: z.AnyZodObject;
  params: ParamTable;
  handler: (args: never) => Promise<{ content: Array<{ text: string }> }>;
}

const toolGroups: Record<string, ToolGroup> = operationTools;

/** Still a plain enum to clients and tools/list; only parsing also takes the client's name */
const toolName = z.enum(Object.keys(operationTools) as [string, ...string[]]);
const parseToolName = toolName._parse.bind(toolName);
toolName._parse = (input) => {
  if (typeof input.data === 'string') input.data = shortName(input.data);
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
            text: z.string().optional().describe('checks whole doc includes it')
          })
          .strict()
          .optional()
      })
      .passthrough()
  ),
  mode: z
    .enum(['sequential', 'mapped'])
    .optional()
    .describe("mapped: all steps' line/column refer to doc as of call"),
  atomic: z.boolean().optional().describe('roll back all if a step fails')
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
  const unmappable = !coordsOf(key) && COORD_PARAMS.some((name) => params[name] !== undefined);
  return patchLines || unmappable ? `mapped mode cannot map the line numbers of ${key}` : null;
}

type Mode = { mapped: boolean; atomic: boolean };

function stepProblem(documentId: string, step: Step, { mapped, atomic }: Mode): string | null {
  if (atomic && step.tool === 'document' && step.operation === 'delete') {
    return 'document.delete cannot be rolled back; call it outside an atomic sequence';
  }
  return paramsProblem(documentId, step) ?? (mapped ? mappingProblem(step) : null);
}

/** The params a failing step could have had, so that no other tool's schema is loaded to learn them */
function accepts({ tool, operation }: Step, problem: string): string {
  const table = toolGroups[tool]?.params;
  if (!table || problem.includes('(accepts:')) return '';
  if (!toolGroups[tool].inputSchema.shape.operation.options.includes(operation)) return '';
  const own = [...(table.required[operation] ?? []), ...(table.optional[operation] ?? [])];
  return own.length ? ` (accepts: ${own.join(', ')})` : '';
}

/** Refuses the whole call, before anything runs, when any step is invalid */
function assertStepsValid(documentId: string, steps: Step[], mode: Mode): void {
  steps.forEach((step, i) => {
    const problem = stepProblem(documentId, step, mode);
    if (!problem) return;
    throw new UserError(
      `step ${i + 1} (${step.tool}.${step.operation}) rejected, nothing applied: ${problem}${accepts(step, problem)}`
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
  let table = coordsOf(key);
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

interface StepResult {
  step: number;
  tool: string;
  operation: string;
  result: string;
  /** The line(s) the step left behind */
  changed: string;
}

const textOf = (documentId: string): string | null =>
  tiptapClient.listDocuments().includes(documentId)
    ? tiptapClient.getContent(documentId, 'text')
    : null;

/** A rename shows every line it touched, any other step its first */
function stepEcho({ operation }: Step, before: string | null, after: string | null): string {
  if (before === null || after === null || before === after) return '';
  if (operation === 'load_from_file' || operation === 'set_content') return '';
  const rows = changedLines(before.split('\n'), after.split('\n'));
  if (!rows) return '';
  return `\n${operation === 'rename' ? rows : rows.split('\n')[0]}`;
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

// Opt-in: loading this schema at session start saves clients with tool search a request, but with
// it haiku took its own tools on large edits far more often (scripts/eval/rc, default arm, big-*).
const alwaysLoad = process.env.TIPTAP_ALWAYS_LOAD?.trim().toLowerCase() === 'on';

export const sequenceTool = {
  name: 'execute_sequence',
  // test/e2e checks the cheat sheet
  meta: alwaysLoad ? { 'anthropic/alwaysLoad': true } : undefined,
  description: `Edit .md/.txt by reference: one or many steps${alwaysLoad ? ', no ToolSearch needed for these' : ''}.
operations: [{tool, operation, params, expect?}], run in order.
section rename{path,newTitle} (fixes links) move{path,before|after|atEnd,toDocumentId} delete{path} duplicate{path,newTitle}
edit replace_unique{find,with,within} insert_after{find,text,within} delete_lines{startLine,endLine} bulk{pattern,replacement,within,dryRun:false}
data set_cell{row,col,value} add_row{values} sort_by{col,desc} list_add_item{text,after} list_toggle_task{text}; within: heading above the table/list; col: name|number; nth picks (default 1)
structure update_toc{after:"intro"} (reads the headings; refresh: {levels}) validate{}
format wrap_quote{within,block,toBlock}
clipboard copy_text{find,through,into|after} (cut_text moves)
bulk matches inside words; dryRun:false skips the preview. Lines, rows, cols are 1-based.
No Read first. path/within: 'Parent > Child'; a miss changes nothing.
Load the tool for split, concat, case, lists etc.
On error: stops, auto-saved file unwritten, unsaved doc keeps earlier steps (history.undo). mode "mapped": line/column as of call; atomic.`,

  inputSchema,

  /** Everything the steps would ask, in one prompt up front, so no step waits inside the batch */
  confirmation: ({ documentId, operations: steps }: Args): Confirmation | null => {
    if (!Array.isArray(steps)) return null;
    const operations = steps.map(canonicalStep);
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
    const operations = args.operations.map(canonicalStep);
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
    const results: StepResult[] = [];
    const unmapped = new Set<string>();
    const written: string[] = []; // files a rollback does not restore

    const runStep = async (i: number) => {
      const op = operations[i];
      const toolGroup = toolGroups[op.tool];
      if (!toolGroup) throw new Error(`Unknown tool group: ${op.tool}`);
      if (!toolGroup.inputSchema.shape.operation.options.includes(op.operation)) {
        const hint = operationHint(op.tool, op.operation);
        throw new Error(`Unknown operation: ${op.operation}; ${hint}`);
      }
      checkStepExpect(documentId, op.expect, i + 1);
      let stepParams: Params = op.params || {};
      if (mapped) {
        const m = mapParams(documentId, `${op.tool}.${op.operation}`, stepParams, i + 1);
        if (m) stepParams = m;
        else unmapped.add(`${op.tool}.${op.operation}`);
      }
      const deferred = isDeferredSave(documentId, { ...op, params: stepParams });
      const before = textOf(documentId);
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
      const said = result.content[0].text;
      results.push({
        step: i + 1,
        tool: op.tool,
        operation: op.operation,
        result: said,
        changed: /\nL\d+: /.test(said) ? '' : stepEcho(op, before, textOf(documentId))
      });
    };

    if (mapped) tiptapClient.beginMapping(documentId);
    try {
      for (let i = 0; i < operations.length; i++) await runStep(i);
    } catch (error) {
      rollback?.();
      const failed = results.length + 1;
      const { tool, operation } = operations[results.length];
      const thrown = toolError(`${tool}.${operation}`, error);
      const reason = thrown.includes(' requires: ')
        ? `${thrown}${accepts(operations[results.length], thrown)}`
        : thrown;
      if (atomic) {
        const kept = written.length ? `; still written: ${written.join(', ')}` : '';
        throw new RolledBackError(
          `Sequence rolled back at step ${failed}: ${reason} (clipboard not restored; rev advanced${kept})`
        );
      }
      const completedSteps =
        results.length > 0
          ? '\n\nCompleted steps:\n' +
            results.map((r) => `${r.step}. ${r.tool}.${r.operation}: ${r.result}`).join('\n')
          : '';
      throw new UserError(`Sequence aborted at step ${failed}: ${reason}${completedSteps}`);
    } finally {
      if (mapped) tiptapClient.endMapping(documentId);
    }

    const lines = mapped
      ? results.map((r) =>
          READ_OPS.test(r.operation) || r.result.includes('not auto-saved')
            ? `${r.step} ok: ${r.result}`
            : `${r.step} ok`
        )
      : results.map((r) => `${r.step}. ${r.tool}.${r.operation}: ${r.result}${r.changed}`);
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
