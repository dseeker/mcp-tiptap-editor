/**
 * Document Tool Group - File I/O and document lifecycle
 * Operations: load_from_file, list_files, save_to_file, get_content, get_info, list, delete, compute_diff, apply_patch
 */

import { assertReadLines } from '../tiptap/coords.js';
import path from 'path';
import { createHash } from 'crypto';
import { accessSync, constants, existsSync, statSync, readFileSync, rmSync } from 'fs';
import { z } from 'zod';
import { errorMessage } from '../utils/error-message.js';
import { UserError } from 'fastmcp';
import { tiptapClient, onDocumentLifecycle } from '../tiptap/client.js';
import { clearCheckpoints, compactDiff } from './history.js';
import { clearRevHistory, findSnapshotText, recordSnapshot } from './rev-history.js';
import { findHeadingIndex } from './headings.js';
import { windowLine } from './listing.js';
import { checkParams, type ParamTable, type RequiredParams } from './validate.js';
import {
  assertWritableTarget,
  fileHint,
  hasAllowedExtension,
  listTextFiles,
  readFileCapped,
  resolveSafePath,
  writeFileNoFollow
} from '../utils/safe-path.js';

interface FileRecord {
  path: string;
  mtimeMs: number;
  size: number;
  sha1: string;
}
/** What each document last read from or wrote to disk: documentId -> real path -> record */
const recordsByDoc = new Map<string, Map<string, FileRecord>>();
/** Auto-save: the file each file-bound document is written through to */
const boundByDoc = new Map<string, string>();
/** Documents whose bound file disappeared: documentId -> that path, bound again when it is back */
const detachedByDoc = new Map<string, string>();
/** The file each document was loaded from */
const sourceByDoc = new Map<string, { path: string; name: string }>();
onDocumentLifecycle((_event, documentId) => {
  recordsByDoc.delete(documentId);
  sourceByDoc.delete(documentId);
  boundByDoc.delete(documentId);
  detachedByDoc.delete(documentId);
});

function fingerprint(safePath: string): FileRecord {
  const stat = statSync(safePath);
  const sha1 = createHash('sha1').update(readFileSync(safePath)).digest('hex');
  return { path: safePath, mtimeMs: stat.mtimeMs, size: stat.size, sha1 };
}

function recordFile(documentId: string, safePath: string): void {
  const records = recordsByDoc.get(documentId) ?? new Map<string, FileRecord>();
  records.set(safePath, fingerprint(safePath));
  recordsByDoc.set(documentId, records);
}

/** `name` is the other id the document answers to: the file name, for an explicit load only */
function recordSource(documentId: string, filePath: string, name: string): void {
  const safePath = resolveSafePath(filePath);
  sourceByDoc.set(documentId, { path: safePath, name });
  recordFile(documentId, safePath);
}

/** A defaulted id must not silently replace a document that came from somewhere else */
function assertIdFree(documentId: string, filePath: string): void {
  if (!tiptapClient.listDocuments().includes(documentId)) return;
  if (sourceByDoc.get(documentId)?.path === resolveSafePath(filePath)) return;
  throw new UserError(
    `Document "${documentId}" is already open from another source; pass a different documentId`
  );
}

/** The document that already holds this file, under whatever spelling it was opened */
function holderOf(realPath: string): string | undefined {
  return (
    [...sourceByDoc].find(([, source]) => source.path === realPath)?.[0] ??
    [...boundByDoc].find(([, bound]) => bound === realPath)?.[0]
  );
}

/** The existing file a path-like id names; throws where load_from_file would refuse the path */
function fileAt(id: string): string | null {
  if (!hasAllowedExtension(id)) return null;
  const safePath = resolveSafePath(id);
  // the resolved target too: a symlink must not lead an implicit open past the allowlist
  return hasAllowedExtension(safePath) && existsSync(safePath) ? safePath : null;
}

/**
 * The id itself if open; for a path, the document holding that file (else, for an existing file, the
 * path, which openByPath opens); else the one document loaded from a file of that name.
 */
function resolveDocumentId(id: string): string {
  if (tiptapClient.listDocuments().includes(id)) return id;
  const named = [...sourceByDoc].filter(([, source]) => source.name === id);
  const alias = named.length === 1 ? named[0][0] : null;
  let file: string | null;
  let holder: string | undefined;
  try {
    file = fileAt(id);
    // also for a file that is only about to be created, or that disappeared
    if (hasAllowedExtension(id)) holder = holderOf(file ?? resolveSafePath(id));
  } catch (error) {
    if (alias) return alias;
    throw new UserError(errorMessage(error));
  }
  if (holder) return holder;
  if (!file) return alias ?? id;
  if (named.length > 0) {
    const ids = named.map(([documentId]) => `"${documentId}"`).join(', ');
    throw new UserError(
      `"${id}" is also the file name of ${ids}, loaded from another path; pass that id or "./${id}"`
    );
  }
  return id;
}

type ToolArgs = Record<string, unknown>;
const ID_PARAMS = ['documentId', 'toDocumentId', 'sourceDocId', 'targetDocId'];
const NAMES_NEW_DOCUMENT = ['create', 'load_from_file'];

function namesNewDocument(args: ToolArgs): boolean {
  const steps = Array.isArray(args.operations) ? (args.operations as ToolArgs[]) : [];
  return [args, ...steps].some((s) => NAMES_NEW_DOCUMENT.includes(s?.operation as string));
}

function mapStrings(value: unknown, map: (text: string, key: string) => string, key = ''): unknown {
  if (typeof value === 'string') return map(value, key);
  if (Array.isArray(value)) return value.map((item) => mapStrings(item, map, key));
  if (value === null || typeof value !== 'object') return value;
  return Object.fromEntries(
    Object.entries(value).map(([k, item]) => [k, mapStrings(item, map, k)])
  );
}

/**
 * Tool-boundary argument fixes: file names used as document ids become the id, and CRLF input for a
 * CRLF file becomes LF (saving restores CRLF, so it would otherwise turn into \r\r\n).
 */
