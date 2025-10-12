/**
 * TipTap Editor Client for MCP Server
 * Provides headless text editing capabilities with line/column positioning
 */

import { Editor } from '@tiptap/core';
import StarterKit from '@tiptap/starter-kit';
import TextAlign from '@tiptap/extension-text-align';
import Placeholder from '@tiptap/extension-placeholder';
import { JSDOM } from 'jsdom';
import log from '../utils/logger.js';

export interface Position {
  line: number;
  column: number;
}

export interface Range {
  from: Position;
  to: Position;
}

export interface TextSelection {
  range: Range;
  text: string;
}

export interface DocumentInfo {
  lineCount: number;
  characterCount: number;
  wordCount: number;
}

export interface DocumentState {
  editor: Editor;
  clipboard: string;
}

/**
 * Custom errors for TipTap operations
 */
export class TipTapError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'TipTapError';
  }
}

export class PositionError extends TipTapError {
  constructor(message: string) {
    super(message);
    this.name = 'PositionError';
  }
}

/**
 * TipTap Client - manages headless editor instances
 */
class TipTapClient {
  private documents: Map<string, DocumentState> = new Map();
  private dom: JSDOM;

  constructor() {
    // Create virtual DOM for headless operation
    this.dom = new JSDOM(
      '<!DOCTYPE html><html><body><div id="editor-container"></div></body></html>'
    );

    // Set global document for TipTap (needed for bundled environments)
    if (typeof document === 'undefined') {
      (global as any).document = this.dom.window.document;
      (global as any).window = this.dom.window;
    }

    // Mock requestAnimationFrame for TipTap (not provided by JSDOM)
    if (typeof this.dom.window.requestAnimationFrame === 'undefined') {
      this.dom.window.requestAnimationFrame = (callback: FrameRequestCallback) => {
        return setTimeout(callback, 16) as unknown as number; // ~60fps
      };
      this.dom.window.cancelAnimationFrame = (id: number) => {
        clearTimeout(id);
      };
      (global as any).requestAnimationFrame = this.dom.window.requestAnimationFrame;
      (global as any).cancelAnimationFrame = this.dom.window.cancelAnimationFrame;
    }
  }

  /**
   * Create a new document/editor instance
   */
  createDocument(documentId: string, initialContent: string = ''): void {
    if (this.documents.has(documentId)) {
      throw new TipTapError(`Document ${documentId} already exists`);
    }

    // Create element for this editor
    const container = this.dom.window.document.getElementById('editor-container');
    if (!container) {
      throw new TipTapError('Failed to create editor container');
    }

    const editorElement = this.dom.window.document.createElement('div');
    editorElement.id = `editor-${documentId}`;
    container.appendChild(editorElement);

    // Convert plain text with newlines to HTML
    let content = initialContent;
    if (initialContent && !initialContent.startsWith('<')) {
      // Plain text - preserve line structure
      // Empty lines stay as empty paragraphs, non-empty lines as regular paragraphs
      const lines = initialContent.split('\n');
      const paragraphs = lines
        .map((line) => {
          if (line.trim() === '') {
            return '<p></p>'; // Empty paragraph for blank lines
          }
          return `<p>${line}</p>`;
        })
        .join('');
      content = paragraphs;
    }

    // Create editor instance
    const editor = new Editor({
      element: editorElement,
      extensions: [
        StarterKit,
        TextAlign.configure({
          types: ['heading', 'paragraph']
        }),
        Placeholder.configure({
          placeholder: 'Start typing...'
        })
      ],
      content: content || '<p></p>'
    });

    // Create document state
    const docState: DocumentState = {
      editor,
      clipboard: ''
    };

    this.documents.set(documentId, docState);

    log.info(`Created document: ${documentId}`);
  }

  /**
   * Get editor instance (throw if not found)
   */
  private getEditor(documentId: string): Editor {
    const docState = this.documents.get(documentId);
    if (!docState) {
      throw new TipTapError(`Document ${documentId} not found`);
    }
    return docState.editor;
  }

  /**
   * Convert ProseMirror position to line:column
   * Maps ProseMirror positions (with paragraph structure) to logical plain text line:column
   */
  positionToLineColumn(documentId: string, pos: number): Position {
    const text = this.getContent(documentId, 'text') as string;
    const lines = text.split('\n');

    // Build a mapping of plain text offset to line:column
    let plainTextOffset = 0;
    let currentLine = 1;
    let currentCol = 1;

    // Convert ProseMirror position to plain text offset first
    const editor = this.getEditor(documentId);
    const doc = editor.state.doc;

    if (pos < 0 || pos > doc.content.size) {
      throw new PositionError(
        `Position ${pos} is out of bounds for document size ${doc.content.size}`
      );
    }

    // Get text up to this ProseMirror position
    const textBefore = doc.textBetween(0, pos, '\n');
    const textBeforeLines = textBefore.split('\n');
    const line = textBeforeLines.length;
    const column = textBeforeLines[textBeforeLines.length - 1].length + 1;

    return { line, column };
  }

  /**
   * Convert line:column to ProseMirror position
   * Maps logical plain text line:column to ProseMirror positions (with paragraph structure)
   */
  lineColumnToPosition(documentId: string, position: Position): number {
    const text = this.getContent(documentId, 'text') as string;
    const lines = text.split('\n');

    if (position.line < 1 || position.line > lines.length) {
      throw new PositionError(`Line ${position.line} out of range (1-${lines.length})`);
    }

    const lineIndex = position.line - 1;
    const line = lines[lineIndex];

    if (position.column < 1 || position.column > line.length + 1) {
      throw new PositionError(
        `Column ${position.column} out of range for line ${position.line} (1-${line.length + 1})`
      );
    }

    // Calculate the plain text offset (as if newlines were actual characters)
    let plainTextOffset = 0;
    for (let i = 0; i < lineIndex; i++) {
      plainTextOffset += lines[i].length + 1; // +1 for newline
    }
    plainTextOffset += position.column - 1;

    // Now convert plain text offset to ProseMirror position
    // We need to scan through ProseMirror positions to find the matching plain text offset
    const editor = this.getEditor(documentId);
    const doc = editor.state.doc;

    for (let pmPos = 0; pmPos <= doc.content.size; pmPos++) {
      const textBefore = doc.textBetween(0, pmPos, '\n');
      const currentPlainTextOffset = textBefore.length;

      if (currentPlainTextOffset === plainTextOffset) {
        return pmPos;
      }

      if (currentPlainTextOffset > plainTextOffset) {
        // We've gone past - return the previous position
        return pmPos - 1;
      }
    }

    // Return end of document if we didn't find it
    return doc.content.size;
  }

