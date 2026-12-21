/**
 * History Tool Group - Undo/redo operations
 * Operations: undo, redo, get_history
 */

import { z } from 'zod';
import { errorMessage } from '../utils/error-message.js';
import { UserError } from 'fastmcp';
import { tiptapClient } from '../tiptap/client.js';
import { requireParams, type RequiredParams } from './validate.js';

// undo, redo, get_history and list_checkpoints need only documentId
const REQUIRED: RequiredParams = {
  checkpoint: ['name'],
  revert: ['name'],
  diff: ['name']
};

const MAX_CHECKPOINTS = 20;
const MAX_DIFF_LINES = 40;
const MAX_DIFF_CELLS = 4_000_000;
const LARGE_SHOWN = 3;
const DEFAULT_MAX_CHECKPOINT_BYTES = 100 * 1024 * 1024;

function maxCheckpointBytes(): number {
  const override = Number(process.env.TIPTAP_MAX_CHECKPOINT_BYTES);
  return override > 0 ? override : DEFAULT_MAX_CHECKPOINT_BYTES;
}

interface Checkpoint {
  html: string;
  text: string;
  createdAt: string;
}

const checkpoints = new Map<string, Map<string, Checkpoint>>();
let totalBytes = 0;

const sizeOf = (cp: Checkpoint): number => cp.html.length + cp.text.length;

/** Drop checkpoints for one document, or all when no id is given (call on document delete). */
export function clearCheckpoints(documentId?: string): void {
  if (documentId === undefined) {
    checkpoints.clear();
    totalBytes = 0;
    return;
  }
  for (const cp of checkpoints.get(documentId)?.values() ?? []) totalBytes -= sizeOf(cp);
  checkpoints.delete(documentId);
}

function docCheckpoints(documentId: string): Map<string, Checkpoint> {
  let map = checkpoints.get(documentId);
  if (!map) {
    map = new Map();
    checkpoints.set(documentId, map);
  }
  return map;
}

function findCheckpoint(documentId: string, name: string): Checkpoint {
  const map = checkpoints.get(documentId);
  const found = map?.get(name);
  if (found) return found;
  const names = map ? [...map.keys()].join(', ') : '';
  throw new Error(`Unknown checkpoint "${name}". Available: ${names || '(none)'}`);
}

function saveCheckpoint(documentId: string, name: string): string {
  const map = docCheckpoints(documentId);
  if (!map.has(name) && map.size >= MAX_CHECKPOINTS) {
    throw new Error(`Checkpoint limit (${MAX_CHECKPOINTS}) reached; overwrite an existing name`);
  }
  const cp: Checkpoint = {
    html: tiptapClient.getContent(documentId, 'html'),
    text: tiptapClient.getContent(documentId, 'text'),
    createdAt: new Date().toISOString()
  };
  const previous = map.get(name);
  const projected = totalBytes - (previous ? sizeOf(previous) : 0) + sizeOf(cp);
  if (projected > maxCheckpointBytes()) {
    throw new UserError(
      `Checkpoint memory limit (${maxCheckpointBytes()} bytes) would be exceeded; delete documents or overwrite smaller checkpoints`
    );
  }
  totalBytes = projected;
  map.set(name, cp);
  return `Checkpoint "${name}" saved for "${documentId}"`;
}

type DiffOp = { kind: ' ' | '-' | '+'; line: string; oldNo: number; newNo: number };

function diffOps(a: string[], b: string[], oldOffset = 0, newOffset = 0): DiffOp[] {
  const lcs = Array.from({ length: a.length + 1 }, () => new Array<number>(b.length + 1).fill(0));
  for (let i = a.length - 1; i >= 0; i--) {
    for (let j = b.length - 1; j >= 0; j--) {
      lcs[i][j] = a[i] === b[j] ? lcs[i + 1][j + 1] + 1 : Math.max(lcs[i + 1][j], lcs[i][j + 1]);
    }
  }
  const ops: DiffOp[] = [];
  let i = 0;
  let j = 0;
  const op = (kind: DiffOp['kind'], line: string): void => {
    ops.push({ kind, line, oldNo: oldOffset + i + 1, newNo: newOffset + j + 1 });
  };
  while (i < a.length || j < b.length) {
    if (i < a.length && j < b.length && a[i] === b[j]) {
      op(' ', a[i]);
      i++;
      j++;
    } else if (j >= b.length || (i < a.length && lcs[i + 1][j] >= lcs[i][j + 1])) {
      op('-', a[i]);
      i++;
    } else {
      op('+', b[j]);
      j++;
    }
  }
  return ops;
}

function commonLength(a: string[], b: string[], fromEnd: boolean, limit: number): number {
  let n = 0;
  while (n < limit && (fromEnd ? a[a.length - 1 - n] === b[b.length - 1 - n] : a[n] === b[n])) n++;
  return n;
}

function largeChangeSummary(a: string[], b: string[], start: number): string {
  const region = (lines: string[], sign: string): string[] => {
    const head = lines.slice(0, LARGE_SHOWN).map((l, k) => `${sign}L${start + k + 1} ${l}`);
    const more = lines.length > LARGE_SHOWN ? [`${sign}... (${lines.length} lines)`] : [];
    return [...head, ...more];
  };
  return [...region(a, '-'), ...region(b, '+'), '[large change, hunks not minimised]'].join('\n');
}

