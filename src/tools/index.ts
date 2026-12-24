import { z } from 'zod';
import { tiptapGroupedTools } from './tiptap-grouped.js';
import { FastMCP, UserError } from 'fastmcp';
import { confirmWithUser, type Confirmation } from '../elicitation.js';
import log from '../utils/logger.js';
import { callName, toolError } from '../utils/error-message.js';
import { tiptapClient, onDocumentLifecycle } from '../tiptap/client.js';
import {
  acquireLock,
  adaptArgs,
  boundPath,
  captureFileState,
  createTargets,
  discardUnsaved,
  isBoundTarget,
  deletesDocument,
  openByPath,
  offDiskNote,
  refreshFromDisk,
  saveBound,
  settleCreated
} from './document.js';
import {
  recordSnapshot,
  clearRevHistory,
  getCachedText,
  cacheText,
  expectFailed
} from './rev-history.js';
import { RolledBackError, type ParamTable } from './validate.js';
import { canonicalArgs, operationHint } from './aliases.js';
import { changedLines, echoChange, hunks, ranges } from './changes.js';

onDocumentLifecycle((_event, documentId) => clearRevHistory(documentId));

/** Plain text at the current rev, serialised at most once per (document, rev). */
function textAtCurrentRev(documentId: string): string {
  const rev = tiptapClient.getRevision(documentId);
  const cached = getCachedText(documentId, rev);
  if (cached !== undefined) return cached;
  const text = tiptapClient.getContent(documentId, 'text');
  cacheText(documentId, rev, text);
  return text;
}

type ExecuteHandler = Parameters<FastMCP['addTool']>[0]['execute'];

type ConfirmationFor = (args: never) => Confirmation | null;

export interface ToolDefinition {
  name: string;
  description: string;
  inputSchema: z.ZodTypeAny;
  annotations?: Record<string, unknown>;
  /** Passed to clients as the tool's _meta */
  meta?: Record<string, unknown>;
  handler: (args: never) => Promise<unknown>;
  /** What the user must accept before the handler runs, or null */
  confirmation?: ConfirmationFor;
}

const expectSchema = z
  .object({
    rev: z.number().int().optional(),
    text: z.string().optional()
  })
  .strict()
  .optional();

type Expect = { rev?: number; text?: string };
type ToolResult = { content?: Array<{ type: string; text?: string }> };

function withExpectSchema(schema: z.ZodTypeAny): z.ZodTypeAny {
  // passthrough: stripped params would be ignored silently, the handlers reject them by name
  return schema instanceof z.ZodObject
    ? schema.extend({ expect: expectSchema }).passthrough()
    : schema;
}

function documentExists(documentId: unknown): documentId is string {
  return typeof documentId === 'string' && tiptapClient.listDocuments().includes(documentId);
}

function checkExpectations(documentId: string, expect: Expect): void {
  const current = tiptapClient.getRevision(documentId);
  if (expect.rev !== undefined && expect.rev !== current) {
    throw new UserError(
      expectFailed(`document is at rev ${current}, expected ${expect.rev}`, current, expect.rev)
    );
  }
  if (
    expect.text !== undefined &&
    !tiptapClient.getContent(documentId, 'text').includes(expect.text)
  ) {
    throw new UserError(expectFailed('text not found', current));
  }
}

interface Span {
  fromLine: number;
  toLine: number;
}

const linesOf = (text: string) => text.split('\n');

/** The changed line ranges: the lines that really differ, else the span the engine tracked */
function revisionFooter(
  documentId: string,
  before: string,
  span: Span | null,
  linesDelta: number
): string {
  const lines = linesOf(textAtCurrentRev(documentId));
  const changed = hunks(linesOf(before), lines);
  const tracked = span ? `${span.fromLine}-${span.toLine}` : '?';
  const range = changed.length ? ranges(changed, lines.length) : tracked;
  const delta = `${linesDelta >= 0 ? '+' : ''}${linesDelta}`;
  const rev = tiptapClient.getRevision(documentId);
  return `[rev ${rev} | lines ${range} | Δlines ${delta} | hash ${tiptapClient.getContentHash(documentId)}]`;
}

