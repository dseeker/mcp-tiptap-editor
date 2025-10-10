/**
 * Integration tests for TipTap MCP Tools
 */

import { describe, test, expect, beforeEach, afterEach } from 'bun:test';
import { tiptapTools } from '../tools/tiptap';
import { tiptapClient } from '../tiptap/client';

describe('TipTap MCP Tools', () => {
  const testDocId = 'test-doc';

  afterEach(() => {
    // Cleanup
    tiptapClient.cleanup();
  });

  describe('Document Management Tools', () => {
    test('create_document should create new document', async () => {
      const result = await tiptapTools.create_document.handler({
        documentId: testDocId,
        content: 'Hello world',
        format: 'text'
      });

      expect(result.content[0].text).toContain('Created document');
      expect(result.content[0].text).toContain(testDocId);
    });

    test('create_document should handle empty content', async () => {
      const result = await tiptapTools.create_document.handler({
        documentId: testDocId
      });

      expect(result.content[0].text).toContain('Created document');
    });

    test('create_document should handle errors gracefully', async () => {
      await tiptapTools.create_document.handler({ documentId: testDocId });

      // Try creating duplicate
      const result = await tiptapTools.create_document.handler({
        documentId: testDocId
      });

      expect(result.content[0].text).toContain('Error');
    });

    test('load_document should load content', async () => {
      await tiptapTools.create_document.handler({ documentId: testDocId });

      const result = await tiptapTools.load_document.handler({
        documentId: testDocId,
        content: 'New content',
        format: 'text'
      });

      expect(result.content[0].text).toContain('Loaded content');
    });

    test('get_document_content should return content', async () => {
      await tiptapTools.create_document.handler({
        documentId: testDocId,
        content: 'Test content'
      });

      const result = await tiptapTools.get_document_content.handler({
        documentId: testDocId,
        format: 'text'
      });

      expect(result.content[0].text).toContain('Test content');
    });

    test('get_document_info should return stats', async () => {
      await tiptapTools.create_document.handler({
        documentId: testDocId,
        content: 'Line 1\nLine 2\nLine 3'
      });

      const result = await tiptapTools.get_document_info.handler({
        documentId: testDocId
      });

      const info = JSON.parse(result.content[0].text);
      expect(info.lineCount).toBe(3);
      expect(info.wordCount).toBe(6);
    });

    test('list_documents should list all active documents', async () => {
      await tiptapTools.create_document.handler({ documentId: 'doc1' });
      await tiptapTools.create_document.handler({ documentId: 'doc2' });

      const result = await tiptapTools.list_documents.handler({});

      expect(result.content[0].text).toContain('doc1');
      expect(result.content[0].text).toContain('doc2');
    });

    test('delete_document should delete document', async () => {
      await tiptapTools.create_document.handler({ documentId: testDocId });

      const result = await tiptapTools.delete_document.handler({
        documentId: testDocId
      });

      expect(result.content[0].text).toContain('Deleted');
    });
  });

  describe('Text Editing Tools', () => {
    beforeEach(async () => {
      await tiptapTools.create_document.handler({
        documentId: testDocId,
        content: 'Hello world'
      });
    });

    test('insert_text should insert at position', async () => {
      const result = await tiptapTools.insert_text.handler({
        documentId: testDocId,
        position: { line: 1, column: 7 },
        text: 'beautiful '
      });

      expect(result.content[0].text).toContain('Inserted text');

      const content = await tiptapTools.get_document_content.handler({
        documentId: testDocId,
        format: 'text'
      });
      expect(content.content[0].text).toContain('beautiful');
    });

    test('delete_range should delete text', async () => {
      const result = await tiptapTools.delete_range.handler({
        documentId: testDocId,
        range: {
          from: { line: 1, column: 7 },
          to: { line: 1, column: 12 }
        }
      });

      expect(result.content[0].text).toContain('Deleted');

      const content = await tiptapTools.get_document_content.handler({
        documentId: testDocId,
        format: 'text'
      });
      expect(content.content[0].text).toBe('Hello ');
    });

    test('replace_range should replace text', async () => {
      const result = await tiptapTools.replace_range.handler({
        documentId: testDocId,
        range: {
          from: { line: 1, column: 1 },
          to: { line: 1, column: 6 }
        },
        text: 'Goodbye'
      });

      expect(result.content[0].text).toContain('Replaced');

      const content = await tiptapTools.get_document_content.handler({
        documentId: testDocId,
        format: 'text'
      });
      expect(content.content[0].text).toContain('Goodbye');
    });

    test('get_text_in_range should return text', async () => {
      const result = await tiptapTools.get_text_in_range.handler({
        documentId: testDocId,
        range: {
          from: { line: 1, column: 1 },
          to: { line: 1, column: 6 }
        }
      });

      expect(result.content[0].text).toBe('Hello');
    });
  });

  describe('Clipboard Tools', () => {
    beforeEach(async () => {
      await tiptapTools.create_document.handler({
        documentId: testDocId,
        content: 'Hello world'
      });
    });

    test('copy_text should copy without deleting', async () => {
      const result = await tiptapTools.copy_text.handler({
        documentId: testDocId,
        range: {
          from: { line: 1, column: 1 },
          to: { line: 1, column: 6 }
        }
      });

      expect(result.content[0].text).toContain('Copied');
      expect(result.content[0].text).toContain('Hello');

      // Content should still be there
      const content = await tiptapTools.get_document_content.handler({
        documentId: testDocId,
        format: 'text'
      });
      expect(content.content[0].text).toBe('Hello world');
    });

    test('cut_text should delete and copy', async () => {
      const result = await tiptapTools.cut_text.handler({
        documentId: testDocId,
        range: {
          from: { line: 1, column: 1 },
          to: { line: 1, column: 6 }
        }
      });

      expect(result.content[0].text).toContain('Cut');
      expect(result.content[0].text).toContain('Hello');

      // Content should be deleted
      const content = await tiptapTools.get_document_content.handler({
        documentId: testDocId,
        format: 'text'
      });
      expect(content.content[0].text).toBe(' world');
    });

    test('paste_text should paste clipboard', async () => {
      // First copy
      await tiptapTools.copy_text.handler({
        documentId: testDocId,
        range: {
          from: { line: 1, column: 1 },
          to: { line: 1, column: 6 }
        }
      });

      // Then paste
      const result = await tiptapTools.paste_text.handler({
        documentId: testDocId,
        position: { line: 1, column: 12 }
      });

      expect(result.content[0].text).toContain('Pasted');

      const content = await tiptapTools.get_document_content.handler({
        documentId: testDocId,
        format: 'text'
      });
      expect(content.content[0].text).toContain('Hello');
    });

    test('paste_text should error on empty clipboard', async () => {
      const result = await tiptapTools.paste_text.handler({
        documentId: testDocId,
        position: { line: 1, column: 1 }
      });

      expect(result.content[0].text).toContain('Error');
    });
  });

  describe('Search Tools', () => {
    beforeEach(async () => {
      await tiptapTools.create_document.handler({
        documentId: testDocId,
        content: 'The quick brown fox\nThe lazy dog\nThe end'
      });
    });

    test('find_text should find all occurrences', async () => {
      const result = await tiptapTools.find_text.handler({
        documentId: testDocId,
        searchText: 'The'
      });

      expect(result.content[0].text).toContain('Found 3 occurrence');
      expect(result.content[0].text).toContain('line 1, column 1');
      expect(result.content[0].text).toContain('line 2, column 1');
      expect(result.content[0].text).toContain('line 3, column 1');
    });

    test('find_text should respect case sensitivity', async () => {
      const insensitive = await tiptapTools.find_text.handler({
        documentId: testDocId,
        searchText: 'the',
        caseSensitive: false
      });
      expect(insensitive.content[0].text).toContain('Found 3 occurrence');

      const sensitive = await tiptapTools.find_text.handler({
        documentId: testDocId,
        searchText: 'the',
        caseSensitive: true
      });
      expect(sensitive.content[0].text).toContain('No matches found');
    });

    test('find_text should handle no matches', async () => {
      const result = await tiptapTools.find_text.handler({
        documentId: testDocId,
        searchText: 'nonexistent'
      });

      expect(result.content[0].text).toContain('No matches found');
    });
  });

  describe('Formatting Tools', () => {
    beforeEach(async () => {
      await tiptapTools.create_document.handler({
        documentId: testDocId,
        content: 'Hello world'
      });
    });

    test('apply_formatting should apply bold', async () => {
      const result = await tiptapTools.apply_formatting.handler({
        documentId: testDocId,
        range: {
          from: { line: 1, column: 1 },
          to: { line: 1, column: 6 }
        },
        format: 'bold'
      });

      expect(result.content[0].text).toContain('Applied bold');
    });

    test('apply_formatting should apply heading', async () => {
      const result = await tiptapTools.apply_formatting.handler({
        documentId: testDocId,
        range: {
          from: { line: 1, column: 1 },
          to: { line: 1, column: 12 }
        },
        format: 'h1'
      });

      expect(result.content[0].text).toContain('Applied h1');
    });

    test('apply_formatting should handle errors', async () => {
      const result = await tiptapTools.apply_formatting.handler({
        documentId: testDocId,
        range: {
          from: { line: 1, column: 1 },
          to: { line: 1, column: 6 }
        },
        format: 'invalid' as any
      });

      expect(result.content[0].text).toContain('Error');
    });
  });

  describe('Complex Workflows', () => {
    test('should handle cut and paste workflow', async () => {
      await tiptapTools.create_document.handler({
        documentId: testDocId,
        content: 'Introduction\nBody\nConclusion'
      });

      // Cut "Introduction"
      await tiptapTools.cut_text.handler({
        documentId: testDocId,
        range: {
          from: { line: 1, column: 1 },
          to: { line: 1, column: 13 }
        }
      });

      // Paste after "Body"
      await tiptapTools.paste_text.handler({
        documentId: testDocId,
        position: { line: 2, column: 5 }
      });

      const content = await tiptapTools.get_document_content.handler({
        documentId: testDocId,
        format: 'text'
      });

      expect(content.content[0].text).toContain('Introduction');
    });

    test('should handle search and replace workflow', async () => {
      await tiptapTools.create_document.handler({
        documentId: testDocId,
        content: 'The algorithm works well. This algorithm is fast.'
      });

      // Find first occurrence
      const searchResult = await tiptapTools.find_text.handler({
        documentId: testDocId,
        searchText: 'algorithm'
      });

      expect(searchResult.content[0].text).toContain('line 1, column 5');

      // Replace first occurrence
      await tiptapTools.replace_range.handler({
        documentId: testDocId,
        range: {
          from: { line: 1, column: 5 },
          to: { line: 1, column: 14 }
        },
        text: 'method'
      });

      const content = await tiptapTools.get_document_content.handler({
        documentId: testDocId,
        format: 'text'
      });

      expect(content.content[0].text).toContain('The method works');
    });

    test('should handle multiline editing', async () => {
      await tiptapTools.create_document.handler({
        documentId: testDocId,
        content: 'Line 1\nLine 2\nLine 3\nLine 4'
      });

      // Delete lines 2-3
      await tiptapTools.delete_range.handler({
        documentId: testDocId,
        range: {
          from: { line: 2, column: 1 },
          to: { line: 3, column: 7 }
        }
      });

      const content = await tiptapTools.get_document_content.handler({
        documentId: testDocId,
        format: 'text'
      });

      expect(content.content[0].text).toContain('Line 1');
      expect(content.content[0].text).not.toContain('Line 2');
      expect(content.content[0].text).toContain('Line 4');
    });
  });

  describe('Error Handling', () => {
    test('should handle non-existent document gracefully', async () => {
      const result = await tiptapTools.get_document_content.handler({
        documentId: 'nonexistent',
        format: 'text'
      });

      expect(result.content[0].text).toContain('Error');
    });

    test('should handle invalid position gracefully', async () => {
      await tiptapTools.create_document.handler({
        documentId: testDocId,
        content: 'Test'
      });

      const result = await tiptapTools.insert_text.handler({
        documentId: testDocId,
        position: { line: 999, column: 999 },
        text: 'Invalid'
      });

      expect(result.content[0].text).toContain('Error');
    });

    test('should handle invalid range gracefully', async () => {
      await tiptapTools.create_document.handler({
        documentId: testDocId,
        content: 'Test'
      });

      const result = await tiptapTools.delete_range.handler({
        documentId: testDocId,
        range: {
          from: { line: 1, column: 1 },
          to: { line: 999, column: 999 }
        }
      });

      expect(result.content[0].text).toContain('Error');
    });
  });

  describe('P0 Optimization Features', () => {
    beforeEach(async () => {
      await tiptapTools.load_from_file.handler({
        documentId: testDocId,
        filePath: 'D:\\Dados\\Code\\mcp-tiptap-editor\\TEST-DOCUMENT.md'
      });
    });

    test('replace_all should replace all occurrences', async () => {
      const result = await tiptapTools.replace_all.handler({
        documentId: testDocId,
        searchText: 'test',
        replaceText: 'TEST',
        caseSensitive: false
      });

      expect(result.content[0].text).toMatch(/Replaced \d+ occurrence/);
      expect(result.content[0].text).not.toContain('document unchanged');
    });

    test('replace_all should handle no matches', async () => {
      const result = await tiptapTools.replace_all.handler({
        documentId: testDocId,
        searchText: 'xyzNotFound123',
        replaceText: 'replacement',
        caseSensitive: false
      });

      expect(result.content[0].text).toContain('No matches found');
      expect(result.content[0].text).toContain('document unchanged');
    });

    test('replace_all should be case-sensitive when specified', async () => {
      await tiptapTools.load_from_file.handler({
        documentId: 'case-test',
        filePath: 'D:\\Dados\\Code\\mcp-tiptap-editor\\TEST-DOCUMENT.md'
      });

      // Add test content with different cases
      await tiptapTools.insert_text.handler({
        documentId: 'case-test',
        position: { line: 1, column: 1 },
        text: 'Test test TEST'
      });

      const result = await tiptapTools.replace_all.handler({
        documentId: 'case-test',
        searchText: 'test',
        replaceText: 'FOUND',
        caseSensitive: true
      });

      // Should only replace lowercase "test"
      const content = await tiptapTools.get_document_content.handler({
        documentId: 'case-test',
        format: 'text'
      });

      expect(content.content[0].text).toContain('FOUND');
      expect(content.content[0].text).toContain('Test'); // Capital T should remain
    });

    test('get_document_info should return basic stats by default', async () => {
      const result = await tiptapTools.get_document_info.handler({
        documentId: testDocId
      });

      const info = JSON.parse(result.content[0].text);
      expect(info).toHaveProperty('lineCount');
      expect(info).toHaveProperty('wordCount');
      expect(info).toHaveProperty('characterCount');
      expect(info.lineCount).toBeGreaterThan(0);
    });

    test('get_document_info with detailed=true should return markdown stats', async () => {
      const result = await tiptapTools.get_document_info.handler({
        documentId: testDocId,
        detailed: true
      });

      expect(result.content[0].text).toContain('Document Statistics:');
      expect(result.content[0].text).toContain('Lines:');
      expect(result.content[0].text).toContain('Words:');
      expect(result.content[0].text).toContain('Characters:');
      expect(result.content[0].text).toContain('Headings:');
      expect(result.content[0].text).toContain('Code Blocks:');
      expect(result.content[0].text).toContain('Links:');
      expect(result.content[0].text).toContain('Images:');
      expect(result.content[0].text).toContain('List Items:');
    });

    test('get_document_info detailed mode should match basic mode stats', async () => {
      // Both should return the same base statistics
      const basic = await tiptapTools.get_document_info.handler({
        documentId: testDocId,
        detailed: false
      });

      const detailed = await tiptapTools.get_document_info.handler({
        documentId: testDocId,
        detailed: true
      });

      // Parse basic to get counts
      const basicInfo = JSON.parse(basic.content[0].text);

      // Detailed should contain the same base stats
      expect(detailed.content[0].text).toContain(`Lines: ${basicInfo.lineCount}`);
      expect(detailed.content[0].text).toContain(`Words: ${basicInfo.wordCount}`);
      expect(detailed.content[0].text).toContain(`Characters: ${basicInfo.characterCount}`);
    });
  });

  // ============================================================================
  // P1 Optimization Features
  // ============================================================================

  describe('P1 Smart Selection Tools', () => {
    beforeEach(async () => {
      await tiptapTools.load_from_file.handler({
        documentId: testDocId,
        filePath: 'D:\\Dados\\Code\\mcp-tiptap-editor\\TEST-DOCUMENT.md'
      });
    });

    test('select_paragraph_at_line works on existing document', async () => {
      const result = await tiptapTools.select_paragraph_at_line.handler({
        documentId: testDocId,
        line: 5
      });

      expect(result.content[0].text).toContain('from');
      expect(result.content[0].text).toContain('to');
    });

    test('select_word_at_position works on existing document', async () => {
      const result = await tiptapTools.select_word_at_position.handler({
        documentId: testDocId,
        line: 3,
        column: 3
      });

      expect(result.content[0].text).toContain('word');
    });

    test('expand_selection expands to different levels', async () => {
      // Test that expand_selection returns a range
      // Line 9 has "Here's a [link to Google]..."
      const result = await tiptapTools.expand_selection.handler({
        documentId: testDocId,
        fromLine: 9,
        fromColumn: 1,
        toLine: 9,
        toColumn: 10,
        level: 'sentence'
      });

      expect(result.content[0].text).toContain('from');
      expect(result.content[0].text).toContain('to');
    });
  });

  describe('P1 Bulk Line Operations', () => {
    beforeEach(async () => {
      await tiptapTools.load_from_file.handler({
        documentId: testDocId,
        filePath: 'D:\\Dados\\Code\\mcp-tiptap-editor\\TEST-DOCUMENT.md'
      });
    });

    test('indent_lines - successfully adds indentation', async () => {
      const result = await tiptapTools.indent_lines.handler({
        documentId: testDocId,
        startLine: 5,
        endLine: 7,
        amount: 2,
        useSpaces: true
      });

      expect(result.content[0].text).toContain('Indented lines 5-7');
    });

    test('dedent_lines - successfully removes indentation', async () => {
      // First indent
      await tiptapTools.indent_lines.handler({
        documentId: testDocId,
        startLine: 5,
        endLine: 7,
        amount: 4,
        useSpaces: true
      });

      // Then dedent
      const result = await tiptapTools.dedent_lines.handler({
        documentId: testDocId,
        startLine: 5,
        endLine: 7,
        amount: 2
      });

      expect(result.content[0].text).toContain('Dedented lines 5-7');
    });

    test('comment_lines - successfully adds comments', async () => {
      const result = await tiptapTools.comment_lines.handler({
        documentId: testDocId,
        startLine: 5,
        endLine: 7,
        commentSyntax: '//'
      });

      expect(result.content[0].text).toContain('Commented lines 5-7');
    });

    test('uncomment_lines - successfully removes comments', async () => {
      // First add comments
      await tiptapTools.comment_lines.handler({
        documentId: testDocId,
        startLine: 5,
        endLine: 7,
        commentSyntax: '//'
      });

      // Then remove them
      const result = await tiptapTools.uncomment_lines.handler({
        documentId: testDocId,
        startLine: 5,
        endLine: 7,
        commentSyntax: '//'
      });

      expect(result.content[0].text).toContain('Uncommented lines 5-7');
    });
  });

  describe('P1 Markdown Shortcuts', () => {
    beforeEach(async () => {
      await tiptapTools.load_from_file.handler({
        documentId: testDocId,
        filePath: 'D:\\Dados\\Code\\mcp-tiptap-editor\\TEST-DOCUMENT.md'
      });
    });

    test('promote_heading - successfully decreases heading level', async () => {
      // TEST-DOCUMENT.md has "## Introduction" at line 5
      const result = await tiptapTools.promote_heading.handler({
        documentId: testDocId,
        line: 5
      });

      expect(result.content[0].text).toContain('Promoted heading at line 5');
    });

    test('demote_heading - successfully increases heading level', async () => {
      // TEST-DOCUMENT.md has "## Introduction" at line 5
      const result = await tiptapTools.demote_heading.handler({
        documentId: testDocId,
        line: 5
      });

      expect(result.content[0].text).toContain('Demoted heading at line 5');
    });

    test('convert_to_list - successfully converts to bullet list', async () => {
      // Convert plain text lines to bullet list
      const result = await tiptapTools.convert_to_list.handler({
        documentId: testDocId,
        startLine: 3,
        endLine: 3,
        listType: 'bullet'
      });

      expect(result.content[0].text).toContain('Converted 1 line');
      expect(result.content[0].text).toContain('bullet list');
    });

    test('convert_to_list - successfully converts to numbered list', async () => {
      // Convert plain text line to numbered list
      const result = await tiptapTools.convert_to_list.handler({
        documentId: testDocId,
        startLine: 7,
        endLine: 7,
        listType: 'numbered'
      });

      expect(result.content[0].text).toContain('Converted 1 line');
      expect(result.content[0].text).toContain('numbered list');
    });

    test('convert_list_type - successfully toggles list format', async () => {
      // TEST-DOCUMENT.md has bullet list at lines 39-41
      const result = await tiptapTools.convert_list_type.handler({
        documentId: testDocId,
        startLine: 39,
        endLine: 41
      });

      expect(result.content[0].text).toContain('Converted list type for 3 line');
    });
  });

  // ============================================================================
  // P2 Optimization Features
  // ============================================================================

  describe('P2 Structural Navigation Tools', () => {
    beforeEach(async () => {
      await tiptapTools.load_from_file.handler({
        documentId: testDocId,
        filePath: 'D:\\Dados\\Code\\mcp-tiptap-editor\\TEST-DOCUMENT.md'
      });
    });

    test('get_next_heading - finds next heading', async () => {
      const result = await tiptapTools.get_next_heading.handler({
        documentId: testDocId,
        fromLine: 1
      });

      expect(result.content[0].text).toContain('line');
      expect(result.content[0].text).toContain('text');
    });

    test('get_previous_heading - finds previous heading', async () => {
      const result = await tiptapTools.get_previous_heading.handler({
        documentId: testDocId,
        fromLine: 30
      });

      expect(result.content[0].text).toContain('line');
    });

    test('get_parent_heading - finds parent in hierarchy', async () => {
      // Line 11 is under "## Introduction"
      const result = await tiptapTools.get_parent_heading.handler({
        documentId: testDocId,
        fromLine: 11
      });

      expect(result.content[0].text).toMatch(/line|No parent/);
    });

    test('get_sibling_headings - finds siblings at same level', async () => {
      const result = await tiptapTools.get_sibling_headings.handler({
        documentId: testDocId,
        fromLine: 11
      });

      expect(result.content[0].text).toContain('[');
    });
  });

  describe('P2 Markdown Formatting Tools', () => {
    beforeEach(async () => {
      await tiptapTools.load_from_file.handler({
        documentId: testDocId,
        filePath: 'D:\\Dados\\Code\\mcp-tiptap-editor\\TEST-DOCUMENT.md'
      });
    });

    test('wrap_in_blockquote - wraps lines successfully', async () => {
      const result = await tiptapTools.wrap_in_blockquote.handler({
        documentId: testDocId,
        startLine: 7,
        endLine: 9
      });

      expect(result.content[0].text).toContain('Wrapped 3 line');
      expect(result.content[0].text).toContain('blockquote');
    });

    test('extract_blockquote - removes blockquote formatting', async () => {
      // First wrap
      await tiptapTools.wrap_in_blockquote.handler({
        documentId: testDocId,
        startLine: 7,
        endLine: 9
      });

      // Then extract
      const result = await tiptapTools.extract_blockquote.handler({
        documentId: testDocId,
        startLine: 7,
        endLine: 9
      });

      expect(result.content[0].text).toContain('Extracted 3 line');
    });

    test('auto_format_code_blocks - detects and formats code blocks', async () => {
      const result = await tiptapTools.auto_format_code_blocks.handler({
        documentId: testDocId
      });

      // TEST-DOCUMENT.md already has formatted code blocks
      expect(result.content[0].text).toMatch(/Auto-formatted|No code blocks needed/);
    });
  });

  describe('P2 Batch Operations', () => {
    beforeEach(async () => {
      await tiptapTools.load_from_file.handler({
        documentId: testDocId,
        filePath: 'D:\\Dados\\Code\\mcp-tiptap-editor\\TEST-DOCUMENT.md'
      });
    });

    test('apply_formatting_to_matches - formats all matches', async () => {
      const result = await tiptapTools.apply_formatting_to_matches.handler({
        documentId: testDocId,
        searchText: 'Test',
        format: 'bold',
        caseSensitive: false
      });

      expect(result.content[0].text).toMatch(/Applied|No matches/);
    });

    test('delete_all_matches - deletes all occurrences', async () => {
      // Insert some test markers first
      await tiptapTools.insert_text.handler({
        documentId: testDocId,
        position: { line: 1, column: 1 },
        text: 'MARKER MARKER '
      });

      const result = await tiptapTools.delete_all_matches.handler({
        documentId: testDocId,
        searchText: 'MARKER',
        caseSensitive: true
      });

      expect(result.content[0].text).toContain('Deleted 2 occurrence');
    });
  });
});