  /**
   * Get document content
   */
  getContent(documentId: string, format: 'text' | 'html' | 'json' = 'text'): string | object {
    const editor = this.getEditor(documentId);

    switch (format) {
      case 'text':
        // Use custom text extraction to preserve exact line structure
        const json = editor.getJSON();
        const lines: string[] = [];

        if (json.content) {
          for (const node of json.content) {
            if (node.type === 'paragraph') {
              if (node.content && node.content.length > 0) {
                // Non-empty paragraph - extract text
                const text = node.content.map((c: any) => c.text || '').join('');
                lines.push(text);
              } else {
                // Empty paragraph - blank line
                lines.push('');
              }
            } else if (node.type === 'heading' && node.content) {
              // Heading - extract text
              const text = node.content.map((c: any) => c.text || '').join('');
              lines.push(text);
            }
          }
        }

        return lines.join('\n');
      case 'html':
        return editor.getHTML();
      case 'json':
        return editor.getJSON();
      default:
        return editor.getText();
    }
  }

  /**
   * Set document content
   */
  setContent(documentId: string, content: string, format: 'text' | 'html' | 'json' = 'text'): void {
    const editor = this.getEditor(documentId);

    // Convert plain text with newlines to HTML
    let processedContent = content;
    if (format === 'text' && content && !content.startsWith('<')) {
      const lines = content.split('\n');
      const paragraphs = lines
        .map((line) => {
          if (line.trim() === '') {
            return '<p></p>'; // Empty paragraph for blank lines
          }
          return `<p>${line}</p>`;
        })
        .join('');
      processedContent = paragraphs;
    }

    editor.commands.setContent(processedContent);
    log.info(`Updated content for document: ${documentId}`);
  }

  /**
   * Get document info/stats
   */
  getDocumentInfo(documentId: string): DocumentInfo {
    // Use our custom text extraction to get accurate line count
    const text = this.getContent(documentId, 'text') as string;
    const lines = text.split('\n');
    const words = text
      .trim()
      .split(/\s+/)
      .filter((word) => word.length > 0);

    return {
      lineCount: lines.length,
      characterCount: text.length,
      wordCount: words.length
    };
  }

  /**
   * Insert text at position
   */
  insertText(documentId: string, position: Position, text: string): void {
    const editor = this.getEditor(documentId);
    const pos = this.lineColumnToPosition(documentId, position);

    editor.commands.insertContentAt(pos, text);
    log.info(`Inserted text at ${position.line}:${position.column} in document ${documentId}`);
  }

  /**
   * Delete range
   * Range is [inclusive, exclusive) - includes 'from' position, excludes 'to' position
   */
  deleteRange(documentId: string, range: Range): void {
    const editor = this.getEditor(documentId);
    const from = this.lineColumnToPosition(documentId, range.from);
    const to = this.lineColumnToPosition(documentId, range.to);

    editor.commands.deleteRange({ from, to });
    log.info(`Deleted range in document ${documentId}`);
  }

  /**
   * Get text in range
   * Range is [inclusive, exclusive) - includes 'from' position, excludes 'to' position
   */
  getTextInRange(documentId: string, range: Range): string {
    const editor = this.getEditor(documentId);
    const from = this.lineColumnToPosition(documentId, range.from);
    const to = this.lineColumnToPosition(documentId, range.to);

    return editor.state.doc.textBetween(from, to);
  }

  /**
   * Replace range with text
   */
  replaceRange(documentId: string, range: Range, text: string): void {
    const editor = this.getEditor(documentId);
    const from = this.lineColumnToPosition(documentId, range.from);
    const to = this.lineColumnToPosition(documentId, range.to);

    editor.chain().deleteRange({ from, to }).insertContentAt(from, text).run();

    log.info(`Replaced range in document ${documentId}`);
  }

  /**
   * Cut text to clipboard
   */
  cutText(documentId: string, range: Range): string {
    const docState = this.documents.get(documentId);
    if (!docState) {
      throw new TipTapError(`Document ${documentId} not found`);
    }

    const text = this.getTextInRange(documentId, range);
    docState.clipboard = text;
    this.deleteRange(documentId, range);

    log.info(`Cut text in document ${documentId}`);
    return text;
  }

  /**
   * Copy text to clipboard
   */
  copyText(documentId: string, range: Range): string {
    const docState = this.documents.get(documentId);
    if (!docState) {
      throw new TipTapError(`Document ${documentId} not found`);
    }

    const text = this.getTextInRange(documentId, range);
    docState.clipboard = text;

    log.info(`Copied text in document ${documentId}`);
    return text;
  }

  /**
   * Paste clipboard content at position
   */
  pasteText(documentId: string, position: Position): void {
    const docState = this.documents.get(documentId);
    if (!docState) {
      throw new TipTapError(`Document ${documentId} not found`);
    }

    if (!docState.clipboard) {
      throw new TipTapError('Clipboard is empty');
    }

    this.insertText(documentId, position, docState.clipboard);
    log.info(`Pasted text in document ${documentId}`);
  }

  /**
   * Find text and return all positions
   */
  findText(documentId: string, searchText: string, caseSensitive: boolean = false): Position[] {
    // Get plain text representation (what users see)
    const text = this.getContent(documentId, 'text') as string;
    const positions: Position[] = [];

    const searchPattern = caseSensitive ? searchText : searchText.toLowerCase();
    const documentText = caseSensitive ? text : text.toLowerCase();

    // Find all occurrences in plain text
    let plainTextIndex = 0;
    while ((plainTextIndex = documentText.indexOf(searchPattern, plainTextIndex)) !== -1) {
      // Convert plain text index to line:column
      const textBeforeMatch = text.substring(0, plainTextIndex);
      const lines = textBeforeMatch.split('\n');
      const line = lines.length;
      const column = lines[lines.length - 1].length + 1;

      positions.push({ line, column });
      plainTextIndex += searchText.length;
    }

    return positions;
  }

  /**
   * Replace all occurrences of search text with replacement text
   */
  replaceAll(
    documentId: string,
    searchText: string,
    replaceText: string,
    caseSensitive: boolean = false
  ): number {
    const editor = this.getEditor(documentId);

    // Find all occurrences
    const positions = this.findText(documentId, searchText, caseSensitive);

    if (positions.length === 0) {
      return 0;
    }

    // Replace from end to start to maintain position accuracy
    const sortedPositions = [...positions].reverse();

    for (const pos of sortedPositions) {
      try {
        const from = this.lineColumnToPosition(documentId, pos);
        const to = from + searchText.length;

        // Direct replacement without using replaceRange (which adds +1)
        editor.chain().deleteRange({ from, to }).insertContentAt(from, replaceText).run();
      } catch (error) {
        // Skip invalid positions (e.g., trailing empty lines)
        continue;
      }
    }

    return positions.length;
  }

  /**
   * Select paragraph at specific line - finds paragraph boundaries automatically
   */
  selectParagraphAtLine(documentId: string, line: number): Range {
    const lines = this.getContent(documentId, 'text').split('\n');

    if (line < 1 || line > lines.length) {
      throw new Error(`Line ${line} out of range (1-${lines.length})`);
    }

    // Find start of paragraph (go up until empty line or start)
    let startLine = line;
    while (startLine > 1 && lines[startLine - 2].trim() !== '') {
      startLine--;
    }

    // Find end of paragraph (go down until empty line or end)
    let endLine = line;
    while (
      endLine < lines.length &&
      lines[endLine - 1].trim() !== '' &&
      lines[endLine].trim() !== ''
    ) {
      endLine++;
    }

    return {
      from: { line: startLine, column: 1 },
      to: { line: endLine, column: lines[endLine - 1].length + 1 }
    };
  }

