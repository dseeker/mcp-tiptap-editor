/**
 * Document Tool Group - File I/O and document lifecycle
 * Operations: load_from_file, save_to_file, get_content, get_info, list, delete, compute_diff, apply_patch
 */

import { createHash } from 'crypto';
import { statSync, readFileSync } from 'fs';
import { z } from 'zod';
import { errorMessage } from '../utils/error-message.js';
import { UserError } from 'fastmcp';
import { tiptapClient } from '../tiptap/client.js';
import { clearCheckpoints, compactDiff } from './history.js';
import { clearRevHistory, findSnapshotText } from './rev-history.js';
import { requireParams, type RequiredParams } from './validate.js';
import { readFileCapped, resolveSafePath, writeFileNoFollow } from '../utils/safe-path.js';

interface FileRecord {
  path: string;
  mtimeMs: number;
  sha1: string;
}
const loadedFiles = new Map<string, FileRecord>(); // keyed by resolved real path
const pathsByDoc = new Map<string, Set<string>>();

function fingerprint(safePath: string): FileRecord {
  const stat = statSync(safePath);
  const sha1 = createHash('sha1').update(readFileSync(safePath)).digest('hex');
  return { path: safePath, mtimeMs: stat.mtimeMs, sha1 };
}

function recordFile(documentId: string, filePath: string): void {
  const safePath = resolveSafePath(filePath);
  loadedFiles.set(safePath, fingerprint(safePath));
  const paths = pathsByDoc.get(documentId) ?? new Set<string>();
  paths.add(safePath);
  pathsByDoc.set(documentId, paths);
}

function forgetDocument(documentId: string): void {
  for (const p of pathsByDoc.get(documentId) ?? []) loadedFiles.delete(p);
  pathsByDoc.delete(documentId);
}

function assertUnchangedOnDisk(safePath: string): void {
  const recorded = loadedFiles.get(safePath);
  if (!recorded) return;
  let current: FileRecord;
  try {
    current = fingerprint(safePath);
  } catch {
    return; // file vanished: nothing to clobber
  }
  if (current.mtimeMs !== recorded.mtimeMs || current.sha1 !== recorded.sha1) {
    throw new UserError('File changed on disk since load; pass force: true or reload');
  }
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
    end = range.end;
    if (start > end) return textResult('[end of section]');
  }
  if (start < 1 || end < start || start > lines.length) {
    throw new UserError(`Invalid range: ${start}-${end} (document has ${lines.length} lines)`);
  }
  end = Math.min(end, lines.length);
  const budget = opts.maxTokens ?? DEFAULT_READ_TOKENS;
  const out: string[] = [];
  let used = 0;
  for (let n = start; n <= end; n++) {
    const row = `L${n}: ${lines[n - 1]}`;
    used += estimateTokens(row + '\n');
    if (used > budget && out.length > 0) {
      out.push(`[truncated; next cursor=${n - offset}]`);
      break;
    }
    out.push(row);
  }
  return textResult(out.join('\n'));
}

function headingRange(documentId: string, heading: string, totalLines: number) {
  const toc = tiptapClient.getTableOfContents(documentId);
  const wanted = heading.trim().toLowerCase();
  const matches = toc.filter((h) => h.text.trim().toLowerCase() === wanted);
  if (matches.length === 0) throw new UserError(`Heading "${heading}" not found`);
  if (matches.length > 1) {
    const lines = matches.map((h) => h.line).join(', ');
    throw new UserError(
      `Heading "${heading}" is ambiguous (lines ${lines}); use startLine/endLine`
    );
  }
  const index = toc.indexOf(matches[0]);
  const next = toc.slice(index + 1).find((h) => h.level <= toc[index].level);
  return { start: toc[index].line, end: next ? next.line - 1 : totalLines };
}

