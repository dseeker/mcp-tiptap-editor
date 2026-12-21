/**
 * Tests that grouped tool handlers signal failures as UserError (MCP isError results)
 */

import { describe, test, expect, afterEach } from 'bun:test';
import { UserError } from 'fastmcp';
import { editTool } from '../tools/edit';
import { clipboardTool } from '../tools/clipboard';
import { searchTool } from '../tools/search';
import { navigateTool } from '../tools/navigate';
import { structureTool } from '../tools/structure';
import { formatTool } from '../tools/format';
import { historyTool } from '../tools/history';
import { sequenceTool } from '../tools/sequence';
import { tiptapClient } from '../tiptap/client';

const VALID_DOC_ID = 'iserror-doc';
const MISSING_DOC_ID = 'iserror-missing-doc';

const TOOLS = [
  {
    name: 'edit',
    handler: editTool.handler,
    operationArgs: { operation: 'get_lines', startLine: 1, endLine: 1 }
  },
  {
    name: 'clipboard',
    handler: clipboardTool.handler,
    operationArgs: {
      operation: 'copy_text',
      range: { from: { line: 1, column: 1 }, to: { line: 1, column: 2 } }
    }
  },
  {
    name: 'search',
    handler: searchTool.handler,
    operationArgs: { operation: 'find_text', searchText: 'x' }
  },
  {
    name: 'navigate',
    handler: navigateTool.handler,
    operationArgs: { operation: 'get_next', fromLine: 1 }
  },
  { name: 'structure', handler: structureTool.handler, operationArgs: { operation: 'get_toc' } },
  {
    name: 'format',
    handler: formatTool.handler,
    operationArgs: { operation: 'convert_levels', fromLevel: 1, toLevel: 2 }
  },
  { name: 'history', handler: historyTool.handler, operationArgs: { operation: 'undo' } },
  {
    name: 'sequence',
    handler: sequenceTool.handler,
    operationArgs: { operations: [{ tool: 'structure', operation: 'get_toc' }] }
  }
];

const INVALID_OPERATION = 'not_a_real_operation';

describe('Grouped tool handlers signal failures as UserError', () => {
  afterEach(() => {
    tiptapClient.cleanup();
  });

  describe.each(TOOLS)('$name tool', ({ handler, operationArgs }) => {
    test('rejects with UserError for an invalid operation', async () => {
      tiptapClient.createDocument(VALID_DOC_ID, 'Hello world');
      const args =
        'operations' in operationArgs
          ? { operations: [{ tool: 'edit', operation: INVALID_OPERATION }] }
          : { operation: INVALID_OPERATION };

      await expect(handler({ documentId: VALID_DOC_ID, ...args })).rejects.toBeInstanceOf(
        UserError
      );
    });

    test('rejects with UserError for a missing document', async () => {
      await expect(
        handler({ documentId: MISSING_DOC_ID, ...operationArgs })
      ).rejects.toBeInstanceOf(UserError);
    });
  });
});