  /**
   * Select word at specific position
   */
  selectWordAtPosition(documentId: string, position: Position): Range {
    const text = this.getContent(documentId, 'text');
    const offset = this.lineColumnToPosition(documentId, position);

    // Find word boundaries
    let start = offset;
    let end = offset;

    // Word characters: letters, numbers, underscore, hyphen
    const isWordChar = (char: string) => /["\w-"]/.test(char);

    // If we're on a non-word character, find the next word character first
    if (offset < text.length && !isWordChar(text[offset])) {
      // Look forward for the next word character
      while (end < text.length && !isWordChar(text[end])) {
        end++;
      }
      start = end;
    }

    // Go backward to find start
    while (start > 0 && isWordChar(text[start - 1])) {
      start--;
    }

    // Go forward to find end
    while (end < text.length && isWordChar(text[end])) {
      end++;
    }

    return {
      from: this.positionToLineColumn(documentId, start),
      to: this.positionToLineColumn(documentId, end)
    };
  }

  /**
   * Expand selection to next boundary (word → line → paragraph)
   */
  expandSelection(documentId: string, range: Range): Range {
    const fromOffset = this.lineColumnToPosition(documentId, range.from);
    const toOffset = this.lineColumnToPosition(documentId, range.to);
    const text = this.getContent(documentId, 'text');
    const lines = text.split('\n');

    // If selection is very small (0-1 chars), expand to word
    if (toOffset - fromOffset <= 1) {
      return this.selectWordAtPosition(documentId, range.from);
    }

    // If selection is word-sized, expand to line
    const line = range.from.line;
    const lineText = lines[line - 1];
    if (toOffset - fromOffset < lineText.length) {
      return {
        from: { line, column: 1 },
        to: { line, column: lineText.length + 1 }
      };
    }

    // If selection is line-sized, expand to paragraph
    if (range.from.line === range.to.line) {
      return this.selectParagraphAtLine(documentId, line);
    }

    // Already paragraph-sized or larger, can't expand further
    return range;
  }

  /**
   * Indent lines by adding spaces or tabs
   */
  indentLines(documentId: string, startLine: number, endLine: number, indent: string = '  '): void {
    const lines = this.getLines(documentId, startLine, endLine);
    const indentedLines = lines.map((line) => indent + line);
    this.deleteLines(documentId, startLine, endLine);
    this.insertLines(documentId, startLine, indentedLines);
  }

  /**
   * Dedent lines by removing leading spaces or tabs
   */
  dedentLines(documentId: string, startLine: number, endLine: number, indent: string = '  '): void {
    const lines = this.getLines(documentId, startLine, endLine);
    const dedentedLines = lines.map((line) => {
      if (line.startsWith(indent)) {
        return line.substring(indent.length);
      }
      return line;
    });
    this.deleteLines(documentId, startLine, endLine);
    this.insertLines(documentId, startLine, dedentedLines);
  }

  /**
   * Comment lines by adding comment syntax
   */
  commentLines(
    documentId: string,
    startLine: number,
    endLine: number,
    commentSyntax: string = '// '
  ): void {
    const lines = this.getLines(documentId, startLine, endLine);
    const commentedLines = lines.map((line) => {
      // Don't double-comment already commented lines
      if (line.trim().startsWith(commentSyntax.trim())) {
        return line;
      }
      return commentSyntax + line;
    });
    this.deleteLines(documentId, startLine, endLine);
    this.insertLines(documentId, startLine, commentedLines);
  }

  /**
   * Uncomment lines by removing comment syntax
   */
  uncommentLines(
    documentId: string,
    startLine: number,
    endLine: number,
    commentSyntax: string = '// '
  ): void {
    const lines = this.getLines(documentId, startLine, endLine);
    const uncommentedLines = lines.map((line) => {
      const trimmed = line.trim();
      if (trimmed.startsWith(commentSyntax.trim())) {
        // Remove comment syntax and restore original indentation
        const indent = line.substring(0, line.indexOf(trimmed));
        const content = trimmed.substring(commentSyntax.trim().length);
        return indent + content;
      }
      return line;
    });
    this.deleteLines(documentId, startLine, endLine);
    this.insertLines(documentId, startLine, uncommentedLines);
  }