export function adaptArgs(args: ToolArgs): ToolArgs {
  const keepIds = namesNewDocument(args);
  const withIds = mapStrings(args, (text, key) => {
    if (keepIds) return text;
    const isId = ID_PARAMS.includes(key) || key === 'fromDocumentIds';
    return isId ? resolveDocumentId(text) : text;
  }) as ToolArgs;
  if (!encodingByDoc.get(withIds.documentId as string)?.crlf) return withIds;
  return mapStrings(withIds, (text) => text.replace(/\r\n/g, '\n')) as ToolArgs;
}

/** On-disk encoding details stripped at load and restored at save, so files round-trip byte-exact */
interface FileEncoding {
  bom: boolean;
  crlf: boolean;
}
const encodingByDoc = new Map<string, FileEncoding>();
onDocumentLifecycle((_event, documentId) => encodingByDoc.delete(documentId));

/** Returns a rollback for what the maps above know about a document's file */
export function captureFileState(documentId: string): () => void {
  const maps: Array<Map<string, unknown>> = [
    encodingByDoc,
    sourceByDoc,
    recordsByDoc,
    boundByDoc,
    detachedByDoc
  ];
  const records = recordsByDoc.get(documentId);
  const values = [
    encodingByDoc.get(documentId),
    sourceByDoc.get(documentId),
    records && new Map(records),
    boundByDoc.get(documentId),
    detachedByDoc.get(documentId)
  ];
  return () =>
    maps.forEach((map, i) => {
      if (values[i] === undefined) map.delete(documentId);
      else map.set(documentId, values[i]);
    });
}

/** Strip a UTF-8 BOM and, when every line break is CRLF, normalize to LF (mixed EOLs stay as-is). */
export function decodeFileText(raw: string): { text: string; encoding: FileEncoding } {
  const bom = raw.startsWith('\uFEFF');
  const body = bom ? raw.slice(1) : raw;
  const lf = (body.match(/\n/g) ?? []).length;
  const crlf = lf > 0 && !body.includes('\r\r\n') && (body.match(/\r\n/g) ?? []).length === lf;
  return { text: crlf ? body.replace(/\r\n/g, '\n') : body, encoding: { bom, crlf } };
}

export function encodeFileText(text: string, encoding: FileEncoding): string {
  // a line moved in from a mixed file may still end in \r
  const body = encoding.crlf ? text.replace(/\r?\n/g, '\r\n') : text;
  return encoding.bom ? '\uFEFF' + body : body;
}

/** Compares with this document's own record; without one, with what any other document saw */
function assertUnchangedOnDisk(documentId: string, safePath: string): void {
  const own = recordsByDoc.get(documentId)?.get(safePath);
  const others = [...recordsByDoc.values()].flatMap((records) => records.get(safePath) ?? []);
  const known = own ? [own] : others;
  if (known.length === 0) return;
  let current: FileRecord;
  try {
    current = fingerprint(safePath);
  } catch {
    return; // file vanished: nothing to clobber
  }
  if (!known.some((r) => r.mtimeMs === current.mtimeMs && r.sha1 === current.sha1)) {
    throw new UserError('File changed on disk since load; pass force: true or reload');
  }
}

// Auto-save (write-through). wrapHandler drives it: refresh before a call, commit or roll back after.

let lockTail: Promise<void> = Promise.resolve();

/**
 * Waits for exclusive use of the documents and returns the release. Calls run concurrently, and a
 * rollback or save must never see another call's half-done edits.
 */
export function acquireLock(): Promise<() => void> {
  const previous = lockTail;
  let release!: () => void;
  lockTail = new Promise<void>((resolve) => (release = resolve));
  return previous.then(() => release);
}

export const autosaveEnabled = (): boolean =>
  process.env.TIPTAP_AUTOSAVE?.trim().toLowerCase() !== 'off';

export const boundPath = (documentId: string): string | undefined =>
  autosaveEnabled() ? boundByDoc.get(documentId) : undefined;

/** Whether `filePath` is the file that `documentId` is auto-saved to */
export function isBoundTarget(documentId: string, filePath: unknown): boolean {
  const bound = boundPath(documentId);
  return bound !== undefined && typeof filePath === 'string' && resolveSafePath(filePath) === bound;
}

/** Binds the document, or returns why its file cannot be written */
function bindFile(documentId: string, safePath: string): string | null {
  detachedByDoc.delete(documentId);
  try {
    assertWritableTarget(safePath);
    accessSync(safePath, constants.W_OK);
  } catch (error) {
    boundByDoc.delete(documentId);
    return errorMessage(error);
  }
  boundByDoc.set(documentId, safePath);
  return null;
}

/** Stats the file; reads it only when mtime or size differ. Null if its content is still ours */
function externalContent(documentId: string, safePath: string): string | null {
  const record = recordsByDoc.get(documentId)!.get(safePath)!;
  const stat = statSync(safePath);
  if (stat.mtimeMs === record.mtimeMs && stat.size === record.size) return null;
  const content = readFileCapped(resolveSafePath(safePath));
  if (createHash('sha1').update(content).digest('hex') !== record.sha1) return content;
  recordFile(documentId, safePath); // touched only
  return null;
}

function reloadFrom(documentId: string, safePath: string, raw: string): void {
  const { text, encoding } = decodeFileText(raw);
  // so `changes` can still diff against the rev the caller saw last
  const rev = tiptapClient.getRevision(documentId);
  recordSnapshot(documentId, rev, tiptapClient.getContent(documentId, 'text'));
  tiptapClient.reloadDocument(documentId, text);
  encodingByDoc.set(documentId, encoding);
  recordFile(documentId, safePath);
}

/** Reload notes from resource reads, which the next tool call still has to report */
const unreported = new Map<string, string>();
onDocumentLifecycle((_event, documentId) => unreported.delete(documentId));

