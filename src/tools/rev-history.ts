import { UserError } from 'fastmcp';

const MAX_ENTRIES = 20;
const MAX_DOC_BYTES = 1024 * 1024;
const MAX_TOTAL_BYTES = 50 * 1024 * 1024;

interface Snapshot {
  rev: number;
  text: string;
  bytes: number;
  seq: number;
}

const history = new Map<string, Snapshot[]>();
let totalBytes = 0;
let nextSeq = 0;
const textCache = new Map<string, { rev: number; text: string }>();

function drop(snapshot: Snapshot): void {
  totalBytes -= snapshot.bytes;
}

function evictOldestGlobal(): void {
  let oldestDoc: string | undefined;
  for (const [id, list] of history) {
    if (list.length === 0) continue;
    if (oldestDoc === undefined || list[0].seq < (history.get(oldestDoc)?.[0].seq ?? Infinity)) {
      oldestDoc = id;
    }
  }
  const victim = oldestDoc ? history.get(oldestDoc)?.shift() : undefined;
  if (victim) drop(victim);
  else totalBytes = 0;
}

/** Stores the plain text a document had at `rev` (skipped when the document is too large). */
export function recordSnapshot(documentId: string, rev: number, text: string): void {
  const bytes = Buffer.byteLength(text);
  if (bytes > MAX_DOC_BYTES) return;
  const list = history.get(documentId) ?? [];
  if (list.some((s) => s.rev === rev)) return;
  list.push({ rev, text, bytes, seq: nextSeq++ });
  totalBytes += bytes;
  history.set(documentId, list);
  while (list.length > MAX_ENTRIES) drop(list.shift() as Snapshot);
  while (totalBytes > MAX_TOTAL_BYTES) evictOldestGlobal();
}

export function clearRevHistory(documentId: string): void {
  for (const s of history.get(documentId) ?? []) drop(s);
  history.delete(documentId);
  textCache.delete(documentId);
}

/** Last known plain text of a document at `rev`, if cached. */
export function getCachedText(documentId: string, rev: number): string | undefined {
  const cached = textCache.get(documentId);
  return cached?.rev === rev ? cached.text : undefined;
}

export function cacheText(documentId: string, rev: number, text: string): void {
  textCache.set(documentId, { rev, text });
}

export function revHistorySize(documentId: string): number {
  return history.get(documentId)?.length ?? 0;
}

export function findSnapshotText(documentId: string, rev: number): string {
  const list = history.get(documentId) ?? [];
  const found = list.find((s) => s.rev === rev);
  if (found) return found.text;
  const oldest = list.length > 0 ? list[0].rev : 'none';
  throw new UserError(
    `snapshot for rev ${rev} no longer available; re-read the document (oldest available: ${oldest}; documents over 1 MiB keep no snapshots)`
  );
}

/**
 * Error for a failed `expect`: a new rev alone would overwrite whatever changed. After earlier
 * sequence steps (`step` > 1) they may have been applied, or rolled back with the rev moving on,
 * so neither "Nothing applied" nor the current number can be promised.
 */
export function expectFailed(problem: string, current: number, since?: number, step = 1): string {
  const check = since === undefined ? '' : `document changes sinceRev:${since} or `;
  const advice = `check what changed (${check}re-read) before retrying with`;
  return step > 1
    ? `expect failed at step ${step}: ${problem}; ${advice} the current rev`
    : `expect failed: ${problem}. Nothing applied; ${advice} expect.rev=${current}`;
}