  /**
   * Promote heading (decrease level: h3 → h2)
   */
  promoteHeading(documentId: string, line: number): void {
    const lines = this.getContent(documentId, 'text').split('\n');
    if (line < 1 || line > lines.length) {
      throw new PositionError(`Line ${line} out of bounds`);
    }

    const lineText = lines[line - 1];
    const match = lineText.match(/^(#{2,6})\s+(.+)$/);
    if (!match) {
      throw new TipTapError('Line is not a heading (must be h2-h6)');
    }

    const currentLevel = match[1].length;
    if (currentLevel === 1) {
      throw new TipTapError('Cannot promote h1 heading');
    }

    const newHeading = '#'.repeat(currentLevel - 1) + ' ' + match[2];
    this.deleteLines(documentId, line, line);
    this.insertLines(documentId, line, [newHeading]);
  }

  /**
   * Demote heading (increase level: h2 → h3)
   */
  demoteHeading(documentId: string, line: number): void {
    const lines = this.getContent(documentId, 'text').split('\n');
    if (line < 1 || line > lines.length) {
      throw new PositionError(`Line ${line} out of bounds`);
    }

    const lineText = lines[line - 1];
    const match = lineText.match(/^(#{1,5})\s+(.+)$/);
    if (!match) {
      throw new TipTapError('Line is not a heading (must be h1-h5)');
    }

    const currentLevel = match[1].length;
    if (currentLevel === 6) {
      throw new TipTapError('Cannot demote h6 heading');
    }

    const newHeading = '#'.repeat(currentLevel + 1) + ' ' + match[2];
    this.deleteLines(documentId, line, line);
    this.insertLines(documentId, line, [newHeading]);
  }

  /**
   * Convert lines to list (bullet or numbered)
   */
  convertToList(
    documentId: string,
    startLine: number,
    endLine: number,
    listType: 'bullet' | 'numbered'
  ): void {
    const lines = this.getContent(documentId, 'text').split('\n');

    if (startLine < 1 || endLine > lines.length || startLine > endLine) {
      throw new PositionError(`Invalid line range: ${startLine}-${endLine}`);
    }

    const convertedLines = lines.slice(startLine - 1, endLine).map((line, index) => {
      const trimmed = line.trim();
      if (trimmed === '') return line;

      // Remove existing list markers
      const cleanText = trimmed.replace(/^[-*+]\s+/, '').replace(/^\d+\.\s+/, '');

      if (listType === 'bullet') {
        return '- ' + cleanText;
      } else {
        return `${index + 1}. ${cleanText}`;
      }
    });

    this.deleteLines(documentId, startLine, endLine);
    this.insertLines(documentId, startLine, convertedLines);
  }

  /**
   * Convert list type (bullet ↔ numbered)
   */
  convertListType(documentId: string, startLine: number, endLine: number): void {
    const lines = this.getContent(documentId, 'text').split('\n');

    if (startLine < 1 || endLine > lines.length || startLine > endLine) {
      throw new PositionError(`Invalid line range: ${startLine}-${endLine}`);
    }

    let itemNumber = 1;
    const convertedLines = lines.slice(startLine - 1, endLine).map((line) => {
      const bulletMatch = line.match(/^(\s*)([-*+])\s+(.+)$/);
      if (bulletMatch) {
        const indent = bulletMatch[1];
        const content = bulletMatch[3];
        return `${indent}${itemNumber++}. ${content}`;
      }

      const numberedMatch = line.match(/^(\s*)\d+\.\s+(.+)$/);
      if (numberedMatch) {
        const indent = numberedMatch[1];
        const content = numberedMatch[2];
        return `${indent}- ${content}`;
      }

      return line; // Non-list line, keep as-is
    });

    this.deleteLines(documentId, startLine, endLine);
    this.insertLines(documentId, startLine, convertedLines);
  }

  /**
   * Get next heading from current position
   */
  getNextHeading(
    documentId: string,
    fromLine: number,
    level?: number
  ): { line: number; text: string; level: number } | null {
    const lines = this.getContent(documentId, 'text').split('\n');

    for (let i = fromLine; i < lines.length; i++) {
      const match = lines[i].match(/^(#{1,6})\s+(.+)$/);
      if (match) {
        const headingLevel = match[1].length;
        if (!level || headingLevel === level) {
          return {
            line: i + 1,
            text: match[2],
            level: headingLevel
          };
        }
      }
    }

    return null;
  }

  /**
   * Get previous heading from current position
   */
  getPreviousHeading(
    documentId: string,
    fromLine: number,
    level?: number
  ): { line: number; text: string; level: number } | null {
    const lines = this.getContent(documentId, 'text').split('\n');

    for (let i = fromLine - 2; i >= 0; i--) {
      const match = lines[i].match(/^(#{1,6})\s+(.+)$/);
      if (match) {
        const headingLevel = match[1].length;
        if (!level || headingLevel === level) {
          return {
            line: i + 1,
            text: match[2],
            level: headingLevel
          };
        }
      }
    }

    return null;
  }

  /**
   * Get parent heading (lower level number = higher in hierarchy)
   */
  getParentHeading(
    documentId: string,
    fromLine: number
  ): { line: number; text: string; level: number } | null {
    const lines = this.getContent(documentId, 'text').split('\n');

    // Find current heading's level
    let currentLevel: number | null = null;
    for (let i = fromLine - 1; i >= 0; i--) {
      const match = lines[i].match(/^(#{1,6})\s+(.+)$/);
      if (match) {
        currentLevel = match[1].length;
        break;
      }
    }

    if (currentLevel === null || currentLevel === 1) {
      return null; // No heading found or already at top level
    }

    // Find parent (heading with lower level number)
    for (let i = fromLine - 2; i >= 0; i--) {
      const match = lines[i].match(/^(#{1,6})\s+(.+)$/);
      if (match) {
        const headingLevel = match[1].length;
        if (headingLevel < currentLevel) {
          return {
            line: i + 1,
            text: match[2],
            level: headingLevel
          };
        }
      }
    }

    return null;
  }

  /**
   * Get sibling headings at same level
   */
  getSiblingHeadings(
    documentId: string,
    fromLine: number
  ): Array<{ line: number; text: string; level: number }> {
    const lines = this.getContent(documentId, 'text').split('\n');
    const siblings: Array<{ line: number; text: string; level: number }> = [];

    // Find current heading's level
    let currentLevel: number | null = null;
    for (let i = fromLine - 1; i >= 0; i--) {
      const match = lines[i].match(/^(#{1,6})\s+(.+)$/);
      if (match) {
        currentLevel = match[1].length;
        break;
      }
    }

    if (currentLevel === null) {
      return siblings;
    }

    // Find parent heading to determine sibling scope
    let parentLevel = 0;
    for (let i = fromLine - 2; i >= 0; i--) {
      const match = lines[i].match(/^(#{1,6})\s+(.+)$/);
      if (match && match[1].length < currentLevel) {
        parentLevel = match[1].length;
        break;
      }
    }

    // Collect all headings at same level under same parent
    for (let i = 0; i < lines.length; i++) {
      const match = lines[i].match(/^(#{1,6})\s+(.+)$/);
      if (match) {
        const headingLevel = match[1].length;

        // Stop if we hit a heading at or above parent level (new section)
        if (headingLevel <= parentLevel && i > 0) {
          break;
        }

        if (headingLevel === currentLevel) {
          siblings.push({
            line: i + 1,
            text: match[2],
            level: headingLevel
          });
        }
      }
    }

    return siblings;
  }

  /**
   * Wrap lines in blockquote
   */
  wrapInBlockquote(documentId: string, startLine: number, endLine: number): void {
    const lines = this.getContent(documentId, 'text').split('\n');

    if (startLine < 1 || endLine > lines.length || startLine > endLine) {
      throw new PositionError(`Invalid line range: ${startLine}-${endLine}`);
    }

    const wrappedLines = lines.slice(startLine - 1, endLine).map((line) => {
      // Don't double-wrap
      if (line.startsWith('> ')) {
        return line;
      }
      return '> ' + line;
    });

    this.deleteLines(documentId, startLine, endLine);
    this.insertLines(documentId, startLine, wrappedLines);
  }

  /**
   * Remove blockquote formatting
   */
  extractBlockquote(documentId: string, startLine: number, endLine: number): void {
    const lines = this.getContent(documentId, 'text').split('\n');

    if (startLine < 1 || endLine > lines.length || startLine > endLine) {
      throw new PositionError(`Invalid line range: ${startLine}-${endLine}`);
    }

    const unwrappedLines = lines.slice(startLine - 1, endLine).map((line) => {
      if (line.startsWith('> ')) {
        return line.substring(2);
      }
      return line;
    });

    this.deleteLines(documentId, startLine, endLine);
    this.insertLines(documentId, startLine, unwrappedLines);
  }

  /**
   * Auto-format code blocks by language
   */
  autoFormatCodeBlocks(documentId: string): number {
    const lines = this.getContent(documentId, 'text').split('\n');
    let formattedCount = 0;
    let i = 0;

    while (i < lines.length) {
      // Find code block start
      const match = lines[i].match(/^```(\w*)$/);
      if (match) {
        const language = match[1];

        // Find code block end
        let endIndex = i + 1;
        while (endIndex < lines.length && !lines[endIndex].startsWith('```')) {
          endIndex++;
        }

        // If no language specified and we can detect it, add language
        if (!language && endIndex > i + 1) {
          const codeContent = lines[i + 1];

          // Simple language detection
          let detectedLang = '';
          if (
            codeContent.includes('function') ||
            codeContent.includes('const ') ||
            codeContent.includes('let ')
          ) {
            detectedLang = 'javascript';
          } else if (codeContent.includes('def ') || codeContent.includes('import ')) {
            detectedLang = 'python';
          } else if (
            codeContent.includes('interface ') ||
            codeContent.includes(': string') ||
            codeContent.includes(': number')
          ) {
            detectedLang = 'typescript';
          }

          if (detectedLang) {
            lines[i] = '```' + detectedLang;
            formattedCount++;
          }
        }

        i = endIndex + 1;
      } else {
        i++;
      }
    }

    if (formattedCount > 0) {
      this.deleteLines(documentId, 1, lines.length);
      this.insertLines(documentId, 1, lines);
    }

    return formattedCount;
  }

  /**
   * Apply formatting to all search matches
   */
  applyFormattingToMatches(
    documentId: string,
    searchText: string,
    format: string,
    caseSensitive: boolean = false
  ): number {
    const positions = this.findText(documentId, searchText, caseSensitive);

    if (positions.length === 0) {
      return 0;
    }

    // Apply formatting to each match (reverse order to maintain positions)
    const sortedPositions = [...positions].reverse();
    for (const pos of sortedPositions) {
      const range: Range = {
        from: pos,
        to: { line: pos.line, column: pos.column + searchText.length }
      };
      this.applyFormatting(documentId, range, format);
    }

    return positions.length;
  }

  /**
   * Delete all search matches
   */
  deleteAllMatches(documentId: string, searchText: string, caseSensitive: boolean = false): number {
    const positions = this.findText(documentId, searchText, caseSensitive);

    if (positions.length === 0) {
      return 0;
    }

    // Delete in reverse order to maintain positions
    const sortedPositions = [...positions].reverse();
    for (const pos of sortedPositions) {
      const range: Range = {
        from: pos,
        to: { line: pos.line, column: pos.column + searchText.length }
      };
      this.deleteRange(documentId, range);
    }

    return positions.length;
  }

  /**
   * Apply formatting to range
   */
  applyFormatting(documentId: string, range: Range, format: string): void {
    const editor = this.getEditor(documentId);
    const from = this.lineColumnToPosition(documentId, range.from);
    const to = this.lineColumnToPosition(documentId, range.to);

    editor.chain().setTextSelection({ from, to });

    switch (format.toLowerCase()) {
      case 'bold':
        editor.commands.toggleBold();
        break;
      case 'italic':
        editor.commands.toggleItalic();
        break;
      case 'strike':
        editor.commands.toggleStrike();
        break;
      case 'code':
        editor.commands.toggleCode();
        break;
      case 'h1':
      case 'h2':
      case 'h3':
      case 'h4':
      case 'h5':
      case 'h6':
        const level = parseInt(format.substring(1)) as 1 | 2 | 3 | 4 | 5 | 6;
        editor.commands.setHeading({ level });
        break;
      default:
        throw new TipTapError(`Unknown format: ${format}`);
    }

    log.info(`Applied ${format} formatting in document ${documentId}`);
  }

  /**
   * Delete/destroy document
   */
  deleteDocument(documentId: string): void {
    const docState = this.documents.get(documentId);
    if (docState) {
      docState.editor.destroy();
      this.documents.delete(documentId);

      // Remove DOM element
      const element = this.dom.window.document.getElementById(`editor-${documentId}`);
      element?.remove();

      log.info(`Deleted document: ${documentId}`);
    }
  }

  // ============================================================================
  // Line-based operations
  // ============================================================================

  /**
   * Get lines as array
   */
  getLines(documentId: string, startLine: number, endLine: number): string[] {
    const content = this.getContent(documentId, 'text') as string;
    const allLines = content.split('\n');
    return allLines.slice(startLine - 1, endLine); // Convert to 0-indexed
  }

  /**
   * Insert lines at position
   */
  insertLines(documentId: string, line: number, lines: string[]): void {
    const content = this.getContent(documentId, 'text') as string;
    const allLines = content.split('\n');
    allLines.splice(line - 1, 0, ...lines);
    this.setContent(documentId, allLines.join('\n'), 'text');
    log.info(`Inserted ${lines.length} lines at line ${line} in document ${documentId}`);
  }

  /**
   * Delete lines by range
   */
  deleteLines(documentId: string, startLine: number, endLine: number): void {
    const content = this.getContent(documentId, 'text') as string;
    const allLines = content.split('\n');
    allLines.splice(startLine - 1, endLine - startLine + 1);
    this.setContent(documentId, allLines.join('\n'), 'text');
    log.info(`Deleted lines ${startLine}-${endLine} in document ${documentId}`);
  }

  /**
   * Move lines from one position to another
   */
  moveLines(documentId: string, startLine: number, endLine: number, targetLine: number): void {
    const content = this.getContent(documentId, 'text') as string;
    const allLines = content.split('\n');

    // Extract lines to move
    const linesToMove = allLines.splice(startLine - 1, endLine - startLine + 1);

    // Adjust target if it's after the removed section
    // When we remove lines, everything after shifts up
    let adjustedTarget = targetLine;
    if (targetLine > endLine) {
      // Moving forward - target shifts up by number of lines removed
      adjustedTarget -= linesToMove.length;
    }
    // If targetLine < startLine, no adjustment needed (moving backward)

    // Insert at target
    allLines.splice(adjustedTarget - 1, 0, ...linesToMove);
    this.setContent(documentId, allLines.join('\n'), 'text');
    log.info(`Moved lines ${startLine}-${endLine} to line ${targetLine} in document ${documentId}`);
  }

  // ============================================================================
  // Block operations (Markdown-specific)
  // ============================================================================

  /**
   * Find heading by text and optional level
   */
  findHeading(
    documentId: string,
    text: string,
    level?: number
  ): { line: number; level: number } | null {
    const content = this.getContent(documentId, 'text') as string;
    const lines = content.split('\n');

    for (let i = 0; i < lines.length; i++) {
      const line = lines[i];
      const headingMatch = line.match(/^(#{1,6})\s+(.+)$/);

      if (headingMatch) {
        const headingLevel = headingMatch[1].length;
        const headingText = headingMatch[2].trim();

        if (headingText === text || headingText.includes(text)) {
          if (level === undefined || headingLevel === level) {
            return { line: i + 1, level: headingLevel };
          }
        }
      }
    }

    return null;
  }

  /**
   * Get block boundaries (from heading to next heading of same or higher level)
   */
  getBlockBoundaries(documentId: string, startLine: number): { start: number; end: number } {
    const content = this.getContent(documentId, 'text') as string;
    const lines = content.split('\n');

    // Find the heading level at startLine
    const startLineText = lines[startLine - 1];
    const headingMatch = startLineText.match(/^(#{1,6})\s+/);

    if (!headingMatch) {
      throw new TipTapError('Start line is not a heading');
    }

    const headingLevel = headingMatch[1].length;

    // Find the end (next heading of same or higher level)
    let endLine = lines.length;

    for (let i = startLine; i < lines.length; i++) {
      const line = lines[i];
      const nextHeadingMatch = line.match(/^(#{1,6})\s+/);

      if (nextHeadingMatch) {
        const nextLevel = nextHeadingMatch[1].length;
        if (nextLevel <= headingLevel) {
          endLine = i; // Don't include the next heading
          break;
        }
      }
    }

    return { start: startLine, end: endLine };
  }

  /**
   * Get block content by heading text
   */
  getBlock(documentId: string, headingText: string, level?: number): string[] | null {
    const heading = this.findHeading(documentId, headingText, level);
    if (!heading) return null;

    const boundaries = this.getBlockBoundaries(documentId, heading.line);
    return this.getLines(documentId, boundaries.start, boundaries.end);
  }

  /**
   * Move block to target line
   */
  moveBlock(documentId: string, headingText: string, targetLine: number, level?: number): void {
    const heading = this.findHeading(documentId, headingText, level);
    if (!heading) {
      throw new TipTapError(`Heading "${headingText}" not found`);
    }

    const boundaries = this.getBlockBoundaries(documentId, heading.line);
    this.moveLines(documentId, boundaries.start, boundaries.end, targetLine);
    log.info(`Moved block "${headingText}" to line ${targetLine}`);
  }

  /**
   * Cut a block (copy to clipboard and delete)
   */
  cutBlock(documentId: string, headingText: string, level?: number): string[] {
    const heading = this.findHeading(documentId, headingText, level);
    if (!heading) {
      throw new TipTapError(`Heading "${headingText}" not found`);
    }

    const boundaries = this.getBlockBoundaries(documentId, heading.line);
    const block = this.getLines(documentId, boundaries.start, boundaries.end);

    // Copy to clipboard
    const docState = this.documents.get(documentId);
    if (!docState) {
      throw new TipTapError(`Document ${documentId} not found`);
    }
    docState.clipboard = block.join('\n');

    // Delete the block
    this.deleteLines(documentId, boundaries.start, boundaries.end);

    log.info(`Cut block "${headingText}" (${block.length} lines) to clipboard`);
    return block;
  }

  /**
   * Copy a block to clipboard without deleting
   */
  copyBlock(documentId: string, headingText: string, level?: number): string[] {
    const heading = this.findHeading(documentId, headingText, level);
    if (!heading) {
      throw new TipTapError(`Heading "${headingText}" not found`);
    }

    const boundaries = this.getBlockBoundaries(documentId, heading.line);
    const block = this.getLines(documentId, boundaries.start, boundaries.end);

    // Copy to clipboard
    const docState = this.documents.get(documentId);
    if (!docState) {
      throw new TipTapError(`Document ${documentId} not found`);
    }
    docState.clipboard = block.join('\n');

    log.info(`Copied block "${headingText}" (${block.length} lines) to clipboard`);
    return block;
  }

  /**
   * Paste clipboard content as lines at specified line
   */
  pasteBlock(documentId: string, line: number): void {
    const docState = this.documents.get(documentId);
    if (!docState) {
      throw new TipTapError(`Document ${documentId} not found`);
    }

    if (!docState.clipboard) {
      throw new TipTapError('Clipboard is empty');
    }

    const lines = docState.clipboard.split('\n');
    this.insertLines(documentId, line, lines);

    log.info(`Pasted ${lines.length} lines from clipboard at line ${line}`);
  }

  /**
   * Get table of contents (all headings)
   */
  getTableOfContents(documentId: string): Array<{ line: number; level: number; text: string }> {
    const content = this.getContent(documentId, 'text') as string;
    const lines = content.split('\n');
    const toc: Array<{ line: number; level: number; text: string }> = [];

    for (let i = 0; i < lines.length; i++) {
      const line = lines[i];
      const headingMatch = line.match(/^(#{1,6})\s+(.+)$/);

      if (headingMatch) {
        toc.push({
          line: i + 1,
          level: headingMatch[1].length,
          text: headingMatch[2].trim()
        });
      }
    }

    return toc;
  }

  /**
   * Get hierarchical document structure from headings
   */
  getDocumentStructure(documentId: string): Array<{
    line: number;
    level: number;
    text: string;
    children: any[];
  }> {
    const flatToc = this.getTableOfContents(documentId);

    if (flatToc.length === 0) {
      return [];
    }

    // Build hierarchical structure
    const root: any[] = [];
    const stack: any[] = [];

    for (const heading of flatToc) {
      const node = {
        line: heading.line,
        level: heading.level,
        text: heading.text,
        children: []
      };

      // Pop stack until we find parent level
      while (stack.length > 0 && stack[stack.length - 1].level >= heading.level) {
        stack.pop();
      }

      // Add to parent's children or root
      if (stack.length === 0) {
        root.push(node);
      } else {
        stack[stack.length - 1].children.push(node);
      }

      // Push current node to stack
      stack.push(node);
    }

    return root;
  }

  /**
   * Normalize whitespace (collapse multiple blank lines to single)
   */
  normalizeWhitespace(documentId: string): void {
    const content = this.getContent(documentId, 'text') as string;
    const lines = content.split('\n');
    const normalized: string[] = [];
    let previousWasBlank = false;

    for (const line of lines) {
      const isBlank = line.trim() === '';

      if (isBlank) {
        if (!previousWasBlank) {
          normalized.push('');
          previousWasBlank = true;
        }
      } else {
        normalized.push(line);
        previousWasBlank = false;
      }
    }

    this.setContent(documentId, normalized.join('\n'), 'text');
    log.info(`Normalized whitespace in document ${documentId}`);
  }

  /**
   * Trim trailing whitespace from all lines
   */
  trimTrailingWhitespace(documentId: string): void {
    const content = this.getContent(documentId, 'text') as string;
    const lines = content.split('\n');
    const trimmed = lines.map((line) => line.trimEnd());

    this.setContent(documentId, trimmed.join('\n'), 'text');
    log.info(`Trimmed trailing whitespace in document ${documentId}`);
  }

  /**
   * Ensure file ends with newline
   */
  ensureFinalNewline(documentId: string): void {
    const content = this.getContent(documentId, 'text') as string;

    if (!content.endsWith('\n')) {
      this.setContent(documentId, content + '\n', 'text');
      log.info(`Added final newline to document ${documentId}`);
    }
  }

  /**
   * Extract all code blocks with language and line numbers
   */
  extractCodeBlocks(documentId: string): Array<{ line: number; language: string; code: string }> {
    const content = this.getContent(documentId, 'text') as string;
    const lines = content.split('\n');
    const codeBlocks: Array<{ line: number; language: string; code: string }> = [];
    let inCodeBlock = false;
    let blockStart = 0;
    let language = '';
    let codeLines: string[] = [];

    for (let i = 0; i < lines.length; i++) {
      const line = lines[i];

      if (line.startsWith('```')) {
        if (!inCodeBlock) {
          // Start of code block
          inCodeBlock = true;
          blockStart = i + 1;
          language = line.substring(3).trim();
          codeLines = [];
        } else {
          // End of code block
          inCodeBlock = false;
          codeBlocks.push({
            line: blockStart,
            language: language || 'plain',
            code: codeLines.join('\n')
          });
        }
      } else if (inCodeBlock) {
        codeLines.push(line);
      }
    }

    return codeBlocks;
  }

  /**
   * Extract all markdown links with line numbers
   */
  extractLinks(
    documentId: string
  ): Array<{ line: number; text: string; url: string; type: 'inline' | 'reference' }> {
    const content = this.getContent(documentId, 'text') as string;
    const lines = content.split('\n');
    const links: Array<{ line: number; text: string; url: string; type: 'inline' | 'reference' }> =
      [];

    // Regex for inline links: [text](url)
    const inlineLinkRegex = /'\[([^\]]+)\]\(([^)]+)\)'/g;
    // Regex for reference links: [text][ref] and [ref]: url
    const refLinkRegex = /'\[([^\]]+)\]\[([^\]]+)\]'/g;
    const refDefRegex = /^'\[([^\]]+)\]:\s*(.+)$'/;

    for (let i = 0; i < lines.length; i++) {
      const line = lines[i];

      // Find inline links
      let match;
      while ((match = inlineLinkRegex.exec(line)) !== null) {
        links.push({
          line: i + 1,
          text: match[1],
          url: match[2],
          type: 'inline'
        });
      }

      // Find reference definitions
      const refDefMatch = line.match(refDefRegex);
      if (refDefMatch) {
        links.push({
          line: i + 1,
          text: refDefMatch[1],
          url: refDefMatch[2],
          type: 'reference'
        });
      }
    }

    return links;
  }

  /**
   * Extract all image references with line numbers
   */
  extractImages(documentId: string): Array<{ line: number; alt: string; url: string }> {
    const content = this.getContent(documentId, 'text') as string;
    const lines = content.split('\n');
    const images: Array<{ line: number; alt: string; url: string }> = [];

    // Regex for images: ![alt](url)
    const imageRegex = /!\'\[([^\]]*)\]\(([^)]+)\)'/g;

    for (let i = 0; i < lines.length; i++) {
      const line = lines[i];
      let match;

      while ((match = imageRegex.exec(line)) !== null) {
        images.push({
          line: i + 1,
          alt: match[1],
          url: match[2]
        });
      }
    }

    return images;
  }

  /**
   * Convert heading levels (e.g., h2 -> h3)
   */
  convertHeadingLevels(documentId: string, fromLevel: number, toLevel: number): void {
    const content = this.getContent(documentId, 'text') as string;
    const lines = content.split('\n');
    const converted: string[] = [];

    for (const line of lines) {
      const headingMatch = line.match(/^(#{1,6})\s+(.+)$/);

      if (headingMatch && headingMatch[1].length === fromLevel) {
        const newHashes = '#'.repeat(toLevel);
        converted.push(`${newHashes} ${headingMatch[2]}`);
      } else {
        converted.push(line);
      }
    }

    this.setContent(documentId, converted.join('\n'), 'text');
    log.info(`Converted h${fromLevel} to h${toLevel} in document ${documentId}`);
  }

  /**
   * Auto-generate/update table of contents
   */
  updateTOC(documentId: string, insertLine: number, title = '## Table of Contents'): void {
    const toc = this.getTableOfContents(documentId);
    const tocLines: string[] = [title, ''];

    for (const heading of toc) {
      const indent = '  '.repeat(heading.level - 1);
      const link = heading.text
        .toLowerCase()
        .replace(/[^".\w\s-"]+/g, '')
        .replace(/\s+/g, '-');
      tocLines.push(`${indent}- [${heading.text}](#${link})`);
    }

    tocLines.push('');

    this.insertLines(documentId, insertLine, tocLines);
    log.info(`Inserted TOC at line ${insertLine} with ${toc.length} headings`);
  }

  /**
   * Get detailed document statistics
   */
  getStatistics(documentId: string): {
    lineCount: number;
    wordCount: number;
    charCount: number;
    headingCount: number;
    codeBlockCount: number;
    linkCount: number;
    imageCount: number;
    listItemCount: number;
  } {
    const content = this.getContent(documentId, 'text') as string;
    const lines = content.split('\n');

    // Count headings
    const headings = this.getTableOfContents(documentId);

    // Count code blocks
    const codeBlocks = this.extractCodeBlocks(documentId);

    // Count links
    const links = this.extractLinks(documentId);

    // Count images
    const images = this.extractImages(documentId);

    // Count list items
    let listItemCount = 0;
    for (const line of lines) {
      if (/^["\s"]*[-*+]\s/.test(line) || /^["\s"]*\d+\.\s/.test(line)) {
        listItemCount++;
      }
    }

    // Count words (split by whitespace, filter empty)
    const words = content.split(/\s+/).filter((w) => w.length > 0);

    return {
      lineCount: lines.length,
      wordCount: words.length,
      charCount: content.length,
      headingCount: headings.length,
      codeBlockCount: codeBlocks.length,
      linkCount: links.length,
      imageCount: images.length,
      listItemCount
    };
  }

  /**
   * Validate markdown syntax
   */
  validateMarkdown(documentId: string): {
    valid: boolean;
    errors: Array<{ line: number; message: string }>;
  } {
    const content = this.getContent(documentId, 'text') as string;
    const lines = content.split('\n');
    const errors: Array<{ line: number; message: string }> = [];

    let inCodeBlock = false;

    for (let i = 0; i < lines.length; i++) {
      const line = lines[i];

      // Check for code block markers
      if (line.startsWith('```')) {
        inCodeBlock = !inCodeBlock;
        continue;
      }

      // Skip validation inside code blocks
      if (inCodeBlock) continue;

      // Check for unmatched brackets in links
      const openBrackets = (line.match(/\[/g) || []).length;
      const closeBrackets = (line.match(/\]/g) || []).length;
      const openParens = (line.match(/\(/g) || []).length;
      const closeParens = (line.match(/\)/g) || []).length;

      if (openBrackets !== closeBrackets) {
        errors.push({
          line: i + 1,
          message: 'Unmatched square brackets'
        });
      }

      if (openParens !== closeParens) {
        errors.push({
          line: i + 1,
          message: 'Unmatched parentheses'
        });
      }

      // Check for malformed headings (# without space)
      if (/^#{1,6}[^\s#]/.test(line)) {
        errors.push({
          line: i + 1,
          message: 'Heading should have space after #'
        });
      }

      // Check for malformed links [text](url)
      if (/'\[[^\]]+\]\([^)]*$/.test(line) || /'\[[^\]]+\$\([^)]+\)\'/.test(line)) {
        errors.push({
          line: i + 1,
          message: 'Malformed link syntax'
        });
      }
    }

    // Check if code block was left open
    if (inCodeBlock) {
      errors.push({
        line: lines.length,
        message: 'Unclosed code block'
      });
    }

    return {
      valid: errors.length === 0,
      errors
    };
  }

  /**
   * Undo last operation using TipTap's native history
   */
  undo(documentId: string): boolean {
    const editor = this.getEditor(documentId);

    const canUndo = editor.can().undo();
    if (!canUndo) {
      log.info(`Cannot undo - at beginning of history`);
      return false;
    }

    const success = editor.commands.undo();
    if (success) {
      log.info(`Undo operation successful`);
    }
    return success;
  }

  /**
   * Redo last undone operation using TipTap's native history
   */
  redo(documentId: string): boolean {
    const editor = this.getEditor(documentId);

    const canRedo = editor.can().redo();
    if (!canRedo) {
      log.info(`Cannot redo - at end of history`);
      return false;
    }

    const success = editor.commands.redo();
    if (success) {
      log.info(`Redo operation successful`);
    }
    return success;
  }

  /**
   * Get history info - TipTap manages history internally
   */
  getHistoryInfo(documentId: string): { canUndo: boolean; canRedo: boolean } {
    const editor = this.getEditor(documentId);

    return {
      canUndo: editor.can().undo(),
      canRedo: editor.can().redo()
    };
  }

  /**
   * List all active documents
   */
  listDocuments(): string[] {
    return Array.from(this.documents.keys());
  }

  // ============================================================================
  // P3: Diff Operations
  // ============================================================================

  /**
   * Compute line-level diff between two documents
   * Returns added, removed, and modified lines
   */
  computeDiff(
    sourceDocId: string,
    targetDocId: string
  ): {
    added: Array<{ line: number; content: string }>;
    removed: Array<{ line: number; content: string }>;
    modified: Array<{ line: number; old: string; new: string }>;
  } {
    const sourceLines = this.getContent(sourceDocId, 'text').split('\n');
    const targetLines = this.getContent(targetDocId, 'text').split('\n');

    const added: Array<{ line: number; content: string }> = [];
    const removed: Array<{ line: number; content: string }> = [];
    const modified: Array<{ line: number; old: string; new: string }> = [];

    // Simple line-by-line comparison
    const maxLines = Math.max(sourceLines.length, targetLines.length);

    for (let i = 0; i < maxLines; i++) {
      const sourceLine = sourceLines[i];
      const targetLine = targetLines[i];

      if (sourceLine === undefined && targetLine !== undefined) {
        // Line added in target
        added.push({ line: i + 1, content: targetLine });
      } else if (sourceLine !== undefined && targetLine === undefined) {
        // Line removed in target
        removed.push({ line: i + 1, content: sourceLine });
      } else if (sourceLine !== targetLine) {
        // Line modified
        modified.push({ line: i + 1, old: sourceLine, new: targetLine });
      }
    }

    log.info(`Diff computed: +${added.length} -${removed.length} ~${modified.length}`);
    return { added, removed, modified };
  }

  /**
   * Get lines that have changed since a checkpoint
   * Uses document history to detect changes
   */
  getChangedLines(documentId: string): Array<number> {
    const editor = this.getEditor(documentId);
    const history = editor.state.history$ || { done: [], undone: [] };

    // Simple implementation: return all lines if there's any history
    // A more sophisticated version would track exact changed positions
    if (history.done.length === 0) {
      return []; // No changes
    }

    // For now, return all line numbers (simplified)
    // In production, you'd want to track positions from history steps
    const content = this.getContent(documentId, 'text');
    const lineCount = content.split('\n').length;

    log.info(`Changed lines detected: all ${lineCount} lines (simplified tracking)`);
    return Array.from({ length: lineCount }, (_, i) => i + 1);
  }

  /**
   * Apply minimal diff/patch to transform source to target
   */
  applyPatch(
    documentId: string,
    patch: {
      operations: Array<
        | { type: 'insert'; line: number; content: string }
        | { type: 'delete'; line: number }
        | { type: 'replace'; line: number; content: string }
      >;
    }
  ): void {
    // Apply operations in reverse order to maintain line numbers
    const operations = [...patch.operations].sort((a, b) => b.line - a.line);

    for (const op of operations) {
      switch (op.type) {
        case 'insert':
          this.insertLines(documentId, op.line, [op.content]);
          break;
        case 'delete':
          this.deleteLines(documentId, op.line, op.line);
          break;
        case 'replace':
          this.deleteLines(documentId, op.line, op.line);
          this.insertLines(documentId, op.line, [op.content]);
          break;
      }
    }

    log.info(`Applied patch with ${operations.length} operations`);
  }

  // ============================================================================
  // Text Transformation Operations
  // ============================================================================

  /**
   * Transform text in range with various operations
   */
  transformText(
    documentId: string,
    range: Range,
    transformation:
      | 'uppercase'
      | 'lowercase'
      | 'titlecase'
      | 'camelcase'
      | 'snakecase'
      | 'kebabcase'
      | 'slugify'
      | 'reverse'
  ): void {
    const text = this.getTextInRange(documentId, range);
    let transformed: string;

    switch (transformation) {
      case 'uppercase':
        transformed = text.toUpperCase();
        break;
      case 'lowercase':
        transformed = text.toLowerCase();
        break;
      case 'titlecase':
        transformed = text.replace(
          /\w\S*/g,
          (txt) => txt.charAt(0).toUpperCase() + txt.substring(1).toLowerCase()
        );
        break;
      case 'camelcase':
        transformed = text
          .replace(/(?:^\w|[A-Z]|\b\w)/g, (letter, index) =>
            index === 0 ? letter.toLowerCase() : letter.toUpperCase()
          )
          .replace(/\s+/g, '');
        break;
      case 'snakecase':
        transformed = text
          .replace(/\s+/g, '_')
          .replace(/([A-Z])/g, '_$1')
          .toLowerCase()
          .replace(/^_/, '');
        break;
      case 'kebabcase':
        transformed = text
          .replace(/\s+/g, '-')
          .replace(/([A-Z])/g, '-$1')
          .toLowerCase()
          .replace(/^-/, '');
        break;
      case 'slugify':
        transformed = text
          .toLowerCase()
          .replace(/[^\w\s-]/g, '')
          .replace(/\s+/g, '-')
          .replace(/-+/g, '-')
          .trim();
        break;
      case 'reverse':
        transformed = text.split('').reverse().join('');
        break;
    }

    this.replaceRange(documentId, range, transformed);
    log.info(`Transformed text with ${transformation} in document ${documentId}`);
  }

  /**
   * Sort lines in range
   */
  sortLines(documentId: string, startLine: number, endLine: number, descending = false): void {
    const lines = this.getLines(documentId, startLine, endLine);
    const sorted = descending ? lines.sort().reverse() : lines.sort();

    // Delete original lines
    this.deleteLines(documentId, startLine, endLine);
    // Insert sorted lines
    this.insertLines(documentId, startLine, sorted);

    log.info(
      `Sorted lines ${startLine}-${endLine} ${descending ? 'descending' : 'ascending'} in document ${documentId}`
    );
  }

  /**
   * Remove duplicate lines in range
   */
  deduplicateLines(documentId: string, startLine: number, endLine: number): void {
    const lines = this.getLines(documentId, startLine, endLine);
    const unique = [...new Set(lines)];

    // Delete original lines
    this.deleteLines(documentId, startLine, endLine);
    // Insert unique lines
    this.insertLines(documentId, startLine, unique);

    log.info(
      `Deduplicated lines ${startLine}-${endLine} (removed ${lines.length - unique.length} duplicates) in document ${documentId}`
    );
  }

  /**
   * Cleanup all editors
   */
  cleanup(): void {
    for (const [id, docState] of this.documents) {
      docState.editor.destroy();
    }
    this.documents.clear();
    log.info('Cleaned up all documents');
  }
}

// Export singleton instance
export const tiptapClient = new TipTapClient();