export function refreshForResource(documentId: string): void {
  const note = refreshFromDisk(documentId);
  if (note) unreported.set(documentId, note);
}

/** Picks up external changes to a bound file; returns what to tell the caller, or null */
export function refreshFromDisk(documentId: string): string | null {
  const earlier = unreported.get(documentId) ?? null;
  unreported.delete(documentId);
  return reloadIfChanged(documentId) ?? earlier;
}

const cannotReload = (documentId: string, safePath: string, error: unknown): UserError =>
  new UserError(
    `"${documentId}": ${safePath} changed on disk and cannot be reloaded (${errorMessage(error)}); nothing applied`
  );

/** Takes a file that is back from disk, so that no call applies to the outdated text in memory */
function reattach(documentId: string, safePath: string): string | null {
  if (!existsSync(safePath)) return null;
  try {
    reloadFrom(documentId, safePath, readFileCapped(resolveSafePath(safePath)));
  } catch (error) {
    throw cannotReload(documentId, safePath, error);
  }
  const unbound = bindFile(documentId, safePath);
  return `[reloaded "${documentId}": ${safePath} is back${saveNote(unbound)}; edits made while it was missing are discarded; undo history reset; check line numbers]`;
}

/** Whether plain text would drop something: marks, or nodes other than paragraphs */
function hasMarkup(node: { type?: string; marks?: unknown[]; content?: unknown[] }): boolean {
  if (!['doc', 'paragraph', 'text'].includes(String(node.type)) || node.marks?.length) return true;
  return (node.content ?? []).some((child) => hasMarkup(child as typeof node));
}

/** Whether some file holds the whole document, as far as the server has read or written it */
function isOnDisk(documentId: string): boolean {
  const records = recordsByDoc.get(documentId);
  if (!records) return false;
  const saved = new Set([...records.values()].map((record) => record.sha1));
  const holds = (content: unknown) =>
    saved.has(createHash('sha1').update(String(content)).digest('hex'));
  const json = tiptapClient.getContent(documentId, 'json') as object;
  // plain text holds all of a document only if it has no markup
  if (!hasMarkup(json)) {
    const text = tiptapClient.getContent(documentId, 'text');
    const encoding = encodingByDoc.get(documentId);
    if (holds(encoding ? encodeFileText(text, encoding) : text)) return true;
  }
  // an html or json export holds it either way
  return holds(tiptapClient.getContent(documentId, 'html')) || holds(JSON.stringify(json, null, 2));
}

/**
 * The save_to_file params for a document. It must be safe to send as it is: no plain text over a file
 * for a document with markup, and no overwrite of a file that the document did not read or write.
 */
function saveHint(documentId: string): string {
  if (hasMarkup(tiptapClient.getContent(documentId, 'json') as object)) {
    return 'save_to_file with format "html" and a new filePath keeps its markup (format "text" drops it)';
  }
  const source = sourceByDoc.get(documentId)?.path;
  const named = hasAllowedExtension(documentId) ? documentId : `${documentId}.md`;
  const inside = source && path.relative(process.cwd(), source);
  const filePath = inside === undefined ? named : inside.startsWith('..') ? source! : inside;
  const params = `filePath: ${JSON.stringify(filePath)}`;
  // a loaded file may have an extension that save_to_file refuses
  if (!hasAllowedExtension(filePath))
    return 'save_to_file with a new .md or .txt filePath writes it';
  if (!existsSync(path.resolve(filePath))) return `save_to_file {${params}} writes it`;
  return source && recordsByDoc.get(documentId)?.has(source)
    ? `save_to_file {${params}, overwrite: true} writes it`
    : 'save_to_file with a new filePath writes it';
}

/**
 * What a successful call has to say about a document whose text no file holds: one that is not
 * auto-saved and was never saved, or has changed since.
 */
export function offDiskNote(documentId: string, changed: boolean): string | null {
  if (boundPath(documentId)) return null;
  const missing = autosaveEnabled() ? detachedByDoc.get(documentId) : undefined;
  if (missing) {
    return changed
      ? `[not saved: ${missing} is still missing; "${documentId}" is changed in memory only (save_to_file writes it)]`
      : `[not on disk: ${missing} is missing; save_to_file writes "${documentId}" again]`;
  }
  if (isOnDisk(documentId)) return null;
  const why = autosaveEnabled() ? 'has no auto-saved file' : 'is not auto-saved (auto-save is off)';
  return `[not on disk: "${documentId}" ${why}; ${saveHint(documentId)}]`;
}

function reloadIfChanged(documentId: string): string | null {
  const detached = autosaveEnabled() ? detachedByDoc.get(documentId) : undefined;
  if (detached) return reattach(documentId, detached);
  const safePath = boundPath(documentId);
  // no record: a file this call is about to create
  if (!safePath || !recordsByDoc.get(documentId)?.has(safePath)) return null;
  try {
    const content = externalContent(documentId, safePath);
    if (content === null) return null;
    reloadFrom(documentId, safePath, content);
    return `[reloaded "${documentId}": ${safePath} changed on disk; undo history reset; check line numbers]`;
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === 'ENOENT') {
      boundByDoc.delete(documentId);
      detachedByDoc.set(documentId, safePath);
      return `[${safePath} no longer exists; "${documentId}" is no longer auto-saved (save_to_file writes it again)]`;
    }
    throw cannotReload(documentId, safePath, error);
  }
}

interface PendingSave {
  documentId: string;
  path: string;
  content: string;
  /** null: the file does not exist yet */
  previous: string | null;
}

/** What has to be written for this document, or null; throws rather than clobber an external change */
function pendingSave(documentId: string): PendingSave | null {
  const safePath = boundPath(documentId);
  if (!safePath) return null;
  const text = tiptapClient.getContent(documentId, 'text');
  const encoding = encodingByDoc.get(documentId);
  const content = encoding ? encodeFileText(text, encoding) : text;
  const record = recordsByDoc.get(documentId)?.get(safePath);
  if (!record) return { documentId, path: safePath, content, previous: null };
  if (createHash('sha1').update(content).digest('hex') === record.sha1) return null;
  let previous: string;
  try {
    if (externalContent(documentId, safePath) !== null) throw new Error('it changed on disk');
    previous = readFileCapped(resolveSafePath(safePath));
  } catch (error) {
    throw new Error(`${safePath}: ${errorMessage(error)}`);
  }
  return { documentId, path: safePath, content, previous };
}