function formatOps(ops: DiffOp[]): string {
  const keep = ops.map((o) => o.kind !== ' ');
  ops.forEach((o, idx) => {
    if (o.kind === ' ') return;
    if (idx > 0) keep[idx - 1] = true;
    if (idx < ops.length - 1) keep[idx + 1] = true;
  });
  const out = ops.flatMap((o, idx) => {
    if (!keep[idx]) return [];
    if (o.kind === '-') return [`-L${o.oldNo} ${o.line}`];
    if (o.kind === '+') return [`+L${o.newNo} ${o.line}`];
    return [`  L${o.newNo} ${o.line}`];
  });
  if (out.length <= MAX_DIFF_LINES) return out.join('\n');
  return [...out.slice(0, MAX_DIFF_LINES), `[+${out.length - MAX_DIFF_LINES} more]`].join('\n');
}

/** Compact line diff: changed hunks only, 1 line of context, capped. */
export function compactDiff(oldText: string, newText: string): string {
  const a = oldText.split('\n');
  const b = newText.split('\n');
  const min = Math.min(a.length, b.length);
  const prefix = commonLength(a, b, false, min);
  const suffix = commonLength(a, b, true, min - prefix);
  if (prefix === a.length && prefix === b.length) return 'No changes since checkpoint';
  const midA = a.slice(prefix, a.length - suffix);
  const midB = b.slice(prefix, b.length - suffix);
  if (midA.length * midB.length > MAX_DIFF_CELLS) return largeChangeSummary(midA, midB, prefix);
  const before = Math.min(prefix, 1);
  const after = Math.min(suffix, 1);
  const ops = diffOps(
    a.slice(prefix - before, a.length - suffix + after),
    b.slice(prefix - before, b.length - suffix + after),
    prefix - before,
    prefix - before
  );
  return formatOps(ops);
}

const inputSchema = z.object({
  documentId: z.string(),
  operation: z.enum([
    'undo',
    'redo',
    'get_history',
    'checkpoint',
    'revert',
    'list_checkpoints',
    'diff'
  ]),
  name: z.string().optional().describe('Checkpoint name (checkpoint, revert, diff)')
});
type Args = Required<z.infer<typeof inputSchema>>; // required params are checked by requireParams at runtime

export const historyTool = {
  name: 'history',
  description: `Per-document undo/redo history and named checkpoints.

undo / redo: step through edit history. get_history: whether undo/redo are possible.
checkpoint (name): save snapshot (max 20 per document; same name overwrites).
revert (name): restore a checkpoint; undo afterwards is NOT guaranteed.
list_checkpoints: saved names.
diff (name): compact line diff between a checkpoint and current text, e.g. { "operation": "diff", "name": "before-rewrite" }`,

  inputSchema,

  handler: async (args: Args) => {
    requireParams('history', args, REQUIRED);
    try {
      const { documentId, operation, name } = args;
      const reply = (text: string) => ({ content: [{ type: 'text' as const, text }] });

      switch (operation) {
        case 'undo': {
          const success = tiptapClient.undo(documentId);

          return {
            content: [
              {
                type: 'text',
                text: success
                  ? `Undo successful in "${documentId}"`
                  : `Cannot undo - at beginning of history`
              }
            ]
          };
        }

        case 'redo': {
          const success = tiptapClient.redo(documentId);

          return {
            content: [
              {
                type: 'text',
                text: success
                  ? `Redo successful in "${documentId}"`
                  : `Cannot redo - at end of history`
              }
            ]
          };
        }

        case 'get_history': {
          const historyInfo = tiptapClient.getHistoryInfo(documentId);

          return {
            content: [
              {
                type: 'text',
                text: `History for "${documentId}":
Can undo: ${historyInfo.canUndo}
Can redo: ${historyInfo.canRedo}`
              }
            ]
          };
        }

        case 'checkpoint':
          return reply(saveCheckpoint(documentId, name as string));

        case 'revert': {
          const cp = findCheckpoint(documentId, name as string);
          tiptapClient.setContent(documentId, cp.html, 'html');
          return reply(
            `Reverted "${documentId}" to checkpoint "${name}". Undo after revert is not guaranteed (setContent resets the history baseline); checkpoint the current state first if you may need it.`
          );
        }

        case 'list_checkpoints': {
          const list = [...(checkpoints.get(documentId) ?? [])].map(
            ([n, c]) => `${n} (${c.createdAt})`
          );
          return reply(list.length ? list.join('\n') : 'No checkpoints');
        }

        case 'diff': {
          const cp = findCheckpoint(documentId, name as string);
          return reply(compactDiff(cp.text, tiptapClient.getContent(documentId, 'text')));
        }

        default:
          throw new Error(`Unknown operation: ${operation}`);
      }
    } catch (error) {
      throw new UserError(`Error in history.${args.operation}: ${errorMessage(error)}`);
    }
  }
};