function loadFileContent(filePath: string): string {
  return readFileCapped(resolveSafePath(filePath));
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
  load_from_file: ['documentId', 'filePath'],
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

function createDocumentOp(documentId: string, content: string, format: 'text' | 'html' | 'json') {
  if (tiptapClient.listDocuments().includes(documentId)) {
    throw new UserError(`Document "${documentId}" already exists`);
  }
  if (format === 'json') {
    throw new UserError('create supports format text or html; use set_content for json');
  }
  tiptapClient.createDocument(documentId, content, format);
  return textResult(`Created document "${documentId}"`);
}

function setContentOp(documentId: string, content: string, format: 'text' | 'html' | 'json') {
  if (!tiptapClient.listDocuments().includes(documentId)) {
    throw new UserError(`Document "${documentId}" not found`);
  }
  tiptapClient.setContent(documentId, content, format);
  return textResult(`Set content of "${documentId}" (${format} format)`);
}

function textResult(text: string) {
  return { content: [{ type: 'text', text }] };
}

const inputSchema = z.object({
  documentId: z
    .string()
    .optional()
    .describe('Document identifier (not needed for list/compute_diff)'),
  operation: z
    .enum([
      'create',
      'set_content',
      'load_from_file',
      'save_to_file',
      'get_content',
      'get_info',
      'read',
      'list',
      'delete',
      'changes',
      'compute_diff',
      'apply_patch'
    ])
    .describe('Document operation to perform'),

  // Operation-specific parameters (all optional)
  content: z.string().optional().describe('Content for create/set_content'),
  filePath: z.string().optional().describe('File path for load/save operations'),
  overwrite: z
    .boolean()
    .optional()
    .describe('save_to_file: replace an existing file (default false)'),
  force: z
    .boolean()
    .optional()
    .describe('save_to_file: skip the changed-on-disk check for files loaded earlier'),
  format: z
    .enum(['text', 'html', 'json'])
    .optional()
    .describe(
      'Content format: get_content/save_to_file (text|html|json), create (text|html), set_content (text|html|json)'
    ),
  startLine: z.number().int().optional().describe('read: first line (1-indexed)'),
  endLine: z.number().int().optional().describe('read: last line (inclusive)'),
  heading: z
    .string()
    .optional()
    .describe(
      'read: only this heading section (case-insensitive); startLine/cursor are section-relative'
    ),
  maxTokens: z.number().int().positive().optional().describe('read: token budget (default 2000)'),
  cursor: z.number().int().optional().describe('read: next start line from a truncated read'),
  sinceRev: z.number().int().optional().describe('changes: revision to diff against'),
  sourceDocId: z.string().optional().describe('Source document for compute_diff'),
  targetDocId: z.string().optional().describe('Target document for compute_diff'),
  patch: z
    .object({
      operations: z.array(
        z.union([
          z.object({
            type: z.literal('insert'),
            line: z.number(),
            content: z.string()
          }),
          z.object({
            type: z.literal('delete'),
            line: z.number()
          }),
          z.object({
            type: z.literal('replace'),
            line: z.number(),
            content: z.string()
          })
        ])
      )
    })
    .optional()
    .describe('Patch for apply_patch operation')
});
type Args = Required<z.infer<typeof inputSchema>>; // required params are checked by requireParams at runtime

export const documentTool = {
  name: 'document',
  description: `Document lifecycle and file I/O on in-memory documents (documentId). Operations:
create: new document (content, format text|html). Requires: documentId.
set_content: replace all content (format text|html|json). Requires: documentId, content.
load_from_file: load a file into a new/existing document. Requires: documentId, filePath. Path must be inside TIPTAP_ALLOWED_ROOTS (default cwd); max 10 MiB.
save_to_file: Requires: documentId, filePath. Refuses existing files unless overwrite:true; loaded files are checked for external changes (force:true skips only that).
read: windowed "L<n>: text" read, prefer for large docs. Requires: documentId. Optional: startLine, endLine, heading, maxTokens (2000), cursor (from "[truncated; next cursor=N]").
get_content: full text|html|json. Requires: documentId.
get_info: line/word/char counts. Requires: documentId.
list: active document ids.
delete: close document. Requires: documentId.
changes: diff since a revision (sinceRev, from a [rev N] footer). Requires: documentId, sinceRev.
compute_diff: line diff. Requires: sourceDocId, targetDocId.
apply_patch: atomic line insert/delete/replace. Requires: documentId, patch.
Example: { "operation": "apply_patch", "documentId": "d", "patch": { "operations": [{ "type": "insert", "line": 5, "content": "new" }] } }`,

  inputSchema,

  handler: async (args: Args) => {
    requireParams('document', args, REQUIRED);
    try {
      const { documentId, operation } = args;

      switch (operation) {
        case 'create':
          return createDocumentOp(documentId, args.content ?? '', args.format ?? 'text');

        case 'set_content':
          return setContentOp(documentId, args.content, args.format ?? 'text');

        case 'load_from_file': {
          const { filePath } = args;

          const content = loadFileContent(filePath);

          // Create document if it doesn't exist
          const existingDocs = tiptapClient.listDocuments();
          if (!existingDocs.includes(documentId)) {
            tiptapClient.createDocument(documentId, '');
          }

          tiptapClient.setContent(documentId, content, 'text');
          recordFile(documentId, filePath);
          const info = tiptapClient.getDocumentInfo(documentId);

          return {
            content: [
              {
                type: 'text',
                text: `Loaded file "${filePath}" into "${documentId}": ${info.lineCount} lines, ${info.wordCount} words`
              }
            ]
          };
        }

        case 'save_to_file': {
          const { filePath, format = 'text', overwrite = false, force = false } = args;

          const content = tiptapClient.getContent(documentId, format as 'text' | 'html' | 'json');
          const contentStr =
            typeof content === 'string' ? content : JSON.stringify(content, null, 2);
          const safePath = resolveSafePath(filePath);
          if (force !== true) assertUnchangedOnDisk(safePath);
          saveFileContent(filePath, contentStr, overwrite === true);
          if (loadedFiles.has(safePath)) loadedFiles.set(safePath, fingerprint(safePath));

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
Characters: ${info.characterCount}`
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
          const now = tiptapClient.getRevision(documentId);
          const since = args.sinceRev;
          const header = `rev ${since} -> ${now}`;
          if (since === now) return textReply(`${header}\nno changes`);
          const old = findSnapshotText(documentId, since);
          const diff = compactDiff(old, tiptapClient.getContent(documentId, 'text'));
          return textReply(`${header}\n${diff}`);
        }

        case 'delete': {
          tiptapClient.deleteDocument(documentId);
          clearCheckpoints(documentId);
          clearRevHistory(documentId);
          forgetDocument(documentId);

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

          const diff = tiptapClient.computeDiff(sourceDocId, targetDocId);

          const summary = [
            `Diff between "${sourceDocId}" and "${targetDocId}":`,
            ``,
            `Added: ${diff.added.length} lines`,
            `Removed: ${diff.removed.length} lines`,
            `Modified: ${diff.modified.length} lines`,
            ``
          ];

          if (diff.added.length > 0) {
            summary.push('Added lines:');
            diff.added.forEach((a) => summary.push(`  +${a.line}: ${a.content}`));
            summary.push('');
          }

          if (diff.removed.length > 0) {
            summary.push('Removed lines:');
            diff.removed.forEach((r) => summary.push(`  -${r.line}: ${r.content}`));
            summary.push('');
          }

          if (diff.modified.length > 0) {
            summary.push('Modified lines:');
            diff.modified.forEach((m) => summary.push(`  ~${m.line}: "${m.old}" → "${m.new}"`));
          }

          return {
            content: [
              {
                type: 'text',
                text: summary.join('\n')
              }
            ]
          };
        }

        case 'apply_patch': {
          const { patch } = args;
          if (!patch) throw new Error('patch is required for apply_patch');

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
      throw new UserError(`document.${args.operation} failed: ${errorMessage(error)}`);
    }
  }
};