/** Two documents bound to one file would overwrite each other's edits */
function assertOneSavePerFile(pending: PendingSave[]): void {
  for (const save of pending) {
    const other = pending.find((p) => p.path === save.path && p.content !== save.content);
    if (other) {
      throw new Error(
        `"${save.documentId}" and "${other.documentId}" are both bound to ${save.path}`
      );
    }
  }
}

/** One atomic write per changed bound document; all or none */
export function saveBound(documentIds: string[]): void {
  const written: PendingSave[] = [];
  try {
    const pending = documentIds.map(pendingSave).filter((p): p is PendingSave => p !== null);
    assertOneSavePerFile(pending);
    for (const save of pending) {
      saveFileContent(save.path, save.content, save.previous !== null);
      written.push(save);
      recordFile(save.documentId, save.path);
    }
  } catch (error) {
    for (const save of written) {
      if (save.previous === null) {
        rmSync(save.path, { force: true });
        recordsByDoc.get(save.documentId)?.delete(save.path);
      } else {
        saveFileContent(save.path, save.previous, true);
        recordFile(save.documentId, save.path);
      }
    }
    throw new UserError(`Auto-save failed, nothing changed: ${errorMessage(error)}`);
  }
}

/** Drops unsaved edits of a document that was bound during a failed call */
export function discardUnsaved(documentId: string): void {
  const safePath = boundPath(documentId);
  if (safePath) reloadFrom(documentId, safePath, readFileCapped(resolveSafePath(safePath)));
}

const DEFAULT_READ_TOKENS = 2000;
const estimateTokens = (text: string): number => Math.ceil(text.length / 4);

function readWindow(
  documentId: string,
  opts: {
    startLine?: number;
    endLine?: number;
    heading?: string;
    maxTokens?: number;
    cursor?: number;
  }
) {
  const lines = (tiptapClient.getContent(documentId, 'text') as string).split('\n');
  let start = opts.cursor ?? opts.startLine ?? 1;
  let end = opts.endLine ?? lines.length;
  let offset = 0; // heading reads use section-relative cursors
  if (opts.heading !== undefined) {
    const range = headingRange(documentId, opts.heading, lines.length);
    offset = range.start - 1;
    start = offset + (opts.cursor ?? opts.startLine ?? 1);
    // endLine counts from the heading too, and stops at the end of the section
    end = Math.min(range.end, offset + (opts.endLine ?? range.end));
    if (start > range.end) return textResult(`[end of section]\n${revTag(documentId)}`);
  }
  assertReadLines(start, end);
  if (end < start || start > lines.length) {
    throw new UserError(`Invalid range: ${start}-${end} (document has ${lines.length} lines)`);
  }
  end = Math.min(end, lines.length);
  const budget = opts.maxTokens ?? DEFAULT_READ_TOKENS;
  const out: string[] = [];
  let used = 0;
  for (let n = start; n <= end; n++) {
    const row = `L${n}: ${windowLine(lines[n - 1], n, budget * 4)}`;
    used += estimateTokens(row + '\n');
    if (used > budget && out.length > 0) {
      out.push(`[truncated; next cursor=${n - offset}]`);
      break;
    }
    out.push(row);
  }
  return textResult([...out, revTag(documentId)].join('\n'));
}

const revTag = (documentId: string) => `[rev ${tiptapClient.getRevision(documentId)}]`;

function headingRange(documentId: string, heading: string, totalLines: number) {
  const toc = tiptapClient.getTableOfContents(documentId);
  // 2.2.0 read a title that itself holds '>'; with a chain of the same name, say so
  const index = findHeadingIndex(toc, heading, { literalToo: true });
  const next = toc.slice(index + 1).find((h) => h.level <= toc[index].level);
  return { start: toc[index].line, end: next ? next.line - 1 : totalLines };
}

function loadFileContent(filePath: string): string {
  try {
    return readFileCapped(resolveSafePath(filePath));
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === 'ENOENT') {
      throw new Error(`File "${filePath}" not found.${fileHint()}`);
    }
    throw error;
  }
}

/** Reads the file into the document and binds it; returns why it cannot be auto-saved, or null */
function openFile(
  documentId: string,
  filePath: string,
  name = path.basename(filePath)
): string | null {
  const { text, encoding } = decodeFileText(loadFileContent(filePath));
  const safePath = resolveSafePath(filePath);
  const previousFile = boundByDoc.get(documentId) ?? sourceByDoc.get(documentId)?.path ?? null;
  // checkpoints of another file must not be revertible into (and saved to) this one
  if (previousFile !== safePath) {
    clearCheckpoints(documentId);
    clearRevHistory(documentId);
  }
  // New docs start with the file text so undo cannot revert past the load
  if (tiptapClient.listDocuments().includes(documentId)) {
    // auto-save: an undo past the load would write the old text into this file
    if (autosaveEnabled()) tiptapClient.reloadDocument(documentId, text);
    else tiptapClient.setContent(documentId, text, 'text');
    tiptapClient.resetBaseline(documentId);
  } else {
    tiptapClient.createDocument(documentId, text);
  }
  encodingByDoc.set(documentId, encoding);
  recordSource(documentId, filePath, name);
  detachedByDoc.delete(documentId);
  return autosaveEnabled() ? bindFile(documentId, safePath) : null;
}

const saveNote = (unbound: string | null): string => {
  if (unbound) return `; not auto-saved: ${unbound}`;
  return autosaveEnabled() ? '; auto-saved after each edit' : '';
};

