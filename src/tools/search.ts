/**
 * Search Tool Group - Finding text and patterns
 * Operations: find_text, find_heading, format_matches, delete_matches, get_changes
 */

import { z } from 'zod';
import { tiptapClient } from '../tiptap/client.js';

export const searchTool = {
  name: 'search',
  description: `A suite of tools for finding text, locating structural elements, and performing bulk actions on search results.

---
find_text
Find all occurrences of a text string and return their line and column positions. The first step for any workflow that needs to locate specific content.

USE CASES
 Audit all uses of a specific term.
 Get positions for a series of targeted \`edit.replace_range\` calls.
EXAMPLE
    { "operation": "find_text", "searchText": "API_KEY", "caseSensitive": true }

---
find_heading
Locate a markdown heading by its text and optional level.

USE CASES
 Find the line number of a section to navigate to it.
 Get the starting point for a \`navigate.move_block\` operation.
EXAMPLE
    { "operation": "find_heading", "text": "Conclusion", "level": 2 }

---
format_matches
Find all occurrences of a text string and apply a specific formatting style (e.g., bold, code) to them in a single, atomic operation.

USE CASES
 Highlight all instances of a keyword.
 Mark all function names as inline code.
EXAMPLE
    { "operation": "format_matches", "searchText": "IMPORTANT", "format": "bold" }

---
delete_matches
Find and delete all occurrences of a text string in a single, atomic operation.

USE CASES
 Remove all debug logging statements.
 Clean up placeholder text from a template.
EXAMPLE
    { "operation": "delete_matches", "searchText": "[TODO]" }

---
get_changes
Get a list of line numbers that have been modified since the document was created or loaded.

USE CASES
 Review only the lines that have been edited.
 Create a summary of changes.
EXAMPLE
    { "operation": "get_changes" }`,

  inputSchema: z.object({
    documentId: z.string().describe('Document identifier'),
    operation: z
      .enum(['find_text', 'find_heading', 'format_matches', 'delete_matches', 'get_changes'])
      .describe('Search operation to perform'),

    // Operation-specific parameters (all optional)
    searchText: z
      .string()
      .optional()
      .describe('Text to search for (find_text/format_matches/delete_matches)'),
    caseSensitive: z
      .boolean()
      .optional()
      .describe('Case sensitive search (default: false)'),
    text: z.string().optional().describe('Heading text for find_heading'),
    level: z.number().min(1).max(6).optional().describe('Heading level (1-6)'),
    format: z
      .enum(['bold', 'italic', 'strike', 'code', 'h1', 'h2', 'h3', 'h4', 'h5', 'h6'])
      .optional()
      .describe('Format to apply for format_matches')
  }),

  handler: async (args: any) => {
    try {
      const { documentId, operation } = args;

      switch (operation) {
        case 'find_text': {
          const { searchText, caseSensitive = false } = args;
          if (!searchText) throw new Error('searchText is required for find_text');

          const positions = tiptapClient.findText(documentId, searchText, caseSensitive);

          if (positions.length === 0) {
            return {
              content: [
                {
                  type: 'text',
                  text: `No occurrences of "${searchText}" found`
                }
              ]
            };
          }

          const positionList = positions
            .map((pos) => `  Line ${pos.line}, column ${pos.column}`)
            .join('\n');

          return {
            content: [
              {
                type: 'text',
                text: `Found ${positions.length} occurrence${positions.length !== 1 ? 's' : ''} of "${searchText}":\n${positionList}`
              }
            ]
          };
        }

        case 'find_heading': {
          const { text, level } = args;
          if (!text) throw new Error('text is required for find_heading');

          const heading = tiptapClient.findHeading(documentId, text, level);

          if (!heading) {
            return {
              content: [
                {
                  type: 'text',
                  text: `Heading "${text}"${level ? ` (level ${level})` : ''} not found`
                }
              ]
            };
          }

          return {
            content: [
              {
                type: 'text',
                text: `Found heading "${text}" at line ${heading.line} (level ${heading.level})`
              }
            ]
          };
        }

        case 'format_matches': {
          const { searchText, format, caseSensitive = false } = args;
          if (!searchText) throw new Error('searchText is required for format_matches');
          if (!format) throw new Error('format is required for format_matches');

          const count = tiptapClient.applyFormattingToMatches(
            documentId,
            searchText,
            format,
            caseSensitive
          );

          return {
            content: [
              {
                type: 'text',
                text: `Applied ${format} formatting to ${count} occurrence${count !== 1 ? 's' : ''} of "${searchText}"`
              }
            ]
          };
        }

        case 'delete_matches': {
          const { searchText, caseSensitive = false } = args;
          if (!searchText) throw new Error('searchText is required for delete_matches');

          const count = tiptapClient.deleteAllMatches(documentId, searchText, caseSensitive);

          return {
            content: [
              {
                type: 'text',
                text: `Deleted ${count} occurrence${count !== 1 ? 's' : ''} of "${searchText}"`
              }
            ]
          };
        }

        case 'get_changes': {
          const changedLines = tiptapClient.getChangedLines(documentId);

          if (changedLines.length === 0) {
            return {
              content: [
                {
                  type: 'text',
                  text: 'No changes detected'
                }
              ]
            };
          }

          return {
            content: [
              {
                type: 'text',
                text: `Changed lines: ${changedLines.join(', ')}`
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
            text: `Error in search.${args.operation}: ${error.message}`
          }
        ]
      };
    }
  }
};
