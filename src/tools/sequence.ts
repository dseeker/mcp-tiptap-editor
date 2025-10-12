/**
 * Execute Sequence Tool - Execute multiple operations in sequence
 * Standalone tool for batch operations
 */

import { z } from 'zod';
import { tiptapClient } from '../tiptap/client.js';

// Import all grouped tools for execution
import { documentTool } from './document.js';
import { clipboardTool } from './clipboard.js';
import { historyTool } from './history.js';
import { editTool } from './edit.js';
import { searchTool } from './search.js';
import { navigateTool } from './navigate.js';
import { structureTool } from './structure.js';
import { formatTool } from './format.js';

// Map of tool groups
const toolGroups: Record<string, any> = {
  document: documentTool,
  clipboard: clipboardTool,
  history: historyTool,
  edit: editTool,
  search: searchTool,
  navigate: navigateTool,
  structure: structureTool,
  format: formatTool
};

export const sequenceTool = {
  name: 'execute_sequence',
  description: `Execute a sequence of operations in order. Aborts on first error.

TOKEN EFFICIENCY:
- Execute multiple operations atomically
- Major savings: 3-5 operations → 1 tool call
- Typical savings: ~50-100 tokens per workflow
- Reduces round-trip latency

USAGE PATTERN:
Each operation specifies: {tool: "group_name", operation: "op_name", params: {...}}

EXAMPLES:
1. Move paragraph:
   [{tool: "clipboard", operation: "cut_text", params: {range: ...}},
    {tool: "clipboard", operation: "paste_text", params: {position: ...}}]

2. Format cleanup:
   [{tool: "format", operation: "normalize_whitespace", params: {}},
    {tool: "format", operation: "trim_trailing", params: {}},
    {tool: "format", operation: "ensure_newline", params: {}}]

3. Extract and analyze:
   [{tool: "navigate", operation: "get_block", params: {headingText: "Summary"}},
    {tool: "structure", operation: "get_statistics", params: {}}]

ABORT BEHAVIOR:
- Stops immediately on first error
- Returns all completed steps before failure
- Document may be partially modified on abort
- Use history.undo to revert if needed`,

  inputSchema: z.object({
    documentId: z.string().describe('Document identifier'),
    operations: z
      .array(
        z.object({
          tool: z.string().describe('Tool group name (document, edit, clipboard, etc.)'),
          operation: z.string().describe('Operation name within the tool group'),
          params: z.record(z.any()).optional().describe('Parameters for the operation')
        })
      )
      .describe('Array of operations to execute in sequence')
  }),

  handler: async (args: any) => {
    const { documentId, operations } = args;
    const results: any[] = [];

    try {
      for (let i = 0; i < operations.length; i++) {
        const op = operations[i];
        const toolGroup = toolGroups[op.tool];

        if (!toolGroup) {
          throw new Error(`Unknown tool group: ${op.tool}`);
        }

        // Execute the operation within the tool group
        const params = {
          documentId,
          operation: op.operation,
          ...(op.params || {})
        };

        const result = await toolGroup.handler(params);
        const resultText = result.content[0].text;

        // Check if the result contains an error
        if (resultText.startsWith('Error') || resultText.includes('Error:')) {
          throw new Error(resultText);
        }

        results.push({
          step: i + 1,
          tool: op.tool,
          operation: op.operation,
          result: resultText
        });
      }

      // All operations succeeded
      const summary = results
        .map((r) => `${r.step}. ${r.tool}.${r.operation}: ${r.result}`)
        .join('\n');

      return {
        content: [
          {
            type: 'text',
            text: `Executed ${operations.length} operation(s) successfully:\n\n${summary}`
          }
        ]
      };
    } catch (error: any) {
      // Return partial results + error
      const completedSteps =
        results.length > 0
          ? '\n\nCompleted steps:\n' +
            results.map((r) => `${r.step}. ${r.tool}.${r.operation}: ${r.result}`).join('\n')
          : '';

      return {
        content: [
          {
            type: 'text',
            text: `Sequence aborted at step ${results.length + 1}: ${error.message}${completedSteps}`
          }
        ]
      };
    }
  }
};