/** These name a new document, or one that is about to go: never read a file for them */
const NEVER_OPENS = ['create', 'load_from_file'];

/** document.delete, as opposed to section.delete, which has a path and edits the file */
export const deletesDocument = (args: ToolArgs): boolean =>
  args.operation === 'delete' && args.path === undefined;

/** Opens the files that a call names by path and no document holds yet; returns what to report */
export function openByPath(args: ToolArgs, ids: string[]): string[] {
  if (NEVER_OPENS.includes(args.operation as string)) return [];
  if (deletesDocument(args) || namesNewDocument(args)) return [];
  const notes: string[] = [];
  for (const id of new Set(ids)) {
    if (tiptapClient.listDocuments().includes(id)) continue;
    const file = fileAt(id);
    // another spelling of a file opened just before
    if (!file || holderOf(file)) continue;
    try {
      notes.push(`[opened "${id}"${saveNote(openFile(id, id, id))}]`);
    } catch (error) {
      throw new UserError(`Cannot open "${id}": ${errorMessage(error)}`);
    }
  }
  return notes;
}

/** A missing file that may be created: a path inside the roots with an allowed extension */
function creatablePath(id: string): string | null {
  if (!hasAllowedExtension(id)) return null;
  const safePath = resolveSafePath(id);
  if (!hasAllowedExtension(safePath) || existsSync(safePath)) return null;
  if (!existsSync(path.dirname(safePath))) {
    throw new UserError(`Cannot create "${id}": its directory does not exist`);
  }
  return safePath;
}

/**
 * Opens an empty document for each `toDocumentId` that names a missing file, and adds its id to
 * `created` at once, so that a later target that throws leaves nothing behind.
 * The file is written only by the save of a successful call; settleCreated drops the rest.
 */
export function createTargets(args: ToolArgs, created: string[]): void {
  if (namesNewDocument(args)) return;
  const steps = Array.isArray(args.operations) ? (args.operations as ToolArgs[]) : [];
  const targets = [args, ...steps.map((s) => s?.params as ToolArgs | undefined)].map(
    (params) => params?.toDocumentId
  );
  for (const id of new Set(targets)) {
    if (typeof id !== 'string' || id === args.documentId) continue;
    const safePath = tiptapClient.listDocuments().includes(id) ? null : creatablePath(id);
    if (!safePath || holderOf(safePath)) continue;
    tiptapClient.createDocument(id, '');
    sourceByDoc.set(id, { path: safePath, name: id });
    if (autosaveEnabled()) boundByDoc.set(id, safePath);
    created.push(id);
  }
}

/**
 * After the call: keeps the new documents that got content (with auto-save: whose file was written)
 * and returns what to report about them.
 */
export function settleCreated(ids: string[]): string[] {
  return ids.flatMap((id) => {
    if (!tiptapClient.listDocuments().includes(id)) return [];
    const safePath = sourceByDoc.get(id)!.path;
    const kept = autosaveEnabled()
      ? existsSync(safePath)
      : tiptapClient.getContent(id, 'text') !== '';
    if (!kept) {
      tiptapClient.deleteDocument(id);
      return [];
    }
    return autosaveEnabled()
      ? [`[created file "${id}"${saveNote(null)}]`]
      : [`[created "${id}" in memory only; save_to_file writes it]`];
  });
}

/**
 * Writes new files and opens them as documents, all or none. They take over the byte order mark and
 * line endings of the file `like` was loaded from.
 */
export function createFiles(like: string, files: { id: string; text: string }[]): void {
  const open = new Set(tiptapClient.listDocuments());
  const targets = files.map(({ id, text }) => {
    const safePath = open.has(id) ? null : creatablePath(id);
    if (!safePath || holderOf(safePath)) {
      throw new UserError(`cannot create "${id}": it exists, or is not a text file name`);
    }
    return { id, text, safePath };
  });
  const encoding = encodingByDoc.get(like);
  const written: typeof targets = [];
  try {
    for (const target of targets) {
      const { id, text, safePath } = target;
      saveFileContent(safePath, encoding ? encodeFileText(text, encoding) : text, false);
      written.push(target);
      tiptapClient.createDocument(id, text);
      if (encoding) encodingByDoc.set(id, { ...encoding });
      sourceByDoc.set(id, { path: safePath, name: id });
      recordFile(id, safePath);
      if (autosaveEnabled()) boundByDoc.set(id, safePath);
    }
  } catch (error) {
    for (const { id, safePath } of written) {
      rmSync(safePath, { force: true });
      if (tiptapClient.listDocuments().includes(id)) tiptapClient.deleteDocument(id);
    }
    throw error;
  }
}

/** Whether saving would change nothing: the bound file already holds exactly this */
const alreadySaved = (documentId: string, safePath: string, content: string): boolean =>
  boundPath(documentId) === safePath && readFileCapped(safePath) === content;

/** load_from_file may omit documentId: the file name without extension is used. */
function defaultDocumentId(args: Args): boolean {
  const defaulted =
    args.operation === 'load_from_file' && args.documentId == null && Boolean(args.filePath);
  if (defaulted) args.documentId = path.parse(args.filePath).name;
  return defaulted;
}

function saveFileContent(filePath: string, content: string, overwrite: boolean): void {
  const safePath = resolveSafePath(filePath);
  try {
    writeFileNoFollow(safePath, content, overwrite);
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === 'EEXIST') {
      throw new Error('File exists; pass overwrite: true');
    }
    throw error;
  }
}

const textReply = (text: string) => ({ content: [{ type: 'text', text }] });

const REQUIRED: RequiredParams = {
  create: ['documentId'],
  set_content: ['documentId', 'content'],
  load_from_file: ['filePath'],
  save_to_file: ['documentId', 'filePath'],
  get_content: ['documentId'],
  get_info: ['documentId'],
  read: ['documentId'],
  list: [],
  delete: ['documentId'],
  changes: ['documentId', 'sinceRev'],
  compute_diff: ['sourceDocId', 'targetDocId'],
  apply_patch: ['documentId', 'patch']
};

