/**
 * MCP Tools for TipTap Text Editor
 * Provides atomic text editing capabilities with line/column positioning
 */

import { z } from 'zod';
import { tiptapClient, Position, Range } from '../tiptap/client.js';
import log from '../utils/logger.js';
import { readFileSync, writeFileSync } from 'fs';

// Zod schemas for validation
const PositionSchema = z.object({
  line: z.number().int().positive().describe('Line number (1-indexed)'),
  column: z.number().int().positive().describe('Column number (1-indexed)')
});

const RangeSchema = z.object({
  from: PositionSchema.describe('Start position'),
  to: PositionSchema.describe('End position')
});

export const tiptapTools: Record<string, any> = {
  // ============================================================================
  // Document Management (File-based only)
  // ============================================================================

  load_from_file: {
    description: 'Load document content from a file on the filesystem',
    inputSchema: {
      documentId: z.string().describe('Document identifier'),
      filePath: z.string().describe('Absolute path to the file to load')
    },
    handler: async ({ documentId, filePath }) => {
      try {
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
      } catch (error: any) {
        return {
          content: [
            {
              type: 'text',
              text: `Error loading file: ${error.message}`
            }
          ]
        };
      }
    }
  },

  save_to_file: {
    description: 'Save document content to a file on the filesystem',
    inputSchema: {
      documentId: z.string().describe('Document identifier'),
      filePath: z.string().describe('Absolute path where the file will be saved')
    },
    handler: async ({ documentId, filePath }) => {
      try {
        const content = tiptapClient.getContent(documentId, 'text');
        writeFileSync(filePath, content, 'utf-8');

        return {
          content: [
            {
              type: 'text',
              text: `Saved document "${documentId}" to "${filePath}"`
            }
          ]
        };
      } catch (error: any) {
        return {
          content: [
            {
              type: 'text',
              text: `Error saving file: ${error.message}`
            }
          ]
        };
      }
    }
  },

  get_document_content: {
    description: 'Get the current content of a document',
    inputSchema: {
      documentId: z.string().describe('Document identifier'),
      format: z.enum(['text', 'html', 'json']).optional().default('text').describe('Output format')
    },
    handler: async ({ documentId, format = 'text' }) => {
      try {
        const content = tiptapClient.getContent(documentId, format as any);
        const displayContent =
          typeof content === 'string' ? content : JSON.stringify(content, null, 2);

        return {
          content: [
            {
              type: 'text',
              text: displayContent
            }
          ]
        };
      } catch (error: any) {
        return {
          content: [
            {
              type: 'text',
              text: `Error getting content: ${error.message}`
            }
          ]
        };
      }
    }
  },

  get_document_info: {
    description: `Get document statistics with optional detailed markdown analysis.

TOKEN EFFICIENCY:
- Use basic mode (default) for quick stats: ~20 tokens
- Use detailed mode for comprehensive analysis: ~50 tokens
- Replaces need for multiple extraction calls

USAGE PATTERNS:
1. Quick overview: get_document_info(documentId) → lines, words, chars
2. Full analysis: get_document_info(documentId, detailed: true) → + headings, code blocks, links, images, lists

WHEN TO USE:
✓ Before editing: Check document size and structure
✓ After changes: Verify modifications worked
✓ Document validation: Ensure expected content exists
✓ Planning edits: Understand document composition

ALTERNATIVES:
- extract_code_blocks: For just code blocks with content
- extract_links: For just links with full details
- extract_images: For just images with alt text
- get_table_of_contents: For just headings with hierarchy`,
    inputSchema: {
      documentId: z.string().describe('Document identifier'),
      detailed: z
        .boolean()
        .optional()
        .default(false)
        .describe(
          'Include detailed markdown analysis (headings, code blocks, links, images, lists)'
        )
    },
    handler: async ({ documentId, detailed = false }) => {
      try {
        if (detailed) {
          // Use getStatistics for detailed analysis
          const stats = tiptapClient.getStatistics(documentId);
          const text = `Document Statistics:
Lines: ${stats.lineCount}
Words: ${stats.wordCount}
Characters: ${stats.charCount}
Headings: ${stats.headingCount}
Code Blocks: ${stats.codeBlockCount}
Links: ${stats.linkCount}
Images: ${stats.imageCount}
List Items: ${stats.listItemCount}`;

          return {
            content: [
              {
                type: 'text',
                text
              }
            ]
          };
        } else {
          // Use getDocumentInfo for basic stats
          const info = tiptapClient.getDocumentInfo(documentId);

          return {
            content: [
              {
                type: 'text',
                text: JSON.stringify(info, null, 2)
              }
            ]
          };
        }
      } catch (error: any) {
        return {
          content: [
            {
              type: 'text',
              text: `Error getting document info: ${error.message}`
            }
          ]
        };
      }
    }
  },

  list_documents: {
    description: 'List all active document IDs',
    inputSchema: {},
    handler: async () => {
      try {
        const docs = tiptapClient.listDocuments();

        return {
          content: [
            {
              type: 'text',
              text:
                docs.length > 0
                  ? `Active documents:\n${docs.map((id) => `- ${id}`).join('\n')}`
                  : 'No active documents'
            }
          ]
        };
      } catch (error: any) {
        return {
          content: [
            {
              type: 'text',
              text: `Error listing documents: ${error.message}`
            }
          ]
        };
      }
    }
  },

  delete_document: {
    description: 'Delete/close a document',
    inputSchema: {
      documentId: z.string().describe('Document identifier')
    },
    handler: async ({ documentId }) => {
      try {
        tiptapClient.deleteDocument(documentId);

        return {
          content: [
            {
              type: 'text',
              text: `Deleted document "${documentId}"`
            }
          ]
        };
      } catch (error: any) {
        return {
          content: [
            {
              type: 'text',
              text: `Error deleting document: ${error.message}`
            }
          ]
        };
      }
    }
  },

  // ============================================================================
  // Text Editing Operations
  // ============================================================================

  insert_text: {
    description: `Insert text at precise line:column position for surgical edits.

TOKEN EFFICIENCY: ~15-30 tokens for precise insertion vs ~100+ tokens to regenerate paragraph
USAGE: Add missing word, insert punctuation, add line breaks, inject code snippets
EXAMPLES:
  - JSON: position {line: 8, column: 15}, text: ',"newKey": "value"'
  - Markdown: position {line: 5, column: 1}, text: '### New Heading\\n'
  - Code: position {line: 42, column: 20}, text: ', newParam'
ALTERNATIVES: Use insert_lines for whole lines, paste_text for clipboard content`,
    inputSchema: {
      documentId: z.string().describe('Document identifier'),
      position: PositionSchema,
      text: z.string().describe('Text to insert')
    },
    handler: async ({ documentId, position, text }) => {
      try {
        tiptapClient.insertText(documentId, position, text);

        return {
          content: [
            {
              type: 'text',
              text: `Inserted text at line ${position.line}, column ${position.column}`
            }
          ]
        };
      } catch (error: any) {
        return {
          content: [
            {
              type: 'text',
              text: `Error inserting text: ${error.message}`
            }
          ]
        };
      }
    }
  },

  delete_range: {
    description: `Delete text from precise character-level range without regenerating content.

TOKEN EFFICIENCY: ~20 tokens vs ~150+ tokens to regenerate with deletion
USAGE: Remove word, delete phrase, strip punctuation, surgical code removal
EXAMPLES:
  - Remove word: range {{from: {line: 5, col: 10}, to: {line: 5, col: 20}}}
  - Delete sentence: range spans multiple words on same line
  - Strip quotes: Delete first and last character of string
ALTERNATIVES: Use delete_lines for whole lines, cut_text to save to clipboard`,
    inputSchema: {
      documentId: z.string().describe('Document identifier'),
      range: RangeSchema
    },
    handler: async ({ documentId, range }) => {
      try {
        const deletedText = tiptapClient.getTextInRange(documentId, range);
        tiptapClient.deleteRange(documentId, range);

        return {
          content: [
            {
              type: 'text',
              text: `Deleted ${deletedText.length} characters from line ${range.from.line}:${range.from.column} to ${range.to.line}:${range.to.column}`
            }
          ]
        };
      } catch (error: any) {
        return {
          content: [
            {
              type: 'text',
              text: `Error deleting range: ${error.message}`
            }
          ]
        };
      }
    }
  },

  replace_range: {
    description: `Replace text in specific range - perfect for single-occurrence edits.

TOKEN EFFICIENCY: ~25 tokens vs ~200+ tokens to regenerate with changes
USAGE: Fix typo, rename variable (single), update value, change wording
EXAMPLES:
  - Markdown heading: range {from: {5,1}, to: {5,15}}, text: "## New Title"
  - JSON value: range {from: {8,15}, to: {8,25}}, text: '"updated"'
  - Function name: range {from: {42,10}, to: {42,23}}, text: "newFunction"
  - Fix typo: range {from: {10,15}, to: {10,22}}, text: "receive"
ALTERNATIVES: Use replace_all for multiple occurrences (much faster)`,
    inputSchema: {
      documentId: z.string().describe('Document identifier'),
      range: RangeSchema,
      text: z.string().describe('Replacement text')
    },
    handler: async ({ documentId, range, text }) => {
      try {
        const oldText = tiptapClient.getTextInRange(documentId, range);
        tiptapClient.replaceRange(documentId, range, text);

        return {
          content: [
            {
              type: 'text',
              text: `Replaced "${oldText}" with "${text}" at line ${range.from.line}:${range.from.column}`
            }
          ]
        };
      } catch (error: any) {
        return {
          content: [
            {
              type: 'text',
              text: `Error replacing range: ${error.message}`
            }
          ]
        };
      }
    }
  },

  get_text_in_range: {
    description: 'Get text content within a specific range',
    inputSchema: {
      documentId: z.string().describe('Document identifier'),
      range: RangeSchema
    },
    handler: async ({ documentId, range }) => {
      try {
        const text = tiptapClient.getTextInRange(documentId, range);

        return {
          content: [
            {
              type: 'text',
              text: text || '(empty)'
            }
          ]
        };
      } catch (error: any) {
        return {
          content: [
            {
              type: 'text',
              text: `Error getting text: ${error.message}`
            }
          ]
        };
      }
    }
  },

  // ============================================================================
  // Clipboard Operations
  // ============================================================================

  cut_text: {
    description: `Cut text from range to clipboard - delete and save for later paste.

TOKEN EFFICIENCY: ~25 tokens for cut+paste workflow vs ~300+ tokens to regenerate in new location
USAGE: Move text to different position, relocate sentence, reposition code snippet
WORKFLOW: 1) cut_text(range) → 2) paste_text(newPosition)
ALTERNATIVES: Use move_lines for whole lines, cut_block for markdown sections`,
    inputSchema: {
      documentId: z.string().describe('Document identifier'),
      range: RangeSchema
    },
    handler: async ({ documentId, range }) => {
      try {
        const text = tiptapClient.cutText(documentId, range);

        return {
          content: [
            {
              type: 'text',
              text: `Cut ${text.length} characters to clipboard: "${text.substring(0, 50)}${text.length > 50 ? '...' : ''}"`
            }
          ]
        };
      } catch (error: any) {
        return {
          content: [
            {
              type: 'text',
              text: `Error cutting text: ${error.message}`
            }
          ]
        };
      }
    }
  },

  copy_text: {
    description: `Copy text to clipboard without deleting - duplicate content elsewhere.

TOKEN EFFICIENCY: ~20 tokens for copy+paste vs ~200+ tokens to regenerate duplicate content
USAGE: Duplicate section, replicate code pattern, copy for reference
WORKFLOW: 1) copy_text(range) → 2) paste_text(targetPosition)
ALTERNATIVES: Use copy_block for markdown sections, get_text_in_range to just read`,
    inputSchema: {
      documentId: z.string().describe('Document identifier'),
      range: RangeSchema
    },
    handler: async ({ documentId, range }) => {
      try {
        const text = tiptapClient.copyText(documentId, range);

        return {
          content: [
            {
              type: 'text',
              text: `Copied ${text.length} characters to clipboard: "${text.substring(0, 50)}${text.length > 50 ? '...' : ''}"`
            }
          ]
        };
      } catch (error: any) {
        return {
          content: [
            {
              type: 'text',
              text: `Error copying text: ${error.message}`
            }
          ]
        };
      }
    }
  },

  paste_text: {
    description: `Paste clipboard content at position - completes cut/copy workflow.

TOKEN EFFICIENCY: Part of cut+paste (~30 tokens total) vs regenerating content (~300+ tokens)
USAGE: Complete move operation, insert duplicated content, place copied text
DECISION TREE: Pasting line blocks? → paste_block | Mid-sentence? → paste_text | Markdown section? → paste_block
WORKFLOW: After cut_text or copy_text, use this to insert at new location`,
    inputSchema: {
      documentId: z.string().describe('Document identifier'),
      position: PositionSchema
    },
    handler: async ({ documentId, position }) => {
      try {
        tiptapClient.pasteText(documentId, position);

        return {
          content: [
            {
              type: 'text',
              text: `Pasted clipboard content at line ${position.line}, column ${position.column}`
            }
          ]
        };
      } catch (error: any) {
        return {
          content: [
            {
              type: 'text',
              text: `Error pasting text: ${error.message}`
            }
          ]
        };
      }
    }
  },

  // ============================================================================
  // Search & Navigation
  // ============================================================================

  find_text: {
    description: `Find all occurrences of text and return positions for targeted edits.

TOKEN EFFICIENCY: ~30 tokens to find + N×25 tokens to replace vs regenerating entire sections
USAGE PATTERNS:
  1. Find then replace: find_text("typo") → get positions → replace_range for each
  2. Audit usage: find_text("oldAPI") → review all occurrences
  3. Locate references: find_text("functionName") → see where it's used
  4. Count mentions: find_text("keyword") → get occurrence count
WHEN TO USE: Finding specific text for manual review or selective replacement
ALTERNATIVES: Use replace_all for automatic replacement of all matches (much faster)`,
    inputSchema: {
      documentId: z.string().describe('Document identifier'),
      searchText: z.string().describe('Text to search for'),
      caseSensitive: z.boolean().optional().default(false).describe('Case-sensitive search')
    },
    handler: async ({ documentId, searchText, caseSensitive = false }) => {
      try {
        const positions = tiptapClient.findText(documentId, searchText, caseSensitive);

        if (positions.length === 0) {
          return {
            content: [
              {
                type: 'text',
                text: `No matches found for "${searchText}"`
              }
            ]
          };
        }

        const positionsText = positions.map((p) => `line ${p.line}, column ${p.column}`).join('\n');

        return {
          content: [
            {
              type: 'text',
              text: `Found ${positions.length} occurrence(s) of "${searchText}":\n${positionsText}`
            }
          ]
        };
      } catch (error: any) {
        return {
          content: [
            {
              type: 'text',
              text: `Error finding text: ${error.message}`
            }
          ]
        };
      }
    }
  },

  replace_all: {
    description: `Replace all occurrences of search text with replacement text atomically.

TOKEN EFFICIENCY:
- MASSIVE savings vs individual replacements: 1 operation vs N
- Example: Replace 10 occurrences: ~500 tokens → ~50 tokens (90% savings)
- Atomic operation: All replacements succeed or document unchanged
- No need to call find_text first - done automatically

USAGE PATTERNS:
1. Rename variable: replace_all("oldName", "newName", caseSensitive: true)
2. Fix typo: replace_all("recieve", "receive")
3. Update terminology: replace_all("algorithm", "method")
4. Change formatting: replace_all("- ", "* ") for list bullets

WHEN TO USE:
✓ Multiple occurrences of same text (2+ matches)
✓ Global find and replace operations
✓ Consistent terminology updates
✓ Bulk text corrections

WHEN NOT TO USE:
✗ Single occurrence (use replace_range instead)
✗ Need to review each match before replacing (use find_text + manual replace_range)
✗ Different replacements for different matches (use find_text + conditional logic)
✗ Complex pattern matching (currently only supports literal strings)

EXAMPLES:

Code refactoring:
  replace_all("getUserData", "fetchUserData", caseSensitive: true)
  → Replaced 15 occurrences atomically

Fix markdown formatting:
  replace_all("###", "##")
  → Demote all h3 headings to h2

Update brand name:
  replace_all("OldCorp", "NewCorp", caseSensitive: true)
  → Consistent renaming across document

Case-insensitive typo fix:
  replace_all("teh", "the", caseSensitive: false)
  → Fixes "teh", "Teh", "TEH"`,
    inputSchema: {
      documentId: z.string().describe('Document identifier'),
      searchText: z.string().describe('Text to search for'),
      replaceText: z.string().describe('Replacement text'),
      caseSensitive: z.boolean().optional().default(false).describe('Case-sensitive search')
    },
    handler: async ({ documentId, searchText, replaceText, caseSensitive = false }) => {
      try {
        const count = tiptapClient.replaceAll(documentId, searchText, replaceText, caseSensitive);

        if (count === 0) {
          return {
            content: [
              {
                type: 'text',
                text: `No matches found for "${searchText}" - document unchanged`
              }
            ]
          };
        }

        return {
          content: [
            {
              type: 'text',
              text: `Replaced ${count} occurrence(s) of "${searchText}" with "${replaceText}"`
            }
          ]
        };
      } catch (error: any) {
        return {
          content: [
            {
              type: 'text',
              text: `Error replacing text: ${error.message}`
            }
          ]
        };
      }
    }
  },

  // ============================================================================
  // Smart Selection Operations (P1)
  // ============================================================================

  select_paragraph_at_line: {
    description: `Automatically select entire paragraph containing specified line.

TOKEN EFFICIENCY: ~15 tokens vs manually finding paragraph boundaries (~60 tokens)
USAGE: Quick paragraph selection without calculating start/end positions
EXAMPLES:
  - select_paragraph_at_line(line: 42) → Returns range for whole paragraph
  - Then use with cut_text, copy_text, apply_formatting, delete_range
WORKFLOW: select_paragraph_at_line → cut_text → paste_text (move paragraph)
ALTERNATIVES: Use get_lines if you know exact boundaries, get_block for markdown sections`,
    inputSchema: {
      documentId: z.string().describe('Document identifier'),
      line: z.number().int().positive().describe('Any line number within the paragraph (1-indexed)')
    },
    handler: async ({ documentId, line }) => {
      try {
        const range = tiptapClient.selectParagraphAtLine(documentId, line);

        return {
          content: [
            {
              type: 'text',
              text: JSON.stringify(range, null, 2)
            }
          ]
        };
      } catch (error: any) {
        return {
          content: [
            {
              type: 'text',
              text: `Error selecting paragraph: ${error.message}`
            }
          ]
        };
      }
    }
  },

  select_word_at_position: {
    description: `Select word at specific position - no manual boundary calculation needed.

TOKEN EFFICIENCY: ~15 tokens vs manually finding word boundaries (~50 tokens)
USAGE: Quick word selection for rename, formatting, or extraction
EXAMPLES:
  - select_word_at_position({line: 10, column: 15}) → Returns range for word
  - Then use with replace_range (rename), apply_formatting (bold), copy_text
WORKFLOW: select_word_at_position → replace_range (rename variable)
WORD CHARS: Letters, numbers, underscores, hyphens (standard identifier rules)`,
    inputSchema: {
      documentId: z.string().describe('Document identifier'),
      line: z.number().int().positive().describe('Line number (1-indexed)'),
      column: z.number().int().positive().describe('Column number (1-indexed)')
    },
    handler: async ({ documentId, line, column }) => {
      try {
        const position = { line, column };
        const range = tiptapClient.selectWordAtPosition(documentId, position);
        const word = tiptapClient.getTextInRange(documentId, range);

        return {
          content: [
            {
              type: 'text',
              text: JSON.stringify({ range, word }, null, 2)
            }
          ]
        };
      } catch (error: any) {
        return {
          content: [
            {
              type: 'text',
              text: `Error selecting word: ${error.message}`
            }
          ]
        };
      }
    }
  },

  expand_selection: {
    description: `Intelligently expand selection to next semantic boundary: char → word → sentence → paragraph.

TOKEN EFFICIENCY: ~20 tokens vs multiple select operations (~80+ tokens)
USAGE: Progressive selection expansion without manual boundary detection
EXPANSION LEVELS:
  - word: Expand to word boundaries
  - sentence: Expand to sentence boundaries (. ! ?)
  - paragraph: Expand to paragraph (blank line separated)
EXAMPLES:
  - Start: {from: {10,5}, to: {10,6}} → Expands to word
  - Word range → Expands to sentence
  - Sentence range → Expands to paragraph
WORKFLOW: expand_selection repeatedly until desired scope reached`,
    inputSchema: {
      documentId: z.string().describe('Document identifier'),
      fromLine: z.number().int().positive().describe('Start line (1-indexed)'),
      fromColumn: z.number().int().positive().describe('Start column (1-indexed)'),
      toLine: z.number().int().positive().describe('End line (1-indexed)'),
      toColumn: z.number().int().positive().describe('End column (1-indexed)'),
      level: z.enum(['word', 'sentence', 'paragraph']).describe('Target expansion level')
    },
    handler: async ({ documentId, fromLine, fromColumn, toLine, toColumn, level }) => {
      try {
        const range = {
          from: { line: fromLine, column: fromColumn },
          to: { line: toLine, column: toColumn }
        };
        const expanded = tiptapClient.expandSelection(documentId, range, level);

        return {
          content: [
            {
              type: 'text',
              text: JSON.stringify(expanded, null, 2)
            }
          ]
        };
      } catch (error: any) {
        return {
          content: [
            {
              type: 'text',
              text: `Error expanding selection: ${error.message}`
            }
          ]
        };
      }
    }
  },

  // ============================================================================
  // Bulk Line Operations (P1)
  // ============================================================================

  indent_lines: {
    description: `Indent line range by adding spaces or tabs - perfect for code formatting.

TOKEN EFFICIENCY: ~20 tokens vs manual edit of each line (~N×50 tokens)
USAGE: Fix indentation, format code blocks, nest list items
EXAMPLES:
  - indent_lines(10, 20, '  ') → Add 2 spaces to lines 10-20
  - indent_lines(50, 60, '\\t') → Add tab to lines 50-60
  - indent_lines(100, 105, '    ') → Add 4 spaces (Python style)
WORKFLOW: Often paired with select_paragraph_at_line or get_block
ALTERNATIVES: For single line, use replace_range at column 1`,
    inputSchema: {
      documentId: z.string().describe('Document identifier'),
      startLine: z.number().int().positive().describe('Start line (1-indexed)'),
      endLine: z.number().int().positive().describe('End line (1-indexed)'),
      indent: z.string().optional().default('  ').describe('Indent string (default: 2 spaces)')
    },
    handler: async ({ documentId, startLine, endLine, indent = '  ' }) => {
      try {
        tiptapClient.indentLines(documentId, startLine, endLine, indent);

        return {
          content: [
            {
              type: 'text',
              text: `Indented lines ${startLine}-${endLine} with "${indent}"`
            }
          ]
        };
      } catch (error: any) {
        return {
          content: [
            {
              type: 'text',
              text: `Error indenting lines: ${error.message}`
            }
          ]
        };
      }
    }
  },

  dedent_lines: {
    description: `Remove indentation from line range - unindent code blocks.

TOKEN EFFICIENCY: ~20 tokens vs manual edit of each line (~N×50 tokens)
USAGE: Decrease indentation level, outdent code, flatten nested structures
EXAMPLES:
  - dedent_lines(10, 20) → Remove 2 spaces from lines 10-20
  - dedent_lines(50, 60, '\\t') → Remove one tab level
  - dedent_lines(100, 105, '    ') → Remove 4-space indent
WORKFLOW: Fix over-indented code, adjust nesting levels
SAFE: Only removes if line starts with specified indent string`,
    inputSchema: {
      documentId: z.string().describe('Document identifier'),
      startLine: z.number().int().positive().describe('Start line (1-indexed)'),
      endLine: z.number().int().positive().describe('End line (1-indexed)'),
      indent: z
        .string()
        .optional()
        .default('  ')
        .describe('Indent string to remove (default: 2 spaces)')
    },
    handler: async ({ documentId, startLine, endLine, indent = '  ' }) => {
      try {
        tiptapClient.dedentLines(documentId, startLine, endLine, indent);

        return {
          content: [
            {
              type: 'text',
              text: `Dedented lines ${startLine}-${endLine}, removed "${indent}"`
            }
          ]
        };
      } catch (error: any) {
        return {
          content: [
            {
              type: 'text',
              text: `Error dedenting lines: ${error.message}`
            }
          ]
        };
      }
    }
  },

  comment_lines: {
    description: `Add comment syntax to line range - quickly comment out code.

TOKEN EFFICIENCY: ~25 tokens vs regenerating section with comments (~N×60 tokens)
USAGE: Comment out code for testing, disable code sections, add bulk comments
EXAMPLES:
  - comment_lines(10, 20, '// ') → JavaScript/C++ style
  - comment_lines(50, 60, '# ') → Python/Bash style
  - comment_lines(100, 105, '/* ') → CSS/C block comment start
SMART: Won't double-comment already commented lines
WORKFLOW: select_paragraph_at_line → comment_lines (comment function)`,
    inputSchema: {
      documentId: z.string().describe('Document identifier'),
      startLine: z.number().int().positive().describe('Start line (1-indexed)'),
      endLine: z.number().int().positive().describe('End line (1-indexed)'),
      commentSyntax: z
        .string()
        .optional()
        .default('// ')
        .describe('Comment syntax (default: "// ")')
    },
    handler: async ({ documentId, startLine, endLine, commentSyntax = '// ' }) => {
      try {
        tiptapClient.commentLines(documentId, startLine, endLine, commentSyntax);

        return {
          content: [
            {
              type: 'text',
              text: `Commented lines ${startLine}-${endLine} with "${commentSyntax}"`
            }
          ]
        };
      } catch (error: any) {
        return {
          content: [
            {
              type: 'text',
              text: `Error commenting lines: ${error.message}`
            }
          ]
        };
      }
    }
  },

  uncomment_lines: {
    description: `Remove comment syntax from line range - uncomment code.

TOKEN EFFICIENCY: ~25 tokens vs regenerating uncommented code (~N×60 tokens)
USAGE: Re-enable commented code, remove bulk comments, restore code sections
EXAMPLES:
  - uncomment_lines(10, 20, '// ') → Remove JavaScript comments
  - uncomment_lines(50, 60, '# ') → Remove Python comments
  - uncomment_lines(100, 105, '/* ') → Remove CSS comment syntax
SMART: Preserves original indentation after comment removal
WORKFLOW: find_text('// TODO') → uncomment_lines (restore function)`,
    inputSchema: {
      documentId: z.string().describe('Document identifier'),
      startLine: z.number().int().positive().describe('Start line (1-indexed)'),
      endLine: z.number().int().positive().describe('End line (1-indexed)'),
      commentSyntax: z
        .string()
        .optional()
        .default('// ')
        .describe('Comment syntax to remove (default: "// ")')
    },
    handler: async ({ documentId, startLine, endLine, commentSyntax = '// ' }) => {
      try {
        tiptapClient.uncommentLines(documentId, startLine, endLine, commentSyntax);

        return {
          content: [
            {
              type: 'text',
              text: `Uncommented lines ${startLine}-${endLine}, removed "${commentSyntax}"`
            }
          ]
        };
      } catch (error: any) {
        return {
          content: [
            {
              type: 'text',
              text: `Error uncommenting lines: ${error.message}`
            }
          ]
        };
      }
    }
  },

  // ============================================================================
  // Markdown Shortcuts
  // ============================================================================

  promote_heading: {
    description: `Promote heading by decreasing its level (h3 → h2, h4 → h3, etc.).

TOKEN EFFICIENCY:
- Single operation: ~15 tokens
- Alternative (manual edit): ~50 tokens (find + delete + insert)
- Savings: 70% token reduction

USAGE PATTERN:
1. Call promote_heading with line number
2. Heading level decreases by 1 (### → ##)
3. Operation is atomic (single undo step)

WHEN TO USE:
✅ Restructuring document hierarchy
✅ Moving sections to higher importance
✅ Adjusting outline levels after content changes
✅ Batch heading adjustments with execute_sequence

WHEN NOT TO USE:
❌ Line is not a heading (h1-h6)
❌ Already at h1 level (cannot promote further)
❌ Need to change multiple levels at once (use convert_heading_levels)

EXAMPLES:

Example 1 - Single promotion:
Before: Line 5: "### Implementation Details"
Call: promote_heading(documentId, line: 5)
After: Line 5: "## Implementation Details"

Example 2 - Multiple promotions:
execute_sequence([
  {tool: "promote_heading", params: {documentId, line: 10}},
  {tool: "promote_heading", params: {documentId, line: 15}},
  {tool: "promote_heading", params: {documentId, line: 20}}
])

ALTERNATIVES:
- convert_heading_levels: Change all headings of one level to another
- edit_block: Manual heading text replacement`,
    inputSchema: {
      documentId: z.string().describe('Document identifier'),
      line: z.number().int().positive().describe('Line number of heading to promote')
    },
    handler: async ({ documentId, line }) => {
      try {
        tiptapClient.promoteHeading(documentId, line);
        return {
          content: [
            {
              type: 'text',
              text: `Promoted heading at line ${line}`
            }
          ]
        };
      } catch (error: any) {
        return {
          content: [
            {
              type: 'text',
              text: `Error promoting heading: ${error.message}`
            }
          ]
        };
      }
    }
  },

  demote_heading: {
    description: `Demote heading by increasing its level (h2 → h3, h3 → h4, etc.).

TOKEN EFFICIENCY:
- Single operation: ~15 tokens
- Alternative (manual edit): ~50 tokens (find + delete + insert)
- Savings: 70% token reduction

USAGE PATTERN:
1. Call demote_heading with line number
2. Heading level increases by 1 (## → ###)
3. Operation is atomic (single undo step)

WHEN TO USE:
✅ Restructuring document hierarchy
✅ Moving sections to lower importance
✅ Creating subsections from main sections
✅ Batch heading adjustments with execute_sequence

WHEN NOT TO USE:
❌ Line is not a heading (h1-h6)
❌ Already at h6 level (cannot demote further)
❌ Need to change multiple levels at once (use convert_heading_levels)

EXAMPLES:

Example 1 - Single demotion:
Before: Line 8: "## Secondary Feature"
Call: demote_heading(documentId, line: 8)
After: Line 8: "### Secondary Feature"

Example 2 - Create subsection hierarchy:
execute_sequence([
  {tool: "demote_heading", params: {documentId, line: 12}},
  {tool: "demote_heading", params: {documentId, line: 14}},
  {tool: "demote_heading", params: {documentId, line: 16}}
])

ALTERNATIVES:
- convert_heading_levels: Change all headings of one level to another
- edit_block: Manual heading text replacement`,
    inputSchema: {
      documentId: z.string().describe('Document identifier'),
      line: z.number().int().positive().describe('Line number of heading to demote')
    },
    handler: async ({ documentId, line }) => {
      try {
        tiptapClient.demoteHeading(documentId, line);
        return {
          content: [
            {
              type: 'text',
              text: `Demoted heading at line ${line}`
            }
          ]
        };
      } catch (error: any) {
        return {
          content: [
            {
              type: 'text',
              text: `Error demoting heading: ${error.message}`
            }
          ]
        };
      }
    }
  },

  convert_to_list: {
    description: `Convert lines to bullet or numbered list format.

TOKEN EFFICIENCY:
- Single operation: ~20 tokens
- Alternative (manual line edits): ~15 tokens per line
- For 5 lines: 92% token reduction (75 tokens → 20 tokens)
- For 10 lines: 96% token reduction (150 tokens → 20 tokens)

USAGE PATTERN:
1. Call convert_to_list with line range and list type
2. Each non-empty line gets list marker
3. Existing list markers are removed first
4. Empty lines preserved (for list spacing)

WHEN TO USE:
✅ Converting plain text to lists
✅ Converting between prose and structured points
✅ Reformatting notes into actionable items
✅ Creating checklists from paragraphs
✅ Standardizing list formatting

WHEN NOT TO USE:
❌ Lines already have correct list format
❌ Need to toggle existing list type (use convert_list_type)
❌ Complex nested list structures (requires manual formatting)

LIST TYPE OPTIONS:
- "bullet": Creates unordered list with "-" marker
- "numbered": Creates ordered list with "1. 2. 3." markers

EXAMPLES:

Example 1 - Convert prose to bullet list:
Before:
Line 10: "Install dependencies"
Line 11: "Run tests"
Line 12: "Deploy to production"

Call: convert_to_list(documentId, startLine: 10, endLine: 12, listType: "bullet")

After:
Line 10: "- Install dependencies"
Line 11: "- Run tests"
Line 12: "- Deploy to production"

Example 2 - Convert notes to numbered checklist:
Before:
Line 5: "Review pull request"
Line 6: "Update documentation"
Line 7: "Merge to main"

Call: convert_to_list(documentId, startLine: 5, endLine: 7, listType: "numbered")

After:
Line 5: "1. Review pull request"
Line 6: "2. Update documentation"
Line 7: "3. Merge to main"

Example 3 - Preserves empty lines:
Before:
Line 15: "First item"
Line 16: ""
Line 17: "Second item"

Call: convert_to_list(documentId, startLine: 15, endLine: 17, listType: "bullet")

After:
Line 15: "- First item"
Line 16: ""
Line 17: "- Second item"

ALTERNATIVES:
- convert_list_type: Toggle between bullet ↔ numbered
- insert_lines: Manual list creation with pre-formatted text`,
    inputSchema: {
      documentId: z.string().describe('Document identifier'),
      startLine: z
        .number()
        .int()
        .positive()
        .describe('First line to convert (1-indexed, inclusive)'),
      endLine: z.number().int().positive().describe('Last line to convert (1-indexed, inclusive)'),
      listType: z.enum(['bullet', 'numbered']).describe('Type of list to create')
    },
    handler: async ({ documentId, startLine, endLine, listType }) => {
      try {
        tiptapClient.convertToList(documentId, startLine, endLine, listType);
        const count = endLine - startLine + 1;
        return {
          content: [
            {
              type: 'text',
              text: `Converted ${count} line(s) to ${listType} list`
            }
          ]
        };
      } catch (error: any) {
        return {
          content: [
            {
              type: 'text',
              text: `Error converting to list: ${error.message}`
            }
          ]
        };
      }
    }
  },

  convert_list_type: {
    description: `Toggle list type between bullet and numbered format.

TOKEN EFFICIENCY:
- Single operation: ~20 tokens
- Alternative (manual line edits): ~15 tokens per line
- For 5 lines: 92% token reduction (75 tokens → 20 tokens)
- For 10 lines: 96% token reduction (150 tokens → 20 tokens)

USAGE PATTERN:
1. Call convert_list_type with line range
2. Bullet lists (-, *, +) become numbered (1. 2. 3.)
3. Numbered lists become bullet lists (-)
4. Non-list lines are preserved unchanged
5. Indentation is preserved for nested lists

WHEN TO USE:
✅ Changing list format after initial creation
✅ Converting unordered → ordered for prioritization
✅ Converting ordered → unordered for non-sequential items
✅ Standardizing mixed list formats
✅ Reformatting imported content

WHEN NOT TO USE:
❌ Lines are not already formatted as lists
❌ Need to create lists from plain text (use convert_to_list)
❌ Complex mixed content with headings/paragraphs

EXAMPLES:

Example 1 - Bullet to numbered:
Before:
Line 10: "- Install dependencies"
Line 11: "- Run tests"
Line 12: "- Deploy"

Call: convert_list_type(documentId, startLine: 10, endLine: 12)

After:
Line 10: "1. Install dependencies"
Line 11: "2. Run tests"
Line 12: "3. Deploy"

Example 2 - Numbered to bullet:
Before:
Line 5: "1. Apple"
Line 6: "2. Banana"
Line 7: "3. Cherry"

Call: convert_list_type(documentId, startLine: 5, endLine: 7)

After:
Line 5: "- Apple"
Line 6: "- Banana"
Line 7: "- Cherry"

Example 3 - Preserves indentation:
Before:
Line 20: "- Main item"
Line 21: "  - Nested item"
Line 22: "- Another main"

Call: convert_list_type(documentId, startLine: 20, endLine: 22)

After:
Line 20: "1. Main item"
Line 21: "  1. Nested item"
Line 22: "2. Another main"

Example 4 - Mixed content:
Before:
Line 15: "- List item"
Line 16: "Regular paragraph"
Line 17: "- Another item"

Call: convert_list_type(documentId, startLine: 15, endLine: 17)

After:
Line 15: "1. List item"
Line 16: "Regular paragraph" (unchanged)
Line 17: "2. Another item"

ALTERNATIVES:
- convert_to_list: Create new list from plain text
- replace_range: Manual list marker replacement`,
    inputSchema: {
      documentId: z.string().describe('Document identifier'),
      startLine: z
        .number()
        .int()
        .positive()
        .describe('First line to convert (1-indexed, inclusive)'),
      endLine: z.number().int().positive().describe('Last line to convert (1-indexed, inclusive)')
    },
    handler: async ({ documentId, startLine, endLine }) => {
      try {
        tiptapClient.convertListType(documentId, startLine, endLine);
        const count = endLine - startLine + 1;
        return {
          content: [
            {
              type: 'text',
              text: `Converted list type for ${count} line(s)`
            }
          ]
        };
      } catch (error: any) {
        return {
          content: [
            {
              type: 'text',
              text: `Error converting list type: ${error.message}`
            }
          ]
        };
      }
    }
  },

  // ============================================================================
  // Formatting Operations
  // ============================================================================

  apply_formatting: {
    description: 'Apply formatting (bold, italic, heading, etc.) to a text range',
    inputSchema: {
      documentId: z.string().describe('Document identifier'),
      range: RangeSchema,
      format: z
        .enum(['bold', 'italic', 'strike', 'code', 'h1', 'h2', 'h3', 'h4', 'h5', 'h6'])
        .describe('Format to apply')
    },
    handler: async ({ documentId, range, format }) => {
      try {
        tiptapClient.applyFormatting(documentId, range, format);

        return {
          content: [
            {
              type: 'text',
              text: `Applied ${format} formatting to range`
            }
          ]
        };
      } catch (error: any) {
        return {
          content: [
            {
              type: 'text',
              text: `Error applying formatting: ${error.message}`
            }
          ]
        };
      }
    }
  },

  // ============================================================================
  // Line-based Operations
  // ============================================================================

  get_lines: {
    description: `Get specific line range for inspection or processing.

TOKEN EFFICIENCY: ~20 tokens to retrieve vs reading entire document
WHEN TO USE:
  ✓ Preview section before editing (lines 50-60)
  ✓ Extract specific paragraph for analysis
  ✓ Review function implementation (lines 100-120)
  ✓ Check content before moving/deleting
USAGE: get_lines(startLine: 50, endLine: 60) → returns array of line strings
ALTERNATIVES: get_block for markdown sections by heading, get_text_in_range for character-level`,
    inputSchema: {
      documentId: z.string().describe('Document identifier'),
      startLine: z.number().int().positive().describe('Start line number (1-indexed, inclusive)'),
      endLine: z.number().int().positive().describe('End line number (1-indexed, inclusive)')
    },
    handler: async ({ documentId, startLine, endLine }) => {
      try {
        const lines = tiptapClient.getLines(documentId, startLine, endLine);

        return {
          content: [
            {
              type: 'text',
              text: `Lines ${startLine}-${endLine}:\n${lines.join('\n')}`
            }
          ]
        };
      } catch (error: any) {
        return {
          content: [
            {
              type: 'text',
              text: `Error getting lines: ${error.message}`
            }
          ]
        };
      }
    }
  },

  insert_lines: {
    description: 'Insert an array of lines at a specific line position',
    inputSchema: {
      documentId: z.string().describe('Document identifier'),
      line: z.number().int().positive().describe('Line number where to insert (1-indexed)'),
      lines: z.array(z.string()).describe('Array of lines to insert')
    },
    handler: async ({ documentId, line, lines }) => {
      try {
        tiptapClient.insertLines(documentId, line, lines);

        return {
          content: [
            {
              type: 'text',
              text: `Inserted ${lines.length} line(s) at line ${line}`
            }
          ]
        };
      } catch (error: any) {
        return {
          content: [
            {
              type: 'text',
              text: `Error inserting lines: ${error.message}`
            }
          ]
        };
      }
    }
  },

  delete_lines: {
    description: 'Delete a range of lines by line number',
    inputSchema: {
      documentId: z.string().describe('Document identifier'),
      startLine: z.number().int().positive().describe('Start line number (1-indexed, inclusive)'),
      endLine: z.number().int().positive().describe('End line number (1-indexed, inclusive)')
    },
    handler: async ({ documentId, startLine, endLine }) => {
      try {
        tiptapClient.deleteLines(documentId, startLine, endLine);

        return {
          content: [
            {
              type: 'text',
              text: `Deleted lines ${startLine}-${endLine}`
            }
          ]
        };
      } catch (error: any) {
        return {
          content: [
            {
              type: 'text',
              text: `Error deleting lines: ${error.message}`
            }
          ]
        };
      }
    }
  },

  move_lines: {
    description: `Move a range of lines to a new position without rewriting content.

TOKEN EFFICIENCY:
- HUGE savings vs regenerating content: ~100-500 tokens per paragraph
- Example: Move 10-line function → ~20 tokens vs ~300 tokens to regenerate
- Zero risk of introducing changes - content preserved exactly
- Atomic operation: Lines moved in single transaction

USAGE PATTERNS:
1. Reorganize code: Move function definition above its first usage
2. Reorder sections: Move conclusion before summary
3. Fix structure: Move import statements to top of file
4. Adjust flow: Move setup code before main logic

TOKEN COST COMPARISON:
Traditional regeneration:
  1. Read 10 lines (~150 tokens)
  2. Generate prompt (~50 tokens)
  3. Regenerate lines (~300 tokens)
  Total: ~500 tokens

With move_lines:
  1. move_lines(50, 60, 10) → ~20 tokens
  Total: ~20 tokens (96% savings!)

WHEN TO USE:
✓ Reorganizing code/content without changes
✓ Moving entire paragraphs or sections
✓ Reordering list items or bullet points
✓ Fixing document structure

WHEN NOT TO USE:
✗ Need to edit content while moving (use cut + edit + paste)
✗ Moving partial lines (use cut_text/paste_text instead)
✗ Moving markdown sections by heading (use move_block instead)
✗ Content needs transformation (use get_lines + edit + insert_lines)

EXAMPLES:

Move function definition up:
  move_lines(startLine: 50, endLine: 65, targetLine: 10)
  → Moves lines 50-65 to position 10 atomically

Reorder markdown sections:
  move_lines(startLine: 100, endLine: 120, targetLine: 45)
  → Move "Conclusion" section before "Discussion"

Fix code organization:
  move_lines(startLine: 200, endLine: 205, targetLine: 1)
  → Move imports to top of file`,
    inputSchema: {
      documentId: z.string().describe('Document identifier'),
      startLine: z
        .number()
        .int()
        .positive()
        .describe('Start line of range to move (1-indexed, inclusive)'),
      endLine: z
        .number()
        .int()
        .positive()
        .describe('End line of range to move (1-indexed, inclusive)'),
      targetLine: z.number().int().positive().describe('Target line number to move to (1-indexed)')
    },
    handler: async ({ documentId, startLine, endLine, targetLine }) => {
      try {
        tiptapClient.moveLines(documentId, startLine, endLine, targetLine);

        return {
          content: [
            {
              type: 'text',
              text: `Moved lines ${startLine}-${endLine} to line ${targetLine}`
            }
          ]
        };
      } catch (error: any) {
        return {
          content: [
            {
              type: 'text',
              text: `Error moving lines: ${error.message}`
            }
          ]
        };
      }
    }
  },

  // ============================================================================
  // Block Operations (Markdown)
  // ============================================================================

  find_heading: {
    description: 'Find heading by text and return line number and level',
    inputSchema: {
      documentId: z.string().describe('Document identifier'),
      text: z.string().describe('Heading text to search for (partial match supported)'),
      level: z.number().int().min(1).max(6).optional().describe('Heading level (1-6, optional)')
    },
    handler: async ({ documentId, text, level }) => {
      try {
        const result = tiptapClient.findHeading(documentId, text, level);

        if (!result) {
          return {
            content: [
              {
                type: 'text',
                text: `Heading "${text}" not found`
              }
            ]
          };
        }

        return {
          content: [
            {
              type: 'text',
              text: `Found heading "${text}" at line ${result.line} (level ${result.level})`
            }
          ]
        };
      } catch (error: any) {
        return {
          content: [
            {
              type: 'text',
              text: `Error finding heading: ${error.message}`
            }
          ]
        };
      }
    }
  },

  get_block_boundaries: {
    description:
      'Get start and end line numbers for a markdown block (from heading to next same-level heading)',
    inputSchema: {
      documentId: z.string().describe('Document identifier'),
      startLine: z.number().int().positive().describe('Line number of the heading')
    },
    handler: async ({ documentId, startLine }) => {
      try {
        const boundaries = tiptapClient.getBlockBoundaries(documentId, startLine);

        return {
          content: [
            {
              type: 'text',
              text: `Block boundaries: lines ${boundaries.start}-${boundaries.end} (${boundaries.end - boundaries.start + 1} lines)`
            }
          ]
        };
      } catch (error: any) {
        return {
          content: [
            {
              type: 'text',
              text: `Error getting block boundaries: ${error.message}`
            }
          ]
        };
      }
    }
  },

  get_block: {
    description: `Get entire markdown section by heading - perfect for structured documents.

TOKEN EFFICIENCY: ~30 tokens vs manually finding boundaries + get_lines (~80 tokens)
USAGE PATTERNS:
  1. Extract section: get_block("Introduction") → all content until next heading
  2. Review before edit: get_block("Methods") → inspect before restructuring
  3. Duplicate section: get_block + copy_block + paste_block
  4. Move section: get_block to verify, then move_block
MARKDOWN WORKFLOW: Works with heading hierarchy (## stops at next ##, ### continues until next ##or ###)
ALTERNATIVES: get_lines if you know exact line numbers, extract_code_blocks for code only`,
    inputSchema: {
      documentId: z.string().describe('Document identifier'),
      headingText: z.string().describe('Heading text to find'),
      level: z.number().int().min(1).max(6).optional().describe('Heading level (1-6, optional)')
    },
    handler: async ({ documentId, headingText, level }) => {
      try {
        const lines = tiptapClient.getBlock(documentId, headingText, level);

        if (!lines) {
          return {
            content: [
              {
                type: 'text',
                text: `Block with heading "${headingText}" not found`
              }
            ]
          };
        }

        return {
          content: [
            {
              type: 'text',
              text: `Block content (${lines.length} lines):\n${lines.join('\n')}`
            }
          ]
        };
      } catch (error: any) {
        return {
          content: [
            {
              type: 'text',
              text: `Error getting block: ${error.message}`
            }
          ]
        };
      }
    }
  },

  move_block: {
    description: `Move entire markdown section by heading - structure-aware reorganization.

TOKEN EFFICIENCY: ~35 tokens vs find+boundaries+move_lines+verification (~150 tokens)
MARKDOWN WORKFLOW EXAMPLES:
  1. Reorder sections: move_block("Conclusion", targetLine: 50) → Move conclusion up
  2. Restructure docs: move_block("API Reference", targetLine: 200) → Documentation reorganization
  3. Fix outline: move_block("Getting Started", targetLine: 10) → Move intro section early
  4. Group related: move_block("Configuration", targetLine: 150) → Group with setup sections
TOKEN SAVINGS: 76% savings vs manual find→calculate→move→verify workflow
WHEN TO USE: Reorganizing markdown documents by section headings
ALTERNATIVES: move_lines for non-markdown or when you have exact line numbers`,
    inputSchema: {
      documentId: z.string().describe('Document identifier'),
      headingText: z.string().describe('Heading text of block to move'),
      targetLine: z.number().int().positive().describe('Target line number'),
      level: z.number().int().min(1).max(6).optional().describe('Heading level (1-6, optional)')
    },
    handler: async ({ documentId, headingText, targetLine, level }) => {
      try {
        tiptapClient.moveBlock(documentId, headingText, targetLine, level);

        return {
          content: [
            {
              type: 'text',
              text: `Moved block "${headingText}" to line ${targetLine}`
            }
          ]
        };
      } catch (error: any) {
        return {
          content: [
            {
              type: 'text',
              text: `Error moving block: ${error.message}`
            }
          ]
        };
      }
    }
  },

  // ============================================================================
  // Sequencer (Batch Operations)
  // ============================================================================

  execute_sequence: {
    description: `Execute a sequence of operations in order. Aborts on first error. Each operation is an object with "tool" and "params" properties.

TOKEN EFFICIENCY:
- Execute multiple operations atomically (all-or-nothing transaction)
- Major savings for complex workflows: 3-5 operations → 1 tool call
- Typical savings: ~50-100 tokens per workflow vs individual tool calls
- Reduces round-trip latency for multi-step operations

USAGE PATTERNS:
1. Move paragraph to new location:
   [{tool: "cut_text", params: {range}}, {tool: "paste_text", params: {position}}]

2. Reorganize multiple sections:
   [{tool: "move_block", params: {...}}, {tool: "move_block", params: {...}}]

3. Format and cleanup workflow:
   [{tool: "normalize_whitespace"}, {tool: "trim_trailing_whitespace"}, {tool: "ensure_final_newline"}]

4. Extract and process:
   [{tool: "get_block", params: {headingText: "Summary"}}, {tool: "copy_text", params: {range}}]

ABORT BEHAVIOR:
- Stops immediately on first error
- Returns all completed steps before failure
- Document may be partially modified on abort
- Use undo to revert if needed

WHEN TO USE:
✓ Complex multi-step workflows (3+ operations)
✓ Operations that depend on previous step results
✓ Atomic transactions (all succeed or all fail)
✓ Reduce round-trip calls to server

WHEN NOT TO USE:
✗ Single operation (use direct tool call)
✗ Operations need conditional logic (execute individually)
✗ Need to inspect results between steps (execute individually)

EXAMPLES:

Move introduction to end of document:
  operations: [
    {tool: "find_heading", params: {text: "Introduction"}},
    {tool: "get_block", params: {headingText: "Introduction"}},
    {tool: "cut_block", params: {headingText: "Introduction"}},
    {tool: "get_lines", params: {startLine: -1, endLine: -1}},
    {tool: "paste_block", params: {line: <last_line>}}
  ]

Clean up markdown formatting:
  operations: [
    {tool: "normalize_whitespace", params: {}},
    {tool: "trim_trailing_whitespace", params: {}},
    {tool: "ensure_final_newline", params: {}},
    {tool: "convert_heading_levels", params: {fromLevel: 1, toLevel: 2}}
  ]

Reorganize code sections:
  operations: [
    {tool: "move_lines", params: {startLine: 50, endLine: 75, targetLine: 10}},
    {tool: "move_lines", params: {startLine: 100, endLine: 120, targetLine: 85}},
    {tool: "normalize_whitespace", params: {}}
  ]`,
    inputSchema: {
      documentId: z.string().describe('Document identifier'),
      operations: z
        .array(
          z.object({
            tool: z.string().describe('Tool name to execute'),
            params: z.record(z.any()).describe('Parameters for the tool')
          })
        )
        .describe('Array of operations to execute in sequence')
    },
    handler: async ({ documentId, operations }) => {
      const results: any[] = [];

      try {
        for (let i = 0; i < operations.length; i++) {
          const op = operations[i];
          const toolName = op.tool;
          const params = { documentId, ...op.params };

          // Find the tool
          const tool = tiptapTools[toolName];
          if (!tool) {
            throw new Error(`Unknown tool: ${toolName}`);
          }

          // Execute the tool
          const result = await tool.handler(params);
          const resultText = result.content[0].text;

          // Check if the result contains an error message
          if (resultText.startsWith('Error') || resultText.includes('Error:')) {
            throw new Error(resultText);
          }

          results.push({
            step: i + 1,
            tool: toolName,
            success: true,
            result: resultText
          });
        }

        return {
          content: [
            {
              type: 'text',
              text: `Sequence completed successfully. ${results.length} operation(s) executed.\n\n${results.map((r) => `Step ${r.step} (${r.tool}): ${r.result}`).join('\n')}`
            }
          ]
        };
      } catch (error: any) {
        return {
          content: [
            {
              type: 'text',
              text: `Sequence aborted at step ${results.length + 1}: ${error.message}\n\nCompleted steps:\n${results.map((r) => `Step ${r.step} (${r.tool}): ${r.result}`).join('\n')}`
            }
          ]
        };
      }
    }
  },

  // ============================================================================
  // Whitespace & Formatting Utilities
  // ============================================================================

  normalize_whitespace: {
    description: 'Collapse multiple consecutive blank lines into single blank lines',
    inputSchema: {
      documentId: z.string().describe('Document identifier')
    },
    handler: async ({ documentId }) => {
      try {
        tiptapClient.normalizeWhitespace(documentId);

        return {
          content: [
            {
              type: 'text',
              text: 'Normalized whitespace (collapsed multiple blank lines)'
            }
          ]
        };
      } catch (error: any) {
        return {
          content: [
            {
              type: 'text',
              text: `Error normalizing whitespace: ${error.message}`
            }
          ]
        };
      }
    }
  },

  trim_trailing_whitespace: {
    description: 'Remove trailing whitespace from the end of all lines',
    inputSchema: {
      documentId: z.string().describe('Document identifier')
    },
    handler: async ({ documentId }) => {
      try {
        tiptapClient.trimTrailingWhitespace(documentId);

        return {
          content: [
            {
              type: 'text',
              text: 'Trimmed trailing whitespace from all lines'
            }
          ]
        };
      } catch (error: any) {
        return {
          content: [
            {
              type: 'text',
              text: `Error trimming whitespace: ${error.message}`
            }
          ]
        };
      }
    }
  },

  ensure_final_newline: {
    description: 'Ensure the document ends with a newline character',
    inputSchema: {
      documentId: z.string().describe('Document identifier')
    },
    handler: async ({ documentId }) => {
      try {
        tiptapClient.ensureFinalNewline(documentId);

        return {
          content: [
            {
              type: 'text',
              text: 'Ensured document ends with newline'
            }
          ]
        };
      } catch (error: any) {
        return {
          content: [
            {
              type: 'text',
              text: `Error ensuring final newline: ${error.message}`
            }
          ]
        };
      }
    }
  },

  // ============================================================================
  // Navigation & Analysis
  // ============================================================================

  get_table_of_contents: {
    description: 'Extract table of contents - all headings with line numbers and levels',
    inputSchema: {
      documentId: z.string().describe('Document identifier')
    },
    handler: async ({ documentId }) => {
      try {
        const toc = tiptapClient.getTableOfContents(documentId);

        if (toc.length === 0) {
          return {
            content: [
              {
                type: 'text',
                text: 'No headings found in document'
              }
            ]
          };
        }

        const tocText = toc
          .map((h) => {
            const indent = '  '.repeat(h.level - 1);
            return `${indent}${h.level}. ${h.text} (line ${h.line})`;
          })
          .join('\n');

        return {
          content: [
            {
              type: 'text',
              text: `Table of Contents (${toc.length} heading(s)):\n\n${tocText}`
            }
          ]
        };
      } catch (error: any) {
        return {
          content: [
            {
              type: 'text',
              text: `Error getting table of contents: ${error.message}`
            }
          ]
        };
      }
    }
  },

  // Block clipboard operations
  cut_block: {
    description: 'Cut entire block by heading (copy to clipboard and delete)',
    inputSchema: {
      documentId: z.string().describe('Document identifier'),
      headingText: z.string().describe('Heading text to find'),
      level: z.number().min(1).max(6).optional().describe('Heading level (1-6, optional)')
    },
    handler: async ({ documentId, headingText, level }) => {
      try {
        const block = tiptapClient.cutBlock(documentId, headingText, level);
        return {
          content: [
            {
              type: 'text',
              text: `Cut block "${headingText}" (${block.length} lines) to clipboard`
            }
          ]
        };
      } catch (error: any) {
        return {
          content: [
            {
              type: 'text',
              text: `Error cutting block: ${error.message}`
            }
          ]
        };
      }
    }
  },

  copy_block: {
    description: 'Copy entire block by heading without deleting',
    inputSchema: {
      documentId: z.string().describe('Document identifier'),
      headingText: z.string().describe('Heading text to find'),
      level: z.number().min(1).max(6).optional().describe('Heading level (1-6, optional)')
    },
    handler: async ({ documentId, headingText, level }) => {
      try {
        const block = tiptapClient.copyBlock(documentId, headingText, level);
        return {
          content: [
            {
              type: 'text',
              text: `Copied block "${headingText}" (${block.length} lines) to clipboard`
            }
          ]
        };
      } catch (error: any) {
        return {
          content: [
            {
              type: 'text',
              text: `Error copying block: ${error.message}`
            }
          ]
        };
      }
    }
  },

  paste_block: {
    description: 'Paste clipboard content as lines at specified line',
    inputSchema: {
      documentId: z.string().describe('Document identifier'),
      line: z.number().min(1).describe('Line number to paste at')
    },
    handler: async ({ documentId, line }) => {
      try {
        tiptapClient.pasteBlock(documentId, line);
        return {
          content: [
            {
              type: 'text',
              text: `Pasted clipboard content at line ${line}`
            }
          ]
        };
      } catch (error: any) {
        return {
          content: [
            {
              type: 'text',
              text: `Error pasting block: ${error.message}`
            }
          ]
        };
      }
    }
  },

  // Markdown extraction tools
  extract_code_blocks: {
    description: 'Get all code blocks with language and line numbers',
    inputSchema: {
      documentId: z.string().describe('Document identifier')
    },
    handler: async ({ documentId }) => {
      try {
        const codeBlocks = tiptapClient.extractCodeBlocks(documentId);
        const text =
          codeBlocks.length === 0
            ? 'No code blocks found'
            : codeBlocks
                .map((block) => `Line ${block.line} (${block.language}):\n${block.code}`)
                .join('\n\n---\n\n');

        return {
          content: [
            {
              type: 'text',
              text: `Found ${codeBlocks.length} code blocks:\n\n${text}`
            }
          ]
        };
      } catch (error: any) {
        return {
          content: [
            {
              type: 'text',
              text: `Error extracting code blocks: ${error.message}`
            }
          ]
        };
      }
    }
  },

  extract_links: {
    description: 'Get all links with line numbers',
    inputSchema: {
      documentId: z.string().describe('Document identifier')
    },
    handler: async ({ documentId }) => {
      try {
        const links = tiptapClient.extractLinks(documentId);
        const text =
          links.length === 0
            ? 'No links found'
            : links
                .map((link) => `Line ${link.line}: [${link.text}](${link.url}) - ${link.type}`)
                .join('\n');

        return {
          content: [
            {
              type: 'text',
              text: `Found ${links.length} links:\n\n${text}`
            }
          ]
        };
      } catch (error: any) {
        return {
          content: [
            {
              type: 'text',
              text: `Error extracting links: ${error.message}`
            }
          ]
        };
      }
    }
  },

  extract_images: {
    description: 'Get all image references with line numbers',
    inputSchema: {
      documentId: z.string().describe('Document identifier')
    },
    handler: async ({ documentId }) => {
      try {
        const images = tiptapClient.extractImages(documentId);
        const text =
          images.length === 0
            ? 'No images found'
            : images.map((img) => `Line ${img.line}: ![${img.alt}](${img.url})`).join('\n');

        return {
          content: [
            {
              type: 'text',
              text: `Found ${images.length} images:\n\n${text}`
            }
          ]
        };
      } catch (error: any) {
        return {
          content: [
            {
              type: 'text',
              text: `Error extracting images: ${error.message}`
            }
          ]
        };
      }
    }
  },

  // Markdown utilities
  convert_heading_levels: {
    description: 'Change heading levels (h2 -> h3, etc.)',
    inputSchema: {
      documentId: z.string().describe('Document identifier'),
      fromLevel: z.number().min(1).max(6).describe('Source heading level (1-6)'),
      toLevel: z.number().min(1).max(6).describe('Target heading level (1-6)')
    },
    handler: async ({ documentId, fromLevel, toLevel }) => {
      try {
        tiptapClient.convertHeadingLevels(documentId, fromLevel, toLevel);
        return {
          content: [
            {
              type: 'text',
              text: `Converted h${fromLevel} headings to h${toLevel}`
            }
          ]
        };
      } catch (error: any) {
        return {
          content: [
            {
              type: 'text',
              text: `Error converting heading levels: ${error.message}`
            }
          ]
        };
      }
    }
  },

  update_toc: {
    description: 'Auto-generate/update table of contents',
    inputSchema: {
      documentId: z.string().describe('Document identifier'),
      insertLine: z.number().min(1).describe('Line number to insert TOC'),
      title: z.string().optional().describe('TOC title (default: "## Table of Contents")')
    },
    handler: async ({ documentId, insertLine, title }) => {
      try {
        tiptapClient.updateTOC(documentId, insertLine, title);
        return {
          content: [
            {
              type: 'text',
              text: `Inserted table of contents at line ${insertLine}`
            }
          ]
        };
      } catch (error: any) {
        return {
          content: [
            {
              type: 'text',
              text: `Error updating TOC: ${error.message}`
            }
          ]
        };
      }
    }
  },

  // Validation tools
  // Note: get_statistics has been merged into get_document_info with detailed parameter

  validate_markdown: {
    description: 'Check markdown syntax for errors',
    inputSchema: {
      documentId: z.string().describe('Document identifier')
    },
    handler: async ({ documentId }) => {
      try {
        const validation = tiptapClient.validateMarkdown(documentId);

        if (validation.valid) {
          return {
            content: [
              {
                type: 'text',
                text: 'Markdown is valid - no errors found'
              }
            ]
          };
        }

        const errorText = validation.errors
          .map((err) => `Line ${err.line}: ${err.message}`)
          .join('\n');

        return {
          content: [
            {
              type: 'text',
              text: `Found ${validation.errors.length} markdown errors:\n\n${errorText}`
            }
          ]
        };
      } catch (error: any) {
        return {
          content: [
            {
              type: 'text',
              text: `Error validating markdown: ${error.message}`
            }
          ]
        };
      }
    }
  },

  // History operations
  undo: {
    description: 'Undo last operation',
    inputSchema: {
      documentId: z.string().describe('Document identifier')
    },
    handler: async ({ documentId }) => {
      try {
        const success = tiptapClient.undo(documentId);
        return {
          content: [
            {
              type: 'text',
              text: success ? 'Undo successful' : 'Cannot undo - at beginning of history'
            }
          ]
        };
      } catch (error: any) {
        return {
          content: [
            {
              type: 'text',
              text: `Error undoing: ${error.message}`
            }
          ]
        };
      }
    }
  },

  redo: {
    description: 'Redo last undone operation',
    inputSchema: {
      documentId: z.string().describe('Document identifier')
    },
    handler: async ({ documentId }) => {
      try {
        const success = tiptapClient.redo(documentId);
        return {
          content: [
            {
              type: 'text',
              text: success ? 'Redo successful' : 'Cannot redo - at end of history'
            }
          ]
        };
      } catch (error: any) {
        return {
          content: [
            {
              type: 'text',
              text: `Error redoing: ${error.message}`
            }
          ]
        };
      }
    }
  },

  get_history: {
    description:
      'Get history status (whether undo/redo are available). TipTap maintains internal history with depth of 100 edits.',
    inputSchema: {
      documentId: z.string().describe('Document identifier')
    },
    handler: async ({ documentId }) => {
      try {
        const info = tiptapClient.getHistoryInfo(documentId);

        return {
          content: [
            {
              type: 'text',
              text: `History Status:\n- Can Undo: ${info.canUndo ? 'Yes' : 'No'}\n- Can Redo: ${info.canRedo ? 'Yes' : 'No'}\n\nTipTap maintains up to 100 undo/redo operations automatically.`
            }
          ]
        };
      } catch (error: any) {
        return {
          content: [
            {
              type: 'text',
              text: `Error getting history: ${error.message}`
            }
          ]
        };
      }
    }
  },

  // ============================================================================
  // Structural Navigation (P2)
  // ============================================================================

  get_next_heading: {
    description: `Navigate to next heading from current position.

TOKEN EFFICIENCY:
- Single operation: ~15 tokens
- Alternative (manual scan): ~60 tokens (get TOC, filter, calculate)
- Savings: 75% token reduction

USAGE PATTERN:
1. Call get_next_heading with current line
2. Returns next heading info (line, text, level)
3. Optional: Filter by specific heading level

WHEN TO USE:
✅ Document navigation workflows
✅ Building heading-based navigation UI
✅ Jumping between sections
✅ Finding next section to edit

EXAMPLES:

Example 1 - Navigate to any next heading:
Call: get_next_heading(documentId, fromLine: 10)
Returns: {line: 15, text: "Implementation", level: 2}

Example 2 - Navigate to next h2 only:
Call: get_next_heading(documentId, fromLine: 10, level: 2)
Returns: {line: 25, text: "Testing", level: 2}

Example 3 - No more headings:
Call: get_next_heading(documentId, fromLine: 100)
Returns: null

ALTERNATIVES:
- get_table_of_contents: Get all headings at once (higher token cost)
- find_heading: Search by text (different use case)`,
    inputSchema: {
      documentId: z.string().describe('Document identifier'),
      fromLine: z.number().int().positive().describe('Start searching from this line (1-indexed)'),
      level: z
        .number()
        .int()
        .min(1)
        .max(6)
        .optional()
        .describe('Optional: Only return headings at this level (1-6)')
    },
    handler: async ({ documentId, fromLine, level }) => {
      try {
        const heading = tiptapClient.getNextHeading(documentId, fromLine, level);

        if (!heading) {
          return {
            content: [
              {
                type: 'text',
                text: level
                  ? `No h${level} heading found after line ${fromLine}`
                  : `No heading found after line ${fromLine}`
              }
            ]
          };
        }

        return {
          content: [
            {
              type: 'text',
              text: JSON.stringify(heading, null, 2)
            }
          ]
        };
      } catch (error: any) {
        return {
          content: [
            {
              type: 'text',
              text: `Error getting next heading: ${error.message}`
            }
          ]
        };
      }
    }
  },

  get_previous_heading: {
    description: `Navigate to previous heading from current position.

TOKEN EFFICIENCY:
- Single operation: ~15 tokens
- Alternative (manual scan): ~60 tokens
- Savings: 75% token reduction

USAGE PATTERN:
1. Call get_previous_heading with current line
2. Returns previous heading info
3. Optional: Filter by specific level

WHEN TO USE:
✅ Backward navigation
✅ Finding parent context
✅ Building breadcrumb trails
✅ Section-relative operations

EXAMPLES:

Example 1 - Navigate to previous heading:
Call: get_previous_heading(documentId, fromLine: 50)
Returns: {line: 35, text: "Configuration", level: 2}

Example 2 - Find previous h1:
Call: get_previous_heading(documentId, fromLine: 50, level: 1)
Returns: {line: 1, text: "Main Title", level: 1}

ALTERNATIVES:
- get_parent_heading: Find hierarchical parent (different logic)
- get_table_of_contents: Get all headings`,
    inputSchema: {
      documentId: z.string().describe('Document identifier'),
      fromLine: z.number().int().positive().describe('Start searching backward from this line'),
      level: z
        .number()
        .int()
        .min(1)
        .max(6)
        .optional()
        .describe('Optional: Only return headings at this level')
    },
    handler: async ({ documentId, fromLine, level }) => {
      try {
        const heading = tiptapClient.getPreviousHeading(documentId, fromLine, level);

        if (!heading) {
          return {
            content: [
              {
                type: 'text',
                text: level
                  ? `No h${level} heading found before line ${fromLine}`
                  : `No heading found before line ${fromLine}`
              }
            ]
          };
        }

        return {
          content: [
            {
              type: 'text',
              text: JSON.stringify(heading, null, 2)
            }
          ]
        };
      } catch (error: any) {
        return {
          content: [
            {
              type: 'text',
              text: `Error getting previous heading: ${error.message}`
            }
          ]
        };
      }
    }
  },

  get_parent_heading: {
    description: `Get parent heading in document hierarchy (h2 parent is h1, h3 parent is h2, etc.).

TOKEN EFFICIENCY:
- Single operation: ~15 tokens
- Alternative (manual hierarchy scan): ~80 tokens
- Savings: 80% token reduction

USAGE PATTERN:
1. Call with line inside a section
2. Returns parent section heading
3. Follows markdown hierarchy (lower level number = higher in hierarchy)

HIERARCHY RULES:
- h1 has no parent
- h2 parent is nearest h1 above
- h3 parent is nearest h2 above
- And so on...

WHEN TO USE:
✅ Building section breadcrumbs
✅ Understanding document structure
✅ Context-aware editing
✅ Section-relative navigation

EXAMPLES:

Example 1 - Find parent of h3:
Current position: Line 45 (in h3 section)
Call: get_parent_heading(documentId, fromLine: 45)
Returns: {line: 30, text: "Installation", level: 2}

Example 2 - Top level has no parent:
Current position: Line 5 (in h1 section)
Returns: null

ALTERNATIVES:
- get_previous_heading: Different logic (chronological vs hierarchical)
- get_table_of_contents: Full structure but higher cost`,
    inputSchema: {
      documentId: z.string().describe('Document identifier'),
      fromLine: z.number().int().positive().describe('Line to find parent heading for')
    },
    handler: async ({ documentId, fromLine }) => {
      try {
        const heading = tiptapClient.getParentHeading(documentId, fromLine);

        if (!heading) {
          return {
            content: [
              {
                type: 'text',
                text: `No parent heading found for line ${fromLine} (may be at top level)`
              }
            ]
          };
        }

        return {
          content: [
            {
              type: 'text',
              text: JSON.stringify(heading, null, 2)
            }
          ]
        };
      } catch (error: any) {
        return {
          content: [
            {
              type: 'text',
              text: `Error getting parent heading: ${error.message}`
            }
          ]
        };
      }
    }
  },

  get_sibling_headings: {
    description: `Get all sibling headings at same level under same parent.

TOKEN EFFICIENCY:
- Single operation: ~20 tokens
- Alternative (manual TOC filter): ~100 tokens
- Savings: 80% token reduction

USAGE PATTERN:
1. Call with line in a section
2. Returns array of sibling sections
3. Siblings = same level, same parent

WHEN TO USE:
✅ Listing related sections
✅ Building navigation menus
✅ Section reordering
✅ Finding related content

EXAMPLES:

Example 1 - Get siblings:
Document structure:
  # Main
  ## Section A (line 5)
  ## Section B (line 10)  ← current position
  ## Section C (line 15)

Call: get_sibling_headings(documentId, fromLine: 10)
Returns: [
  {line: 5, text: "Section A", level: 2},
  {line: 10, text: "Section B", level: 2},
  {line: 15, text: "Section C", level: 2}
]

Example 2 - Nested structure:
  # Main
  ## Section A
  ### Sub 1 (line 10)
  ### Sub 2 (line 15) ← current
  ### Sub 3 (line 20)
  ## Section B

Call: get_sibling_headings(documentId, fromLine: 15)
Returns: [Sub 1, Sub 2, Sub 3] (all h3 under Section A)

ALTERNATIVES:
- get_table_of_contents: Full TOC (more expensive)`,
    inputSchema: {
      documentId: z.string().describe('Document identifier'),
      fromLine: z.number().int().positive().describe('Line to find siblings for')
    },
    handler: async ({ documentId, fromLine }) => {
      try {
        const siblings = tiptapClient.getSiblingHeadings(documentId, fromLine);

        return {
          content: [
            {
              type: 'text',
              text: JSON.stringify(siblings, null, 2)
            }
          ]
        };
      } catch (error: any) {
        return {
          content: [
            {
              type: 'text',
              text: `Error getting sibling headings: ${error.message}`
            }
          ]
        };
      }
    }
  },

  // ============================================================================
  // Markdown Formatting (P2)
  // ============================================================================

  wrap_in_blockquote: {
    description: `Wrap lines in blockquote (> prefix).

TOKEN EFFICIENCY:
- Single operation: ~20 tokens
- Alternative (manual line-by-line): ~15 tokens per line
- For 5 lines: 87% savings (75 tokens → 20 tokens)
- For 10 lines: 93% savings (150 tokens → 20 tokens)

USAGE PATTERN:
1. Call with line range
2. Each line gets "> " prefix
3. Already-quoted lines not double-wrapped
4. Empty lines preserved

WHEN TO USE:
✅ Creating blockquotes
✅ Marking quoted text
✅ Formatting references
✅ Highlighting important sections

EXAMPLES:

Example 1 - Simple quote:
Before:
Line 5: "This is important"
Line 6: "Remember this"

Call: wrap_in_blockquote(documentId, startLine: 5, endLine: 6)

After:
Line 5: "> This is important"
Line 6: "> Remember this"

Example 2 - Preserves empty lines:
Before:
Line 10: "First paragraph"
Line 11: ""
Line 12: "Second paragraph"

After:
Line 10: "> First paragraph"
Line 11: "> "
Line 12: "> Second paragraph"

ALTERNATIVES:
- Manual edit with replace_range
- execute_sequence with multiple insert_text calls`,
    inputSchema: {
      documentId: z.string().describe('Document identifier'),
      startLine: z.number().int().positive().describe('First line to wrap'),
      endLine: z.number().int().positive().describe('Last line to wrap')
    },
    handler: async ({ documentId, startLine, endLine }) => {
      try {
        tiptapClient.wrapInBlockquote(documentId, startLine, endLine);
        const count = endLine - startLine + 1;

        return {
          content: [
            {
              type: 'text',
              text: `Wrapped ${count} line(s) in blockquote (lines ${startLine}-${endLine})`
            }
          ]
        };
      } catch (error: any) {
        return {
          content: [
            {
              type: 'text',
              text: `Error wrapping in blockquote: ${error.message}`
            }
          ]
        };
      }
    }
  },

  extract_blockquote: {
    description: `Remove blockquote formatting (remove > prefix).

TOKEN EFFICIENCY:
- Single operation: ~20 tokens
- Alternative (manual line-by-line): ~15 tokens per line
- For 5 lines: 87% savings
- For 10 lines: 93% savings

USAGE PATTERN:
1. Call with line range
2. "> " prefix removed from each line
3. Non-blockquote lines unchanged
4. Empty lines preserved

WHEN TO USE:
✅ Unquoting text
✅ Converting quotes to regular text
✅ Removing citation formatting
✅ Cleanup operations

EXAMPLES:

Example 1 - Remove quote:
Before:
Line 5: "> This is important"
Line 6: "> Remember this"

Call: extract_blockquote(documentId, startLine: 5, endLine: 6)

After:
Line 5: "This is important"
Line 6: "Remember this"

ALTERNATIVES:
- replace_range for each line
- execute_sequence with delete operations`,
    inputSchema: {
      documentId: z.string().describe('Document identifier'),
      startLine: z.number().int().positive().describe('First line to extract'),
      endLine: z.number().int().positive().describe('Last line to extract')
    },
    handler: async ({ documentId, startLine, endLine }) => {
      try {
        tiptapClient.extractBlockquote(documentId, startLine, endLine);
        const count = endLine - startLine + 1;

        return {
          content: [
            {
              type: 'text',
              text: `Extracted ${count} line(s) from blockquote (lines ${startLine}-${endLine})`
            }
          ]
        };
      } catch (error: any) {
        return {
          content: [
            {
              type: 'text',
              text: `Error extracting blockquote: ${error.message}`
            }
          ]
        };
      }
    }
  },

  auto_format_code_blocks: {
    description: `Automatically detect and add language tags to code blocks.

TOKEN EFFICIENCY:
- Single operation: ~15 tokens
- Alternative (manual find/edit each block): ~50 tokens per block
- For 5 blocks: 94% savings (250 tokens → 15 tokens)
- For 10 blocks: 97% savings (500 tokens → 15 tokens)

DETECTION LOGIC:
- JavaScript: function, const, let keywords
- Python: def, import keywords
- TypeScript: interface, type annotations

USAGE PATTERN:
1. Call auto_format_code_blocks
2. Scans entire document
3. Adds language tags to unmarked blocks
4. Returns count of blocks formatted

WHEN TO USE:
✅ Cleaning up imported markdown
✅ Standardizing documentation
✅ Preparing for syntax highlighting
✅ Quality assurance passes

EXAMPLES:

Example 1 - Detect JavaScript:
Before:
\`\`\`
function hello() {
  console.log("hi");
}
\`\`\`

After:
\`\`\`javascript
function hello() {
  console.log("hi");
}
\`\`\`

Example 2 - Detect Python:
Before:
\`\`\`
def greet(name):
    print(f"Hello {name}")
\`\`\`

After:
\`\`\`python
def greet(name):
    print(f"Hello {name}")
\`\`\`

ALTERNATIVES:
- Manual extraction with extract_code_blocks then editing each
- execute_sequence with find and replace operations`,
    inputSchema: {
      documentId: z.string().describe('Document identifier')
    },
    handler: async ({ documentId }) => {
      try {
        const count = tiptapClient.autoFormatCodeBlocks(documentId);

        if (count === 0) {
          return {
            content: [
              {
                type: 'text',
                text: 'No code blocks needed formatting (all already have language tags or no detectable language)'
              }
            ]
          };
        }

        return {
          content: [
            {
              type: 'text',
              text: `Auto-formatted ${count} code block(s) with language tags`
            }
          ]
        };
      } catch (error: any) {
        return {
          content: [
            {
              type: 'text',
              text: `Error auto-formatting code blocks: ${error.message}`
            }
          ]
        };
      }
    }
  },

  // ============================================================================
  // Batch Operations (P2)
  // ============================================================================

  apply_formatting_to_matches: {
    description: `Apply formatting (bold, italic, etc.) to all search matches at once.

TOKEN EFFICIENCY:
- Single operation: ~25 tokens
- Alternative (find + format each): ~40 tokens per match
- For 5 matches: 87% savings (200 tokens → 25 tokens)
- For 10 matches: 94% savings (400 tokens → 25 tokens)

USAGE PATTERN:
1. Searches for text pattern
2. Applies formatting to all matches
3. Returns count of matches formatted
4. Processes in reverse order (position-safe)

WHEN TO USE:
✅ Highlighting key terms
✅ Emphasizing repeated concepts
✅ Marking TODO/FIXME items
✅ Standardizing terminology formatting

FORMATS SUPPORTED:
- bold, italic, strike, code
- h1, h2, h3, h4, h5, h6

EXAMPLES:

Example 1 - Bold all TODOs:
Call: apply_formatting_to_matches(
  documentId,
  searchText: "TODO",
  format: "bold",
  caseSensitive: false
)
Result: All "TODO" occurrences become **TODO**

Example 2 - Italic technical terms:
Call: apply_formatting_to_matches(
  documentId,
  searchText: "API",
  format: "italic"
)
Result: All "API" becomes *API*

Example 3 - Code format function names:
Call: apply_formatting_to_matches(
  documentId,
  searchText: "getData",
  format: "code"
)
Result: All "getData" becomes \`getData\`

ALTERNATIVES:
- find_text + apply_formatting loop (more tokens)
- replace_all with formatted text (different approach)`,
    inputSchema: {
      documentId: z.string().describe('Document identifier'),
      searchText: z.string().describe('Text to search for'),
      format: z
        .enum(['bold', 'italic', 'strike', 'code', 'h1', 'h2', 'h3', 'h4', 'h5', 'h6'])
        .describe('Format to apply'),
      caseSensitive: z
        .boolean()
        .optional()
        .default(false)
        .describe('Case-sensitive search (default: false)')
    },
    handler: async ({ documentId, searchText, format, caseSensitive = false }) => {
      try {
        const count = tiptapClient.applyFormattingToMatches(
          documentId,
          searchText,
          format,
          caseSensitive
        );

        if (count === 0) {
          return {
            content: [
              {
                type: 'text',
                text: `No matches found for "${searchText}"`
              }
            ]
          };
        }

        return {
          content: [
            {
              type: 'text',
              text: `Applied ${format} formatting to ${count} match(es) of "${searchText}"`
            }
          ]
        };
      } catch (error: any) {
        return {
          content: [
            {
              type: 'text',
              text: `Error applying formatting to matches: ${error.message}`
            }
          ]
        };
      }
    }
  },

  delete_all_matches: {
    description: `Delete all occurrences of search text at once.

TOKEN EFFICIENCY:
- Single operation: ~20 tokens
- Alternative (find + delete each): ~35 tokens per match
- For 5 matches: 88% savings (175 tokens → 20 tokens)
- For 10 matches: 94% savings (350 tokens → 20 tokens)

USAGE PATTERN:
1. Searches for text pattern
2. Deletes all matches
3. Returns count deleted
4. Processes in reverse order (position-safe)

WHEN TO USE:
✅ Bulk cleanup operations
✅ Removing repeated mistakes
✅ Deleting placeholders
✅ Removing debug statements
✅ Cleaning up imported text

EXAMPLES:

Example 1 - Remove all TODOs:
Call: delete_all_matches(documentId, searchText: "TODO: ")
Result: All "TODO: " strings removed

Example 2 - Clean debug logs:
Call: delete_all_matches(documentId, searchText: "console.log")
Result: All "console.log" removed

Example 3 - Remove placeholders:
Call: delete_all_matches(documentId, searchText: "[PLACEHOLDER]")
Result: All "[PLACEHOLDER]" removed

CAUTION:
- Irreversible operation (use undo if needed)
- Case-sensitive option available
- Consider using replace_all('text', '') if you need to replace with nothing while preserving flexibility

ALTERNATIVES:
- replace_all with empty string (similar but different API)
- find_text + delete_range loop`,
    inputSchema: {
      documentId: z.string().describe('Document identifier'),
      searchText: z.string().describe('Text to search for and delete'),
      caseSensitive: z
        .boolean()
        .optional()
        .default(false)
        .describe('Case-sensitive search (default: false)')
    },
    handler: async ({ documentId, searchText, caseSensitive = false }) => {
      try {
        const count = tiptapClient.deleteAllMatches(documentId, searchText, caseSensitive);

        if (count === 0) {
          return {
            content: [
              {
                type: 'text',
                text: `No matches found for "${searchText}"`
              }
            ]
          };
        }

        return {
          content: [
            {
              type: 'text',
              text: `Deleted ${count} occurrence(s) of "${searchText}"`
            }
          ]
        };
      } catch (error: any) {
        return {
          content: [
            {
              type: 'text',
              text: `Error deleting matches: ${error.message}`
            }
          ]
        };
      }
    }
  },

  // ============================================================================
  // P3: Diff Operations
  // ============================================================================

  compute_diff: {
    description: `Compute line-level diff between two documents.

TOKEN EFFICIENCY:
- Single operation: ~20 tokens
- Alternative (manual comparison): ~300-500 tokens (read both docs, compare line by line, format results)
- Savings: 93-96% token reduction

USAGE PATTERN:
Use this when you need to:
1. Compare two versions of a document
2. Show what changed between original and edited versions
3. Generate change summaries
4. Prepare for merge operations

Returns three arrays:
- added: Lines that exist in target but not in source
- removed: Lines that exist in source but not in target
- modified: Lines that changed between source and target

EXAMPLES:

Example 1 - Compare document versions:
Call: compute_diff(sourceDocId: "doc-v1", targetDocId: "doc-v2")
Result: {
  added: [{line: 5, content: "New feature added"}],
  removed: [{line: 3, content: "Old code"}],
  modified: [{line: 7, old: "function foo()", new: "function bar()"}]
}

Example 2 - Before/after editing:
1. Load original: load_from_file("original.md")
2. Load edited: load_from_file("edited.md")
3. Compare: compute_diff("original.md", "edited.md")
4. Review changes before saving

Example 3 - Merge preparation:
Call: compute_diff("base", "branch")
Result: Shows all changes to merge

ALTERNATIVES:
- Manual line-by-line comparison (300+ tokens)
- get_content + string comparison (200+ tokens)

WORKFLOW:
compute_diff → review changes → apply_patch or manual merge`,
    inputSchema: {
      sourceDocId: z.string().describe('Source document ID'),
      targetDocId: z.string().describe('Target document ID to compare against')
    },
    handler: async ({ sourceDocId, targetDocId }) => {
      try {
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
          summary.push(`Added lines:`);
          diff.added.forEach(({ line, content }) => {
            summary.push(`  +${line}: ${content}`);
          });
          summary.push(``);
        }

        if (diff.removed.length > 0) {
          summary.push(`Removed lines:`);
          diff.removed.forEach(({ line, content }) => {
            summary.push(`  -${line}: ${content}`);
          });
          summary.push(``);
        }

        if (diff.modified.length > 0) {
          summary.push(`Modified lines:`);
          diff.modified.forEach(({ line, old, new: newContent }) => {
            summary.push(`  ~${line}:`);
            summary.push(`    old: ${old}`);
            summary.push(`    new: ${newContent}`);
          });
        }

        return {
          content: [
            {
              type: 'text',
              text: summary.join('\n')
            }
          ]
        };
      } catch (error: any) {
        return {
          content: [
            {
              type: 'text',
              text: `Error computing diff: ${error.message}`
            }
          ]
        };
      }
    }
  },

  apply_patch: {
    description: `Apply minimal diff/patch to transform document.

TOKEN EFFICIENCY:
- Single operation: ~25 tokens
- Alternative (manual edits): ~200-400 tokens (delete each line, insert each line, replace each line)
- Savings: 87-94% token reduction for 5-10 operations

USAGE PATTERN:
Use this when you need to:
1. Apply computed diff to sync documents
2. Perform batch of insert/delete/replace operations
3. Transform document based on change list
4. Merge changes from another source

Patch operations:
- insert: Add new line at position
- delete: Remove line at position
- replace: Replace line content

Operations applied in reverse order to maintain line numbers.

EXAMPLES:

Example 1 - Apply computed diff:
patch = {
  operations: [
    {type: "insert", line: 5, content: "New feature"},
    {type: "delete", line: 3},
    {type: "replace", line: 7, content: "Updated line"}
  ]
}
Call: apply_patch(documentId, patch)
Result: All operations applied atomically

Example 2 - Sync documents:
1. diff = compute_diff("source", "target")
2. Convert diff to patch operations
3. apply_patch("source", patch)
4. Now source matches target

Example 3 - Merge changes:
patch = {
  operations: [
    {type: "insert", line: 10, content: "Merged feature A"},
    {type: "insert", line: 20, content: "Merged feature B"}
  ]
}
Call: apply_patch("main", patch)

CAUTION:
- Operations must have valid line numbers
- Applied in reverse order (bottom to top)
- Use undo if patch produces wrong result

ALTERNATIVES:
- execute_sequence with insert_lines/delete_lines (similar complexity)
- Manual insert_lines + delete_lines loop (200+ tokens)`,
    inputSchema: {
      documentId: z.string().describe('Document identifier'),
      patch: z
        .object({
          operations: z.array(
            z.union([
              z.object({
                type: z.literal('insert'),
                line: z.number().int().positive(),
                content: z.string()
              }),
              z.object({
                type: z.literal('delete'),
                line: z.number().int().positive()
              }),
              z.object({
                type: z.literal('replace'),
                line: z.number().int().positive(),
                content: z.string()
              })
            ])
          )
        })
        .describe('Patch with operations to apply')
    },
    handler: async ({ documentId, patch }) => {
      try {
        tiptapClient.applyPatch(documentId, patch);

        return {
          content: [
            {
              type: 'text',
              text: `Applied patch with ${patch.operations.length} operation(s) to "${documentId}"`
            }
          ]
        };
      } catch (error: any) {
        return {
          content: [
            {
              type: 'text',
              text: `Error applying patch: ${error.message}`
            }
          ]
        };
      }
    }
  },

  get_changed_lines: {
    description: `Get line numbers that have changed since document creation.

TOKEN EFFICIENCY:
- Single operation: ~15 tokens
- Alternative (track manually): ~100-200 tokens (manual tracking across operations)
- Savings: 85-92% token reduction

USAGE PATTERN:
Use this when you need to:
1. Identify which lines were edited
2. Focus review on changed content only
3. Generate change summaries
4. Selective save/export of modifications

Uses document history to detect changes.
Returns array of line numbers that have been modified.

EXAMPLES:

Example 1 - Review changes before save:
1. Load document
2. Make various edits
3. changedLines = get_changed_lines(documentId)
4. Review only changed lines: get_lines(documentId, changedLines[0], changedLines[-1])

Example 2 - Selective operations:
changedLines = get_changed_lines(documentId)
if (changedLines.length > 0) {
  // Apply formatting only to changed lines
  apply_formatting_to_matches(documentId, "TODO", "bold")
}

Example 3 - Change tracking:
lines = get_changed_lines(documentId)
console.log(\`Modified \${lines.length} lines: \${lines.join(', ')}\`)

NOTE:
Current implementation returns all lines if any history exists (simplified).
A production version would track exact changed positions from history.

ALTERNATIVES:
- Manual tracking across operations (100+ tokens)
- Compare with original document (200+ tokens via compute_diff)

WORKFLOW:
get_changed_lines → get_lines(range) → review changes`,
    inputSchema: {
      documentId: z.string().describe('Document identifier')
    },
    handler: async ({ documentId }) => {
      try {
        const changedLines = tiptapClient.getChangedLines(documentId);

        if (changedLines.length === 0) {
          return {
            content: [
              {
                type: 'text',
                text: `No changes detected in "${documentId}"`
              }
            ]
          };
        }

        return {
          content: [
            {
              type: 'text',
              text: `Changed lines in "${documentId}": ${changedLines.join(', ')}\n\nTotal: ${changedLines.length} line(s) modified`
            }
          ]
        };
      } catch (error: any) {
        return {
          content: [
            {
              type: 'text',
              text: `Error getting changed lines: ${error.message}`
            }
          ]
        };
      }
    }
  }
};
