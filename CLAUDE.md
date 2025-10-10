# CLAUDE.md

This file provides guidance to Claude Code (claude.ai/code) when working with code in this repository.

## Project Overview

This is an MCP (Model Context Protocol) server for TipTap text editor integration, providing atomic line/column-level text editing capabilities for AI assistants. The server allows AI to perform surgical text edits without regenerating entire paragraphs, significantly reducing token costs.

## Core Concept

Instead of asking AI to rewrite an entire paragraph to change one word, this MCP server enables operations like:
- "Cut from line 15, column 10 to line 15, column 25, paste at line 8, column 0"
- "Find all occurrences of 'algorithm' and replace the first one with 'method'"
- "Move paragraph from line 20-24 above line 10"

This saves tokens and preserves existing content precisely.

## Architecture

### Local STDIO Only
This project uses **local MCP STDIO transport only**. All Cloudflare Workers and remote deployment code has been archived to `.archive/`.

### Core Components

**TipTap Client** (`src/tiptap/client.ts`):
- Headless TipTap editor using JSDOM (no browser required)
- Manages virtual editor instances
- Provides line:column ↔ ProseMirror position conversion
- Handles clipboard operations per document
- Thread-safe document management

**MCP Tools** (`src/tools/tiptap.ts`):
- Document management (create, load, save, info)
- Text editing (insert, delete, replace, cut, copy, paste)
- Search & navigation (find_text)
- Formatting (bold, italic, headings)
- All operations use line:column positioning

**Main Server** (`src/index.ts`):
- FastMCP server with STDIO transport
- Registers TipTap tools
- No authentication (local only)

### Key Design Decisions

1. **Virtual DOM with JSDOM**: TipTap requires DOM elements, so we use JSDOM to create headless editors
2. **Line:Column Addressing**: More intuitive than ProseMirror offsets for AI/humans
3. **Per-Document State**: Each document has its own editor instance and clipboard
4. **Synchronous API**: All operations are synchronous for predictable behavior

## Common Development Commands

### Building
```bash
npm run build
# or
bun run build
```

### Testing
```bash
npm test
# or
bun test

npm run test:watch
```

### Development Server
```bash
npm run dev    # Auto-reload
# or
npm start      # Standard run
```

## Environment Configuration

No environment variables required for local operation. The server runs entirely locally via STDIO.

## Testing Strategy

Tests should cover:
- **Position Conversion**: line:column ↔ offset mapping
- **Edge Cases**: Empty documents, single line, multiline
- **Clipboard Operations**: Per-document clipboard isolation
- **Error Handling**: Invalid positions, missing documents
- **Concurrent Documents**: Multiple active documents

## Key Dependencies

**Runtime**:
- `@tiptap/core` - Core TipTap editor
- `@tiptap/pm` - ProseMirror library
- `@tiptap/starter-kit` - Basic extensions (paragraph, heading, bold, italic, etc.)
- `jsdom` - Virtual DOM for headless operation
- `fastmcp` - MCP server framework
- `zod` - Schema validation

**Editor Extensions Used**:
- StarterKit (Document, Paragraph, Text, Heading, Bold, Italic, Strike, etc.)
- TextAlign
- Placeholder

## Tool Categories

### Document Management (File-based only)
- `load_from_file` - Load document from filesystem
- `save_to_file` - Save document to filesystem
- `get_document_content` - Retrieve text/HTML/JSON
- `get_document_info` - Stats (lines, words, chars)
- `list_documents` - Active document IDs
- `delete_document` - Close document

### Editing
- `insert_text` - At line:column
- `delete_range` - From line:col to line:col
- `replace_range` - Replace range with new text
- `get_text_in_range` - Extract text from range

### Clipboard
- `cut_text` - Delete and copy to clipboard
- `copy_text` - Copy without deleting
- `paste_text` - Paste at position

### Search
- `find_text` - Find all positions (case sensitive option)

### Formatting
- `apply_formatting` - bold, italic, strike, code, h1-h6

### Block Operations
- `find_heading` - Find heading by text and level
- `get_block_boundaries` - Get start/end of markdown block
- `get_block` - Get markdown block by heading
- `move_block` - Move block to different position
- `cut_block` - Cut block to clipboard
- `copy_block` - Copy block to clipboard
- `paste_block` - Paste block at position

### Line Operations
- `get_lines` - Get specific line range
- `insert_lines` - Insert array of lines
- `delete_lines` - Delete line range
- `move_lines` - Move lines to new position

### Markdown Extraction
- `extract_code_blocks` - Get all code blocks with language
- `extract_links` - Get all links with line numbers
- `extract_images` - Get all image references

### Markdown Utilities
- `get_table_of_contents` - Extract all headings
- `update_toc` - Auto-generate table of contents
- `convert_heading_levels` - Change heading levels

### Validation & Statistics
- `validate_markdown` - Check markdown syntax
- `get_statistics` - Detailed document stats

### History
- `undo` - Undo last operation
- `redo` - Redo last undone operation
- `get_history` - View edit history

### Whitespace
- `normalize_whitespace` - Collapse multiple blank lines
- `trim_trailing_whitespace` - Remove trailing spaces
- `ensure_final_newline` - Ensure file ends with newline

### Batch Operations
- `execute_sequence` - Execute multiple operations atomically

## Position Coordinate System

All positions use **1-indexed line:column**:
```typescript
interface Position {
  line: number;    // 1-indexed (line 1 is first line)
  column: number;  // 1-indexed (column 1 is first char)
}
```

Example document:
```
Line 1: Hello world
Line 2: This is a test
```

- "Hello" starts at `{line: 1, column: 1}`
- "world" starts at `{line: 1, column: 7}`
- "This" starts at `{line: 2, column: 1}`

## Error Handling

Custom errors:
- `TipTapError` - Base error
- `PositionError` - Invalid line/column

All tool handlers catch errors and return user-friendly messages.

## Important Notes

- **No remote deployment**: All Cloudflare Workers code is archived
- **STDIO only**: Direct Claude Desktop integration
- **Stateful**: Documents persist until explicitly deleted
- **No persistence**: Documents are in-memory only (no disk storage by default)
- **Thread-safe**: Each document is isolated

## Future Enhancements

- File system integration (load/save from disk)
- Undo/redo support
- Multi-cursor operations
- Table editing
- Markdown ↔ HTML conversion
- Syntax highlighting for code blocks

# Important Instruction Reminders

Do what has been asked; nothing more, nothing less.
NEVER create files unless they're absolutely necessary for achieving your goal.
ALWAYS prefer editing an existing file to creating a new one.
NEVER proactively create documentation files (*.md) or README files unless explicitly requested.