function isExistingFile(id: string): boolean {
  try {
    return fileAt(id) !== null;
  } catch {
    return false; // outside the allowed roots
  }
}

function createDocumentOp(documentId: string, content: string, format: 'text' | 'html' | 'json') {
  if (tiptapClient.listDocuments().includes(documentId)) {
    throw new UserError(`Document "${documentId}" already exists`);
  }
  if (format === 'json') {
    throw new UserError('create supports format text or html; use set_content for json');
  }
  tiptapClient.createDocument(documentId, content, format);
  const note = isExistingFile(documentId)
    ? '; a file of this name exists: this is a separate scratch document, never saved to it'
    : '';
  return textResult(`Created document "${documentId}" ${revTag(documentId)}${note}`);
}

function setContentOp(documentId: string, content: string, format: 'text' | 'html' | 'json') {
  if (!tiptapClient.listDocuments().includes(documentId)) {
    throw new UserError(`Document "${documentId}" not found`);
  }
  const bound = format === 'text' ? undefined : boundPath(documentId);
  tiptapClient.setContent(documentId, content, format);
  tiptapClient.resetBaseline(documentId);
  // the text auto-save would strip the markup and links from the file
  if (bound) boundByDoc.delete(documentId);
  if (format !== 'text') detachedByDoc.delete(documentId);
  const note = bound
    ? `; not auto-saved any more: ${bound} is unchanged (save_to_file with format "${format}" and overwrite: true writes it)`
    : '';
  return textResult(`Set content of "${documentId}" (${format} format)${note}`);
}

function textResult(text: string) {
  return { content: [{ type: 'text', text }] };
}

const PARAMS: ParamTable = {
  required: REQUIRED,
  optional: {
    create: ['content', 'format'],
    set_content: ['format'],
    save_to_file: ['format', 'overwrite', 'force'],
    get_content: ['format'],
    // filePath: models repeat it from load_from_file; a read cannot harm
    read: ['startLine', 'endLine', 'heading', 'maxTokens', 'cursor', 'filePath'],
    apply_patch: ['dryRun']
  }
};

const inputSchema = z.object({
  documentId: z
    .string()
    .optional()
    .describe('file path or own id (load_from_file: default file name; not for list)'),
  operation: z.enum([
    'create',
    'set_content',
    'load_from_file',
    'list_files',
    'save_to_file',
    'get_content',
    'get_info',
    'read',
    'list',
    'delete',
    'changes',
    'compute_diff',
    'apply_patch'
  ]),

  // Operation-specific parameters (all optional)
  content: z.string().optional().describe('create/set_content'),
  filePath: z
    .string()
    .optional()
    .describe('load/save path, relative ok; inside TIPTAP_ALLOWED_ROOTS (default cwd)'),
  overwrite: z.boolean().optional().describe('save_to_file: replace existing file'),
  force: z.boolean().optional().describe('save_to_file: skip changed-on-disk check'),
  format: z
    .enum(['text', 'html', 'json'])
    .optional()
    .describe('text|html|json (create: text|html only)'),
  startLine: z.number().int().optional().describe('read: first line (1-based)'),
  endLine: z.number().int().optional().describe('read: last line (inclusive)'),
  heading: z.string().optional().describe('read: heading path; lines relative'),
  maxTokens: z.number().int().positive().optional().describe('read: token budget (default 2000)'),
  cursor: z.number().int().optional().describe('read: from truncated read'),
  sinceRev: z.number().int().optional().describe('changes: base revision'),
  sourceDocId: z.string().optional(),
  targetDocId: z.string().optional(),
  patch: z
    .union([
      z.string(),
      z
        .object({
          operations: z.array(
            z.union([
              z
                .object({ type: z.literal('insert'), line: z.number(), content: z.string() })
                .strict(),
              z.object({ type: z.literal('delete'), line: z.number() }).strict(),
              z
                .object({ type: z.literal('replace'), line: z.number(), content: z.string() })
                .strict()
            ])
          )
        })
        .strict()
    ])
    .optional()
    .describe('apply_patch: unified diff or {operations}'),
  dryRun: z.boolean().optional().describe('apply_patch: validate only')
});
type Args = Required<z.infer<typeof inputSchema>>; // required params are checked by checkParams at runtime

type HunkLine = { op: ' ' | '-' | '+'; text: string };
type Hunk = {
  hint: number;
  lines: HunkLine[];
  oldLines: string[];
  added: number;
  removed: number;
};
type Edit = { range: { from: Position; to: Position }; text: string };
type Position = { line: number; column: number };

function looksLikeUnifiedDiff(patch: string): boolean {
  return /^(@@|--- |diff )/.test(patch.trimStart());
}

const FILE_HEADER =
  /^(diff |index |--- |\+\+\+ |new file|deleted file|similarity|rename |old mode|new mode)/;
const HUNK_HEADER = /^@@ -(\d+)(?:,(\d+))? \+\d+(?:,(\d+))? @@/;

type ParsedHunk = Hunk & { oldLeft: number; newLeft: number };

function startHunk(header: RegExpExecArray): ParsedHunk {
  const count = (n: string | undefined) => (n === undefined ? 1 : Number(n));
  return {
    hint: Number(header[1]),
    lines: [],
    oldLines: [],
    added: 0,
    removed: 0,
    oldLeft: count(header[2]),
    newLeft: count(header[3])
  };
}

/** A line belongs to the hunk body unless it is a file header or the hunk's counts are used up */
function isBodyLine(line: string, hunk: ParsedHunk): boolean {
  if (line.startsWith('\\')) return false;
  const exhausted = hunk.oldLeft <= 0 && hunk.newLeft <= 0;
  if (exhausted) return /^[ +-]/.test(line) && !FILE_HEADER.test(line);
  return !line.startsWith('diff ');
}

