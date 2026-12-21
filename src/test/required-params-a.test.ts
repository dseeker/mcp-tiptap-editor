import { describe, it, expect } from 'bun:test';
import { UserError } from 'fastmcp';
import { editTool } from '../tools/edit.js';
import { clipboardTool } from '../tools/clipboard.js';
import { searchTool } from '../tools/search.js';
import { navigateTool } from '../tools/navigate.js';

type Tool = { handler: (a: never) => Promise<unknown> };
const cases: Record<string, [Tool, string[]]> = {
  edit: [
    editTool,
    [
      'insert_text',
      'delete_range',
      'replace_range',
      'replace_all',
      'get_text_range',
      'get_lines',
      'insert_lines',
      'delete_lines',
      'move_lines'
    ]
  ],
  clipboard: [
    clipboardTool,
    ['cut_text', 'copy_text', 'paste_text', 'cut_block', 'copy_block', 'paste_block']
  ],
  search: [searchTool, ['find_text', 'find_heading', 'format_matches', 'delete_matches']],
  navigate: [
    navigateTool,
    [
      'get_next',
      'get_previous',
      'get_parent',
      'get_siblings',
      'get_boundaries',
      'get_block',
      'move_block',
      'select_paragraph',
      'select_word',
      'expand_selection'
    ]
  ]
};

describe('required params', () => {
  for (const [tool, [t, ops]] of Object.entries(cases)) {
    for (const operation of ops) {
      it(`${tool}.${operation} rejects missing params`, async () => {
        const err = await t.handler({ documentId: 'x', operation }).catch((e: unknown) => e);
        expect(err).toBeInstanceOf(UserError);
        expect((err as Error).message).toContain('requires:');
      });
    }
  }
});
