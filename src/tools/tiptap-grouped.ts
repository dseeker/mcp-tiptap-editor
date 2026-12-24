/**
 * TipTap Grouped Tools - Organized by operation type
 * Refactored from 65 flat tools to 9 grouped tools for better AI discoverability
 */

import { operationTools } from './registry.js';
import { sequenceTool } from './sequence.js';

/**
 * Export all grouped tools
 * Each tool is a group of related operations accessed via the 'operation' parameter
 */
export const tiptapGroupedTools = [
  operationTools.document, // Document management: load, save, get_content, get_info, list, delete, compute_diff, apply_patch
  operationTools.edit, // Text editing: insert_text, delete_range, replace_range, replace_all, get_text_range, get_lines, insert_lines, delete_lines, move_lines
  operationTools.clipboard, // Clipboard: cut_text, copy_text, paste_text, cut_block, copy_block, paste_block
  operationTools.search, // Search: find_text, find_heading, format_matches, delete_matches, get_changes
  operationTools.navigate, // Navigation: get_next, get_previous, get_parent, get_siblings, get_boundaries, get_block, move_block, select_paragraph, select_word, expand_selection
  operationTools.structure, // Structure analysis: get_toc, get_hierarchy, extract_code, extract_links, extract_images, validate, auto_format_code, update_toc, get_statistics
  operationTools.format, // Formatting: apply_style, apply_heading, convert_levels, indent, dedent, to_list, toggle_list_type, wrap_quote, extract_quote, uppercase, lowercase, titlecase, camelcase, snakecase, kebabcase, slugify, reverse, sort_lines, deduplicate_lines, normalize_whitespace, trim_trailing, ensure_newline, toggle_comment
  operationTools.section, // Sections by heading path: get, replace_body, delete, move, duplicate, swap, concat, split_by_heading
  operationTools.data, // Markdown tables/lists: table_get, set_cell, add_row, delete_row, sort_by, list_add_item, list_toggle_task, list_sort
  operationTools.history, // History: undo, redo, get_history
  sequenceTool // Batch operations: execute_sequence
];