function addBodyLine(hunk: ParsedHunk, line: string): void {
  const op = line[0] === '+' || line[0] === '-' ? line[0] : ' ';
  const text = line.slice(1);
  hunk.lines.push({ op, text });
  if (op !== '+') {
    hunk.oldLines.push(text);
    hunk.oldLeft--;
  }
  if (op !== '-') hunk.newLeft--;
  if (op === '+') hunk.added++;
  if (op === '-') hunk.removed++;
}

function parseUnifiedDiff(patch: string): Hunk[] {
  const lines = patch.replace(/\r\n/g, '\n').replace(/\n$/, '').split('\n');
  const hunks: ParsedHunk[] = [];
  let current: ParsedHunk | undefined;
  for (const line of lines) {
    const header = HUNK_HEADER.exec(line);
    if (!header && line.startsWith('@@')) {
      throw new Error(`bad hunk header "${line}"; use "@@ -a,b +c,d @@"`);
    }
    if (header) {
      current = startHunk(header);
      hunks.push(current);
    } else if (current && isBodyLine(line, current)) {
      addBodyLine(current, line);
    }
  }
  if (hunks.length === 0) throw new Error('no @@ hunks found in patch');
  return hunks;
}

function findMatches(doc: string[], old: string[], norm: (s: string) => string): number[] {
  const hits: number[] = [];
  for (let i = 0; i + old.length <= doc.length; i++) {
    if (old.every((l, k) => norm(doc[i + k]) === norm(l))) hits.push(i);
  }
  return hits;
}

/** 0-based start line of the hunk in doc, preferring exact then whitespace-trimmed, nearest to hint */
function locateHunk(doc: string[], hunk: Hunk, index: number): number {
  const hits = [(s: string) => s, (s: string) => s.trimEnd()]
    .map((norm) => findMatches(doc, hunk.oldLines, norm))
    .find((h) => h.length > 0);
  if (!hits) throw new Error(`hunk ${index + 1}: context not found in document`);
  const byDistance = hits
    .map((line) => ({ line, d: Math.abs(line + 1 - hunk.hint) }))
    .sort((a, b) => a.d - b.d);
  if (byDistance.length > 1 && byDistance[0].d === byDistance[1].d) {
    const where = byDistance.map((h) => h.line + 1).join(', ');
    throw new Error(`hunk ${index + 1}: context is ambiguous (matches at lines ${where})`);
  }
  return byDistance[0].line;
}

/** Number of real content lines: a trailing '' is the final newline, not a line */
function realLineCount(doc: string[]): number {
  return doc.length > 1 && doc[doc.length - 1] === '' ? doc.length - 1 : doc.length;
}

/** Doc line index a hunk starts at: matched by context, or by hint alone for context-less insertions */
function hunkStart(doc: string[], hunk: Hunk, index: number): number {
  if (hunk.oldLines.length > 0) return locateHunk(doc, hunk, index);
  return Math.min(Math.max(hunk.hint, 0), realLineCount(doc));
}

/** Exact edit for one run of removed/added lines starting at doc line `at` (0-based) */
function groupEdit(doc: string[], at: number, removeCount: number, added: string[]): Edit {
  const startOf = (n: number): Position => ({ line: n + 1, column: 1 });
  const endOf = (n: number): Position => ({ line: n + 1, column: doc[n].length + 1 });
  const last = at + removeCount - 1;
  if (removeCount > 0 && added.length > 0) {
    return { range: { from: startOf(at), to: endOf(last) }, text: added.join('\n') };
  }
  if (removeCount > 0) {
    if (at > 0) return { range: { from: endOf(at - 1), to: endOf(last) }, text: '' };
    const to = last + 1 < doc.length ? startOf(last + 1) : endOf(last);
    return { range: { from: startOf(0), to }, text: '' };
  }
  if (at > 0) {
    return { range: { from: endOf(at - 1), to: endOf(at - 1) }, text: '\n' + added.join('\n') };
  }
  return { range: { from: startOf(0), to: startOf(0) }, text: added.join('\n') + '\n' };
}

/** Edits touching only the changed lines; context lines stay as the document has them */
function hunkEdits(doc: string[], start: number, hunk: Hunk): Edit[] {
  const edits: Edit[] = [];
  let docIdx = start;
  let i = 0;
  while (i < hunk.lines.length) {
    if (hunk.lines[i].op === ' ') {
      docIdx++;
      i++;
      continue;
    }
    const removed: string[] = [];
    const added: string[] = [];
    for (; i < hunk.lines.length && hunk.lines[i].op !== ' '; i++) {
      (hunk.lines[i].op === '-' ? removed : added).push(hunk.lines[i].text);
    }
    edits.push(groupEdit(doc, docIdx, removed.length, added));
    docIdx += removed.length;
  }
  return edits;
}

function applyUnifiedDiff(documentId: string, patch: string, dryRun: boolean): string {
  const doc = (tiptapClient.getContent(documentId, 'text') as string).split('\n');
  const hunks = parseUnifiedDiff(patch);
  const edits = hunks.flatMap((hunk, i) => hunkEdits(doc, hunkStart(doc, hunk, i), hunk));
  const sum = (f: (h: Hunk) => number) => hunks.reduce((n, h) => n + f(h), 0);
  const added = sum((h) => h.added);
  const removed = sum((h) => h.removed);
  tiptapClient.replaceRanges(documentId, edits, dryRun);
  const summary = `${hunks.length} hunks (+${added} -${removed} lines)`;
  return dryRun ? `dry run ok: ${summary}` : `applied ${summary}`;
}

