/**
 * Document Tool Group - File I/O and document lifecycle
 * Operations: load_from_file, save_to_file, get_content, get_info, list, delete, compute_diff, apply_patch
 */

import { z } from 'zod';
import { readFileSync, writeFileSync } from 'fs';
import { tiptapClient } from '../tiptap/client.js';

// Define range schema for nested use
const PositionSchema = z.object({
  line: z.number().describe('Line number (1-indexed)'),
  column: z.number().describe('Column number (1-indexed)')
});

const RangeSchema = z.object({
  from: PositionSchema.describe('Start position'),
  to: PositionSchema.describe('End position')
});

export const documentTool = {
  name: 'document',
  description: `A suite for document lifecycle management, including file I/O, content retrieval, and version comparison. All operations work with in-memory document instances identified by a unique \`documentId\`.

---
load_from_file
Load content from a file on the local filesystem into a new or existing document instance.

USE CASES
 Start an editing session with an existing file.
 Load a template or boilerplate file.
EXAMPLE
    { "operation": "load_from_file", "documentId": "my-doc", "filePath": "/path/to/file.md" }

---
save_to_file
Save the current content of a document instance to a file on the local filesystem.

USE CASES
 Persist changes after an editing session.
 Export the document in a different format (e.g., HTML).
EXAMPLE
    { "operation": "save_to_file", "documentId": "my-doc", "filePath": "/path/to/save.md" }

---
get_content
Retrieve the full content of a document in various formats (text, HTML, or JSON).

USE CASES
 Read the entire document for analysis or summarization.
 Get the raw content to pass to another tool.
EXAMPLE
    { "operation": "get_content", "format": "text" }

---
get_info
Get basic statistics for a document, such as line, word, and character counts. For more detailed analysis, use \`structure.get_statistics\`.

EXAMPLE
    { "operation": "get_info" }

---
list
List the unique identifiers of all currently active document instances in memory.

EXAMPLE
    { "operation": "list" }

---
delete
Close a document instance, removing it from memory. This is useful for cleaning up sessions.

EXAMPLE
    { "operation": "delete", "documentId": "doc-to-close" }

---
compute_diff
Compute a line-level difference between two document instances, showing added, removed, and modified lines.

EXAMPLE
    { "operation": "compute_diff", "sourceDocId": "doc-v1", "targetDocId": "doc-v2" }

---
apply_patch
Apply a set of insert, delete, and replace operations to a document atomically.

EXAMPLE
    { "operation": "apply_patch", "patch": { "operations": [{ "type": "insert", "line": 5, "content": "new line" }] } }`,

  inputSchema: z.object({
    documentId: z.string().describe('Document identifier'),
    operation: z
      .enum([
        'load_from_file',
        'save_to_file',
        'get_content',
        'get_info',
        'list',
        'delete',
        'compute_diff',
        'apply_patch'
      ])
      .describe('Document operation to perform'),

    // Operation-specific parameters (all optional)
    filePath: z.string().optional().describe('File path for load/save operations'),
    format: z
      .enum(['text', 'html', 'json'])
      .optional()
      .describe('Content format for get_content/save_to_file'),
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
  }),

  handler: async (args: any) => {
    try {
      const { documentId, operation } = args;

      switch (operation) {
        case 'load_from_file': {
          const { filePath } = args;
          if (!filePath) throw new Error('filePath is required for load_from_file');

          // Read file from filesystem
          const content = readFileSync(filePath, 'utf-8');

          // Create document if it doesn't exist
          const existingDocs = tiptapClient.listDocuments();
          if (!existingDocs.includes(documentId)) {
            tiptapClient.createDocument(documentId, '');
          }

          tiptapClient.setContent(documentId, content, 'text');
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
          const { filePath, format = 'text' } = args;
          if (!filePath) throw new Error('filePath is required for save_to_file');

          const content = tiptapClient.getContent(documentId, format as 'text' | 'html' | 'json');
          const contentStr = typeof content === 'string' ? content : JSON.stringify(content, null, 2);
          writeFileSync(filePath, contentStr, 'utf-8');

          return {
            content: [
              {
                type: 'text',
                text: `Saved "${documentId}" to "${filePath}" (${format} format)`
              }
            ]
          };
        }

        case 'get_content': {
          const { format = 'text' } = args;
          const content = tiptapClient.getContent(documentId, format as 'text' | 'html' | 'json');

          return {
            content: [
              {
                type: 'text',
                text:
                  format === 'json' ? JSON.stringify(content, null, 2) : (content as string)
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
                text: docs.length > 0 ? `Active documents: ${docs.join(', ')}` : 'No active documents'
              }
            ]
          };
        }

        case 'delete': {
          tiptapClient.deleteDocument(documentId);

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
            diff.modified.forEach((m) =>
              summary.push(`  ~${m.line}: "${m.old}" → "${m.new}"`)
            );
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
    } catch (error: any) {
      return {
        content: [
          {
            type: 'text',
            text: `Error in document.${args.operation}: ${error.message}`
          }
        ]
      };
    }
  }
};
