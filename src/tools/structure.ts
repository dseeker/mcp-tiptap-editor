/**
 * Structure Tool Group - Analyze and extract document structure
 * Operations: get_toc, get_hierarchy, extract_code, extract_links, extract_images,
 *             validate, auto_format_code, update_toc, get_statistics
 */

import { z } from 'zod';
import { tiptapClient } from '../tiptap/client.js';

export const structureTool = {
  name: 'structure',
  description: `A suite of tools for analyzing and extracting the structural elements of a document. Ideal for understanding composition, validating content, and performing structure-aware operations.

---
get_toc
Extract a table of contents from the document, listing all headings with their levels and line numbers.

USE CASES
 Get a quick overview of the document's sections.
 Use as a basis for navigation.
EXAMPLE
    { "operation": "get_toc" }

---
get_hierarchy
Get the document's heading structure as a nested tree.

USE CASES
 Visualize the parent-child relationships between sections.
 Understand the document's outline.
EXAMPLE
    { "operation": "get_hierarchy" }

---
extract_code
Extract all code blocks, including their language and line number.

EXAMPLE
    { "operation": "extract_code" }

---
extract_links
Extract all hyperlinks from the document.

EXAMPLE
    { "operation": "extract_links" }

---
update_toc
Generate or update a table of contents and insert it at a specified line.

EXAMPLE
    { "operation": "update_toc", "insertLine": 2, "title": "# Table of Contents" }

---
get_statistics
Retrieve detailed statistics about the document, including counts for lines, words, characters, headings, and more.

EXAMPLE
    { "operation": "get_statistics" }`,

  inputSchema: z.object({
    documentId: z.string().describe('Document identifier'),
    operation: z
      .enum([
        'get_toc',
        'get_hierarchy',
        'extract_code',
        'extract_links',
        'extract_images',
        'validate',
        'auto_format_code',
        'update_toc',
        'get_statistics'
      ])
      .describe('Structure operation to perform'),

    // Operation-specific parameters (all optional)
    insertLine: z.number().optional().describe('Line number for update_toc'),
    title: z.string().optional().describe('TOC title (default: "## Table of Contents")')
  }),

  handler: async (args: any) => {
    try {
      const { documentId, operation } = args;

      switch (operation) {
        case 'get_toc': {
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
              return `${indent}${h.level}. Line ${h.line}: ${h.text}`;
            })
            .join('\n');

          return {
            content: [
              {
                type: 'text',
                text: `Table of Contents (${toc.length} headings):\n${tocText}`
              }
            ]
          };
        }

        case 'get_hierarchy': {
          const hierarchy = tiptapClient.getDocumentStructure(documentId);

          if (hierarchy.length === 0) {
            return {
              content: [
                {
                  type: 'text',
                  text: 'No hierarchical structure found'
                }
              ]
            };
          }

          // Format hierarchy as tree
          function formatNode(node: any, depth = 0): string {
            const indent = '  '.repeat(depth);
            let result = `${indent}${node.text} (line ${node.line}, h${node.level})\n`;
            if (node.children && node.children.length > 0) {
              for (const child of node.children) {
                result += formatNode(child, depth + 1);
              }
            }
            return result;
          }

          const tree = hierarchy.map((node) => formatNode(node)).join('');

          return {
            content: [
              {
                type: 'text',
                text: `Document Hierarchy:\n${tree}`
              }
            ]
          };
        }

        case 'extract_code': {
          const codeBlocks = tiptapClient.extractCodeBlocks(documentId);

          if (codeBlocks.length === 0) {
            return {
              content: [
                {
                  type: 'text',
                  text: 'No code blocks found'
                }
              ]
            };
          }

          const codeList = codeBlocks
            .map((block) => {
              const preview =
                block.code.length > 50 ? block.code.substring(0, 50) + '...' : block.code;
              return `  Line ${block.line} (${block.language}): ${preview}`;
            })
            .join('\n');

          return {
            content: [
              {
                type: 'text',
                text: `Found ${codeBlocks.length} code block${codeBlocks.length !== 1 ? 's' : ''}:\n${codeList}`
              }
            ]
          };
        }

        case 'extract_links': {
          const links = tiptapClient.extractLinks(documentId);

          if (links.length === 0) {
            return {
              content: [
                {
                  type: 'text',
                  text: 'No links found'
                }
              ]
            };
          }

          const linkList = links
            .map((link) => `  Line ${link.line} (${link.type}): [${link.text}](${link.url})`)
            .join('\n');

          return {
            content: [
              {
                type: 'text',
                text: `Found ${links.length} link${links.length !== 1 ? 's' : ''}:\n${linkList}`
              }
            ]
          };
        }

        case 'extract_images': {
          const images = tiptapClient.extractImages(documentId);

          if (images.length === 0) {
            return {
              content: [
                {
                  type: 'text',
                  text: 'No images found'
                }
              ]
            };
          }

          const imageList = images
            .map((img) => `  Line ${img.line}: ![${img.alt}](${img.url})`)
            .join('\n');

          return {
            content: [
              {
                type: 'text',
                text: `Found ${images.length} image${images.length !== 1 ? 's' : ''}:\n${imageList}`
              }
            ]
          };
        }

        case 'validate': {
          const validation = tiptapClient.validateMarkdown(documentId);

          if (validation.valid) {
            return {
              content: [
                {
                  type: 'text',
                  text: 'Document is valid markdown'
                }
              ]
            };
          }

          const errorList = validation.errors
            .map((err) => `  Line ${err.line}: ${err.message}`)
            .join('\n');

          return {
            content: [
              {
                type: 'text',
                text: `Found ${validation.errors.length} validation error${validation.errors.length !== 1 ? 's' : ''}:\n${errorList}`
              }
            ]
          };
        }

        case 'auto_format_code': {
          const count = tiptapClient.autoFormatCodeBlocks(documentId);

          return {
            content: [
              {
                type: 'text',
                text: `Auto-formatted ${count} code block${count !== 1 ? 's' : ''}`
              }
            ]
          };
        }

        case 'update_toc': {
          const { insertLine, title = '## Table of Contents' } = args;
          if (insertLine === undefined) throw new Error('insertLine is required for update_toc');

          tiptapClient.updateTOC(documentId, insertLine, title);

          return {
            content: [
              {
                type: 'text',
                text: `Updated table of contents at line ${insertLine}`
              }
            ]
          };
        }

        case 'get_statistics': {
          const stats = tiptapClient.getStatistics(documentId);

          return {
            content: [
              {
                type: 'text',
                text: `Document Statistics:
Lines: ${stats.lineCount}
Words: ${stats.wordCount}
Characters: ${stats.charCount}
Headings: ${stats.headingCount}
Code Blocks: ${stats.codeBlockCount}
Links: ${stats.linkCount}
Images: ${stats.imageCount}
List Items: ${stats.listItemCount}`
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
            text: `Error in structure.${args.operation}: ${error.message}`
          }
        ]
      };
    }
  }
};