/** Results that already say or show what is new: a document loaded or set, a move's receipt */
const NO_ECHO = /^(load_from_file|set_content|create)$/;
const SHOWN = /\nL\d+: |nothing else changed|source unchanged/;

/** Titles of the refreshed table of contents, from the range the result names */
function tocEntries(lines: string[], said: string): string {
  const range = /L(\d+)-(\d+)/.exec(said);
  if (!range) return '';
  const titles = lines
    .slice(Number(range[1]) - 1, Number(range[2]))
    .map((line) => /^\s*[-*+] \[(.*)\]\(/.exec(line)?.[1])
    .filter(Boolean)
    .join('; ');
  return titles.length > 200 ? `entries: ${titles.slice(0, 200)}...` : `entries: ${titles}`;
}

/** All lines a rename touched, and that no link still names the old anchor */
function renameEcho(before: string[], after: string[], said: string): string {
  const clean = /\([1-9]\d* links updated\)/.test(said) && !/remain|now names/.test(said);
  const rows = changedLines(before, after);
  return clean ? `${rows}\nno links to the old anchor remain` : rows;
}

/** Appends the changed text, so that nobody has to read it back */
function appendEcho(result: unknown, operation: unknown, before: string, documentId: string): void {
  const first = (result as ToolResult)?.content?.find((c) => c.type === 'text');
  if (typeof first?.text !== 'string' || NO_ECHO.test(String(operation))) return;
  if (SHOWN.test(first.text)) return;
  const [old, lines] = [linesOf(before), linesOf(textAtCurrentRev(documentId))];
  const echo =
    operation === 'update_toc'
      ? tocEntries(lines, first.text)
      : operation === 'rename'
        ? renameEcho(old, lines, first.text)
        : echoChange(old, lines, hunks(old, lines));
  if (echo) first.text += `\n${echo}`;
}

function appendFooter(result: unknown, footer: string): unknown {
  const first = (result as ToolResult)?.content?.find((c) => c.type === 'text');
  if (first && typeof first.text === 'string') {
    first.text += `\n${footer}`;
  }
  return result;
}

/** set_content says itself how to write what it took out of auto-save */
const saysUnsaved = (result: unknown, documentId: string): boolean =>
  Boolean(
    (result as ToolResult)?.content?.some(
      (c) =>
        c.text?.startsWith(`Set content of "${documentId}"`) && c.text.includes('not auto-saved')
    )
  );

/** Checks `expect`; returns whether the call targets an existing document */
function checkPreconditions(documentId: unknown, expect: Expect | undefined): boolean {
  const tracked = documentExists(documentId);
  if (expect && !tracked) throw new UserError('expect requires an existing documentId');
  if (tracked && expect) checkExpectations(documentId, expect);
  return tracked;
}

/** Identifies the document state; the hash also catches a document deleted and recreated */
const documentState = (documentId: string): string | null =>
  documentExists(documentId)
    ? `${tiptapClient.getRevision(documentId)}:${tiptapClient.getContentHash(documentId)}`
    : null;

interface Lock {
  release: () => void;
}

/** Asks the user; other calls run meanwhile, so an answer about an outdated document is void */
async function confirmUnchanged(
  documentId: string,
  confirmation: Confirmation,
  refresh: () => void,
  lock: Lock
): Promise<void> {
  const asked = documentState(documentId);
  lock.release();
  try {
    await confirmWithUser(confirmation);
  } finally {
    lock.release = await acquireLock();
  }
  refresh();
  if (documentState(documentId) === asked) return;
  confirmation.onRefused();
  throw new UserError('document changed while waiting for confirmation');
}

function crossDocTarget(args: Record<string, unknown>, documentId: string): string | null {
  const to = args.toDocumentId;
  return typeof to === 'string' && to !== documentId && documentExists(to) ? to : null;
}

const ID_KEYS = ['documentId', 'toDocumentId', 'sourceDocId', 'targetDocId', 'fromDocumentIds'];

/** Every document id a call names, including those of sequence steps */
function referencedIds(value: unknown, key = ''): string[] {
  if (typeof value === 'string') return ID_KEYS.includes(key) ? [value] : [];
  if (value === null || typeof value !== 'object') return [];
  return Object.entries(value).flatMap(([k, v]) =>
    referencedIds(v, Array.isArray(value) ? key : k)
  );
}

/**
 * Reloads changed bound files. Not for load_from_file and document.delete, which must work on unreadable ones,
 * nor for save_to_file onto the bound file, where the changed-on-disk guard refuses (or force wins).
 */
function refreshAll(args: Record<string, unknown>, notes: string[]): void {
  if (args.operation === 'load_from_file' || deletesDocument(args)) return;
  if (args.operation === 'save_to_file' && isBoundTarget(String(args.documentId), args.filePath)) {
    return;
  }
  for (const id of new Set(referencedIds(args))) {
    const note = documentExists(id) ? refreshFromDisk(id) : null;
    if (note) notes.push(note);
  }
}

/**
 * Remembers the documents a call names. `save` writes the bound ones; `rollback` undoes a failed
 * call if a bound file is involved, so that nothing of it is ever written.
 */
function autosaveScope(args: Record<string, unknown>) {
  // the immutable tree: O(1) to compare, unlike a content hash
  const tree = (id: string) => tiptapClient.getSnapshot(id);
  const open = [...new Set(referencedIds(args))].filter(documentExists).map((id) => ({
    id,
    bound: boundPath(id) !== undefined,
    before: tree(id),
    restore: [tiptapClient.captureState(id), captureFileState(id)]
  }));
  // re-read: load_from_file fills in a defaulted documentId while it runs
  const ids = () => [...new Set(referencedIds(args))].filter(documentExists);
  return {
    save: () => saveBound(ids().filter((id) => open.find((d) => d.id === id)?.before !== tree(id))),
    rollback: (): boolean => {
      // bound during the call: the file is the only state known to be saved
      const newlyBound = ids().filter(
        (id) => boundPath(id) && !open.some((d) => d.id === id && d.bound)
      );
      const changed = open.filter(
        (d) => !newlyBound.includes(d.id) && documentExists(d.id) && d.before !== tree(d.id)
      );
      if (!open.some((d) => d.bound) && newlyBound.length === 0) return false;
      changed.forEach((d) => d.restore.forEach((restore) => restore()));
      const discarded = newlyBound.filter((id) => {
        const edited = tree(id);
        discardUnsaved(id);
        return !edited.eq(tree(id)) && open.some((d) => d.id === id);
      });
      return changed.length + discarded.length > 0;
    }
  };
}

function appendNotes(result: unknown, notes: string[]): unknown {
  if (notes.length) (result as ToolResult)?.content?.push({ type: 'text', text: notes.join('\n') });
  return result;
}

function joinFooter(main: string | null, targetNote: string): string | null {
  if (!targetNote) return main;
  return main ? `${main.replace(/\]$/, '')}${targetNote}]` : `[${targetNote.slice(3)}]`;
}

/** Adds `expect` preconditions, user confirmation and a revision footer around a tool handler */
export function wrapHandler(
  handler: (args: never) => Promise<unknown>,
  confirmation?: ConfirmationFor
) {
  const run = async (
    rawArgs: Record<string, unknown>,
    notes: string[],
    rest: unknown[],
    lock: Lock,
    created: string[]
  ): Promise<unknown> => {
    const refresh = () => {
      const adapted = adaptArgs(rawArgs);
      notes.push(...openByPath(adapted, referencedIds(adapted)));
      createTargets(adaptArgs(rawArgs), created);
      // again: a second spelling of a file opened or created just now becomes its document id
      refreshAll(adaptArgs(rawArgs), notes);
    };
    refresh();
    // after the reload, which may change the file's line endings
    const { expect, ...args } = adaptArgs(rawArgs);
    const documentId = args.documentId as string;
    const tracked = checkPreconditions(documentId, expect as Expect);
    const pending = confirmation?.(args as never);
    if (pending) {
      await confirmUnchanged(documentId, pending, refresh, lock);
      checkPreconditions(documentId, expect as Expect);
    }
    const before = tracked ? tiptapClient.getRevision(documentId) : 0;
    const linesBefore = tracked ? tiptapClient.getLineCount(documentId) : 0;
    const textBefore = tracked ? textAtCurrentRev(documentId) : '';
    if (tracked) tiptapClient.beginChangeTracking(documentId);
    const footerFor = (id: string, span: Span | null) =>
      revisionFooter(id, textBefore, span, tiptapClient.getLineCount(id) - linesBefore);
    const finish = (): string | null => {
      if (!tracked) return null;
      const span = tiptapClient.endChangeTracking(documentId);
      const changed = documentExists(documentId) && tiptapClient.getRevision(documentId) !== before;
      if (!changed) return null;
      recordSnapshot(documentId, before, textBefore);
      textAtCurrentRev(documentId);
      return footerFor(documentId, span);
    };
    const target = crossDocTarget(args, documentId);
    const targetBefore = target
      ? { rev: tiptapClient.getRevision(target), text: textAtCurrentRev(target) }
      : null;
    const knownDocs = new Set(tiptapClient.listDocuments());
    const finishTarget = (): string => {
      if (!target || !targetBefore || !documentExists(target)) return '';
      const rev = tiptapClient.getRevision(target);
      if (rev === targetBefore.rev) return '';
      recordSnapshot(target, targetBefore.rev, targetBefore.text);
      textAtCurrentRev(target);
      return ` | target ${target} rev ${rev}`;
    };
    const snapshotNewDocs = () =>
      args.operation === 'split_by_heading' &&
      tiptapClient
        .listDocuments()
        .filter((id) => !knownDocs.has(id))
        .forEach((id) => {
          recordSnapshot(id, tiptapClient.getRevision(id), textAtCurrentRev(id));
        });
    const autosave = autosaveScope(args);
    const named = [...new Set(referencedIds(args))].filter(documentExists);
    // the immutable tree: comparing is free, a content hash costs the whole document per call
    const treeOf = (id: string) => (documentExists(id) ? tiptapClient.getSnapshot(id) : null);
    const treesBefore = named.map(treeOf);
    // what no file holds: said for every document named or made; after a failure, only for changes
    const noteOffDisk = (failed: boolean, said?: unknown): void => {
      const made = tiptapClient.listDocuments().filter((id) => !knownDocs.has(id));
      for (const id of new Set([...referencedIds(args), ...made])) {
        if (!documentExists(id) || created.includes(id) || saysUnsaved(said, id)) continue;
        const i = named.indexOf(id);
        const changed = i >= 0 && treeOf(id) !== treesBefore[i];
        const note = failed && !changed && !made.includes(id) ? null : offDiskNote(id, changed);
        if (note) notes.push(note);
      }
    };
    let result: unknown;
    try {
      result = await (handler as (...a: unknown[]) => Promise<unknown>)(args, ...rest);
      autosave.save();
    } catch (error) {
      snapshotNewDocs();
      const rolledBack = autosave.rollback();
      const edited = finish();
      // an edit footer after a rollback would read as if something had changed
      const undone =
        edited !== null &&
        (rolledBack || error instanceof RolledBackError) &&
        textAtCurrentRev(documentId) === textBefore;
      // the steps before the failing one may have stayed, in memory only
      if (!rolledBack && !undone) noteOffDisk(true);
      const main = undone
        ? `[rolled back; text unchanged; rev ${tiptapClient.getRevision(documentId)}]`
        : edited;
      const footer = joinFooter(main, finishTarget());
      if (!footer && !rolledBack) throw error;
      const message = error instanceof Error ? error.message : String(error);
      const lines = [
        message,
        rolledBack && '[call failed: changes rolled back, not auto-saved]',
        footer
      ];
      throw new UserError(lines.filter(Boolean).join('\n'));
    }
    snapshotNewDocs();
    // the save says itself what it wrote, and settleCreated reports the targets it made
    if (args.operation !== 'save_to_file') noteOffDisk(false, result);
    const edited = finish();
    if (edited) appendEcho(result, args.operation, textBefore, documentId);
    const footer = joinFooter(edited, finishTarget());
    return footer ? appendFooter(result, footer) : result;
  };

  return async (rawArgs: Record<string, unknown>, ...rest: unknown[]): Promise<unknown> => {
    const notes: string[] = [];
    const lock: Lock = { release: await acquireLock() };
    const created: string[] = [];
    try {
      const result = await run(rawArgs ?? {}, notes, rest, lock, created);
      notes.push(...settleCreated(created));
      return appendNotes(result, notes);
    } catch (error) {
      // a failed call writes no new file; what is kept in memory for one is still reported
      notes.push(...settleCreated(created));
      if (!notes.length) throw error;
      const message = error instanceof Error ? error.message : String(error);
      throw new UserError([message, ...notes].join('\n'));
    } finally {
      lock.release();
    }
  };
}

// Central tool registry - grouped tools for better AI discoverability
export const toolRegistry: Record<string, ToolDefinition> = Object.fromEntries(
  tiptapGroupedTools.map((tool) => [tool.name, tool])
);

type CallArgs = Record<string, unknown>;

/** The params the call could have had: those of its operation, or all of them if it names none */
function acceptedParams(tool: ToolDefinition, args: CallArgs): string[] {
  const shape = tool.inputSchema instanceof z.ZodObject ? tool.inputSchema.shape : {};
  const table = (tool as { params?: ParamTable }).params;
  const operation = args.operation;
  const known = shape.operation?.options?.includes(operation);
  if (!table || !known) return [...Object.keys(shape), 'expect'];
  const own = [table.required, table.optional].flatMap((t) => t[operation as string] ?? []);
  return [...new Set([...own, 'documentId', 'operation', 'expect'])];
}

/**
 * The MCP server would answer a schema violation in a format of its own, before any code of ours
 * runs. So the schema accepts the arguments here and the failure is thrown by the call.
 */
function deferSchemaErrors(tool: ToolDefinition) {
  const schema = withExpectSchema(tool.inputSchema);
  const problems = new WeakMap<object, string>();
  const standard = schema['~standard'];
  const validate = (value: unknown) => {
    const named = canonicalArgs(tool.name, value ?? {});
    const parsed = schema.safeParse(named);
    if (parsed.success) return { value: parsed.data };
    const args = { ...(named as CallArgs) };
    const issues = parsed.error.issues
      .map((i) => `${i.path.join('.') || 'arguments'}: ${i.message}`)
      .join('; ');
    const accepted = acceptedParams(tool, args).join(', ');
    const unknown = parsed.error.issues.some((i) => i.path.join('.') === 'operation');
    const hint =
      unknown && typeof args.operation === 'string'
        ? `; ${operationHint(tool.name, args.operation)}`
        : '';
    problems.set(args, `${issues} (accepts: ${accepted})${hint}; nothing applied`);
    return { value: args };
  };
  Object.defineProperty(schema, '~standard', { value: { ...standard, validate } });
  return { schema, problems };
}

/** A registered tool: its schema and a handler whose every failure reads the same */
export function serverTool(name: string, tool: ToolDefinition) {
  const { schema, problems } = deferSchemaErrors(tool);
  const handle = wrapHandler(tool.handler, tool.confirmation);
  const execute = async (args: CallArgs, ...rest: unknown[]): Promise<unknown> => {
    try {
      const problem = args && problems.get(args);
      if (problem) throw new UserError(problem);
      return await handle(args, ...rest);
    } catch (error) {
      throw new UserError(toolError(callName(name, args?.operation), error));
    }
  };
  return { schema, execute };
}

// Helper to register tools with MCP server
export function registerTools(server: FastMCP): void {
  Object.entries(toolRegistry).forEach(([name, tool]) => {
    const { schema, execute } = serverTool(name, tool);
    server.addTool({
      name,
      description: tool.description,
      parameters: schema,
      ...(tool.meta && { _meta: tool.meta }),
      // Conservative hints: every group contains at least one mutating operation.
      annotations: {
        title: name,
        readOnlyHint: false,
        destructiveHint: true,
        idempotentHint: false,
        openWorldHint: false,
        ...tool.annotations
      },
      execute: execute as unknown as ExecuteHandler
    });
  });

  log.info(`Registered ${Object.keys(toolRegistry).length} grouped tools`);
}
