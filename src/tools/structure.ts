/**
 * Structure Tool Group - Analyze and extract document structure
 * Operations: get_toc, get_hierarchy, extract_code, extract_links, extract_images,
 *             validate, auto_format_code, update_toc, get_statistics
 */

import { z } from 'zod';
import type { HeadingNode } from '../tiptap/client.js';
import { errorMessage } from '../utils/error-message.js';
import { UserError } from 'fastmcp';
import { tiptapClient } from '../tiptap/client.js';
import { requireParams, type RequiredParams } from './validate.js';

const REQUIRED: RequiredParams = {
  update_toc: ['insertLine']
};

const inputSchema = z.object({
  documentId: z.string(),
  operation: z.enum([
    'get_toc',
    'get_hierarchy',
    'extract_code',
    'extract_links',
    'extract_images',
    'validate',
    'auto_format_code',
    'update_toc',
    'get_statistics'
  ]),

  // Operation-specific parameters (all optional)
  insertLine: z.number().optional(),
  title: z.string().optional().describe('TOC title (default: "## Table of Contents")')
});
type Args = Required<z.infer<typeof inputSchema>>; // required params are checked by requireParams at runtime

export const structureTool = {
  name: 'structure',
  description: `Analyze document structure. Operations:
get_toc: headings with levels and lines.
get_hierarchy: nested heading tree.
extract_code: code blocks with language and line.
extract_links: all hyperlinks.
update_toc: generate/insert a table of contents. Requires: insertLine. Optional: title.
get_statistics: detailed counts (lines, words, chars, headings...).
Example: { "operation": "update_toc", "insertLine": 2, "title": "# Table of Contents" }`,

  inputSchema,

  handler: async (args: Args) => {
    requireParams('structure', args, REQUIRED);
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
          function formatNode(node: HeadingNode, depth = 0): string {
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
    } catch (error) {
      throw new UserError(`Error in structure.${args.operation}: ${errorMessage(error)}`);
    }
  }
};