export const documentTool = {
  name: 'document',
  description: `Files open themselves on first use: no load call needed. Read, save; create: in-memory doc, not for drafting.
Loaded/saved files auto-save on edit, reload if changed (TIPTAP_AUTOSAVE=off).
load_from_file: max 5 MiB. list_files: .md/.mdx/.txt/.html/.json under allowed roots (list = open docs).
save_to_file: those extensions only (TIPTAP_ALLOWED_EXTENSIONS adds), never .git/.
read: "L<n>: text" window, best for large docs; page with cursor from "[truncated; next cursor=N]".
changes: sinceRev from [rev N] footer; docs up to 1 MiB.
apply_patch: unified diff (context match, atomic) or {operations}.`,

  inputSchema,
  params: PARAMS,

  handler: async (args: Args) => {
    const defaulted = defaultDocumentId(args);
    checkParams('document', args, PARAMS);
    try {
      const { documentId, operation } = args;

      switch (operation) {
        case 'create':
          return createDocumentOp(documentId, args.content ?? '', args.format ?? 'text');

        case 'set_content':
          return setContentOp(documentId, args.content, args.format ?? 'text');

        case 'load_from_file': {
          const { filePath } = args;

          if (defaulted) assertIdFree(documentId, filePath);
          const unbound = openFile(documentId, filePath);
          const info = tiptapClient.getDocumentInfo(documentId);

          return {
            content: [
              {
                type: 'text',
                text: `Loaded file "${filePath}" into "${documentId}": ${info.lineCount} lines, ${info.wordCount} words ${revTag(documentId)}${saveNote(unbound)}`
              }
            ]
          };
        }

        case 'list_files': {
          const files = listTextFiles();
          return textResult(
            files.length > 0 ? files.join('\n') : 'No files with an allowed extension found'
          );
        }

        case 'save_to_file': {
          const { filePath, format = 'text', overwrite = false, force = false } = args;

          const content = tiptapClient.getContent(documentId, format as 'text' | 'html' | 'json');
          const encoding = encodingByDoc.get(documentId);
          const contentStr =
            typeof content !== 'string'
              ? JSON.stringify(content, null, 2)
              : format === 'text' && encoding
                ? encodeFileText(content, encoding)
                : content;
          const safePath = resolveSafePath(filePath);
          assertWritableTarget(safePath); // before the disk check reads the target
          if (force !== true) assertUnchangedOnDisk(documentId, safePath);
          if (format === 'text' && alreadySaved(documentId, safePath, contentStr)) {
            return textResult(`"${documentId}" is already saved: auto-saved to "${filePath}"`);
          }
          saveFileContent(filePath, contentStr, overwrite === true);
          recordFile(documentId, safePath);
          if (autosaveEnabled()) {
            // an html/json export must not be overwritten with plain text later
            if (format !== 'text') {
              if (boundByDoc.get(documentId) === safePath) boundByDoc.delete(documentId);
              if (detachedByDoc.get(documentId) === safePath) detachedByDoc.delete(documentId);
            } else if (!boundByDoc.has(documentId)) bindFile(documentId, safePath);
          }

          return {
            content: [
              {
                type: 'text',
                text: `Saved "${documentId}" to "${filePath}" (${format} format)`
              }
            ]
          };
        }

        case 'read':
          return readWindow(documentId, args);

        case 'get_content': {
          const { format = 'text' } = args;
          const content = tiptapClient.getContent(documentId, format as 'text' | 'html' | 'json');

          return {
            content: [
              {
                type: 'text',
                text: format === 'json' ? JSON.stringify(content, null, 2) : (content as string)
              }
            ]
          };
        }

        case 'get_info': {
          const info = tiptapClient.getDocumentInfo(documentId);

          return {
            content: [
              {
                type: 'text',
                text: `Document "${documentId}":
Lines: ${info.lineCount}
Words: ${info.wordCount}
Characters: ${info.characterCount}
Revision: ${tiptapClient.getRevision(documentId)}`
              }
            ]
          };
        }

        case 'list': {
          const docs = tiptapClient.listDocuments();

          return {
            content: [
              {
                type: 'text',
                text:
                  docs.length > 0 ? `Active documents: ${docs.join(', ')}` : 'No active documents'
              }
            ]
          };
        }

        case 'changes': {
          tiptapClient.getContent(documentId, 'text'); // throws for unknown ids
          const now = tiptapClient.getRevision(documentId);
          const since = args.sinceRev;
          const header = `rev ${since} -> ${now}`;
          if (since === now) return textReply(`${header}\nno changes`);
          const old = findSnapshotText(documentId, since);
          const text = tiptapClient.getContent(documentId, 'text');
          return textReply(`${header}\n${old === text ? 'no changes' : compactDiff(old, text)}`);
        }

        case 'delete': {
          tiptapClient.deleteDocument(documentId);
          clearCheckpoints(documentId);
          clearRevHistory(documentId);

          return {
            content: [
              {
                type: 'text',
                text: `Deleted document "${documentId}"`
              }
            ]
          };
        }

        case 'compute_diff': {
          const { sourceDocId, targetDocId } = args;
          if (!sourceDocId || !targetDocId)
            throw new Error('sourceDocId and targetDocId are required for compute_diff');

          const source = tiptapClient.getContent(sourceDocId, 'text');
          const target = tiptapClient.getContent(targetDocId, 'text');
          const diff = source === target ? 'no differences' : compactDiff(source, target);
          return textResult(`Diff between "${sourceDocId}" and "${targetDocId}":\n${diff}`);
        }

        case 'apply_patch': {
          const { patch } = args;
          if (!patch) throw new Error('patch is required for apply_patch');

          if (typeof patch === 'string' && looksLikeUnifiedDiff(patch)) {
            return textResult(applyUnifiedDiff(documentId, patch, args.dryRun === true));
          }
          if (typeof patch === 'string') throw new Error('patch string must be a unified diff');
          if (args.dryRun) throw new UserError('dryRun is only supported for unified diffs');
          tiptapClient.applyPatch(documentId, patch);

          return {
            content: [
              {
                type: 'text',
                text: `Applied patch with ${patch.operations.length} operations to "${documentId}"`
              }
            ]
          };
        }

        default:
          throw new Error(`Unknown operation: ${operation}`);
      }
    } catch (error) {
      throw new UserError(`Error in document.${args.operation}: ${errorMessage(error)}`);
    }
  }
};
