/**
 * History Tool Group - Undo/redo operations
 * Operations: undo, redo, get_history
 */

import { z } from 'zod';
import { tiptapClient } from '../tiptap/client.js';

export const historyTool = {
  name: 'history',
  description: `A tool for managing the document's edit history. Each document instance maintains its own independent history stack, allowing for undo and redo operations.

---
undo
Revert the last editing operation performed on the document.

USE CASES
 Correct a mistake.
 Revert a sequence of operations that had an unintended effect.
EXAMPLE
    { "operation": "undo" }

---
redo
Re-apply the last operation that was undone. This is only possible if no new edits have been made since the last undo.

USE CASES
 Restore a change that was accidentally undone.
 Toggle between two states to see a change.
EXAMPLE
    { "operation": "redo" }

---
get_history
Check the status of the undo/redo stack to see if undo or redo operations are possible.

EXAMPLE
    { "operation": "get_history" }`,

  inputSchema: z.object({
    documentId: z.string().describe('Document identifier'),
    operation: z.enum(['undo', 'redo', 'get_history']).describe('History operation to perform')
  }),

  handler: async (args: any) => {
    try {
      const { documentId, operation } = args;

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

        default:
          throw new Error(`Unknown operation: ${operation}`);
      }
    } catch (error: any) {
      return {
        content: [
          {
            type: 'text',
            text: `Error in history.${args.operation}: ${error.message}`
          }
        ]
      };
    }
  }
};
