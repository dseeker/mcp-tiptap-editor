# MCP TipTap Editor

A Model Context Protocol (MCP) server that provides atomic, line/column-level text editing capabilities for AI assistants using TipTap, a headless rich text editor built on ProseMirror.

## Overview

This MCP server enables AI language models to perform precise text manipulation operations without regenerating entire paragraphs or sections. Instead of expensive token-heavy operations that rewrite large blocks of text, AI can execute atomic editing commands like:

- **Cut/Copy/Paste** text from specific line:column positions
- **Insert** text at precise locations
- **Move** paragraphs or sections without rewriting them
- **Select** and manipulate text ranges programmatically
- **Search/Replace** with position-aware operations
- **Format** text (bold, italic, headings) at specific positions

## Why TipTap for MCP?

Traditional LLM text editing involves regenerating entire sections, which:
- Wastes tokens and API costs
- Risks introducing unintended changes
- Lacks precision for surgical edits

TipTap provides:
- **ProseMirror foundation**: Robust document model with position tracking
- **Headless architecture**: No DOM required - perfect for server-side operations
- **Virtual document**: Instantiate editors in Node.js without a browser
- **Atomic operations**: Precise transformations tracked by line/column
- **Extensible**: Rich ecosystem of extensions for various text operations## Use Cases

The primary advantage of this MCP server is **token efficiency**. By performing surgical, atomic operations, AI assistants can make complex changes to documents with minimal token overhead, leading to faster response times and lower API costs.

### Token Savings Examples

| Operation | Traditional Regeneration | TipTap MCP Tool | Token Savings |
| :--- | :--- | :--- | :--- |
| **Move Paragraph** | Rewrite section (~500 tokens) | `move_lines` (~20 tokens) | **~96%** |
| **Rename Variable** | Rewrite code block (~300 tokens) | `replace_all` (~50 tokens) | **~83%** |
| **Indent 10 Lines** | Rewrite indented code (~150 tokens) | `indent_lines` (~20 tokens) | **~87%** |
| **Format 5 Matches**| Find & rewrite 5 times (~200 tokens) | `apply_formatting_to_matches` (~25 tokens) | **~88%** |

### Common Workflows
- **Precise Editing**: Change a single word at `line: 42, column: 15` without touching the rest of the sentence.
- **Structural Reorganization**: Move the "Conclusion" section before the "Discussion" section using a single `move_block` command.
- **Code Refactoring**: Rename a function across an entire document with one `replace_all` call.
- **Format Preservation**: Apply bold to a phrase while preserving all other existing formatting.## MCP Tools

The server provides a rich set of tools for AI assistants, categorized by function.

### Document Management
- `load_from_file`: Load document content from a file.
- `save_to_file`: Save document content to a file.
- `get_document_content`: Retrieve current document content in various formats (text, html, json).
- `get_document_info`: Get document statistics (lines, words, etc.), with an option for detailed markdown analysis.
- `list_documents`: List all active document IDs.
- `delete_document`: Close and delete a document instance.

### Editing & Text Manipulation
- `insert_text`: Insert text at a precise line:column position.
- `delete_range`: Delete text within a specific character-level range.
- `replace_range`: Replace text in a specific range.
- `replace_all`: Replace all occurrences of a search text.
- `delete_all_matches`: Delete all occurrences of a search text.

### Clipboard Operations
- `cut_text`: Cut a text range to the clipboard.
- `copy_text`: Copy a text range to the clipboard.
- `paste_text`: Paste clipboard content at a position.
- `cut_block`: Cut an entire markdown block (by heading) to the clipboard.
- `copy_block`: Copy an entire markdown block to the clipboard.
- `paste_block`: Paste a block from the clipboard.### Selection & Navigation
- `get_text_in_range`: Get the text content within a specific range.
- `select_paragraph_at_line`: Get the range of the paragraph at a given line.
- `select_word_at_position`: Get the range of the word at a given position.
- `expand_selection`: Intelligently expand a selection to the next semantic boundary (word, sentence, paragraph).
- `find_text`: Find all occurrences of text and return their positions.
- `find_heading`: Find a heading by its text and return its line number and level.

### Line-based Operations
- `get_lines`: Get a specific range of lines.
- `insert_lines`: Insert an array of lines at a specific position.
- `delete_lines`: Delete a range of lines.
- `move_lines`: Move a range of lines to a new position.
- `indent_lines`: Indent a range of lines.
- `dedent_lines`: Dedent a range of lines.
- `comment_lines`: Add comment syntax to a range of lines.
- `uncomment_lines`: Remove comment syntax from a range of lines.

### Markdown & Formatting
- `apply_formatting`: Apply formatting (bold, italic, etc.) to a text range.
- `apply_formatting_to_matches`: Apply formatting to all matches of a search.
- `promote_heading`: Decrease a heading's level (e.g., h3 -&gt; h2).
- `demote_heading`: Increase a heading's level (e.g., h2 -&gt; h3).
- `convert_to_list`: Convert a range of lines to a bullet or numbered list.
- `convert_list_type`: Toggle a list between bullet and numbered formats.
- `wrap_in_blockquote`: Wrap a range of lines in a blockquote.
- `extract_blockquote`: Remove blockquote formatting from a range of lines.
- `auto_format_code_blocks`: Automatically detect and add language tags to code blocks.
- `convert_heading_levels`: Change all headings of one level to another.### Structural Analysis & Navigation
- `get_table_of_contents`: Extract a table of contents with all headings.
- `get_block_boundaries`: Get the start and end lines for a markdown block.
- `get_block`: Get the content of an entire markdown section by its heading.
- `move_block`: Move an entire markdown section to a new position.
- `get_next_heading`: Find the next heading from a given line.
- `get_previous_heading`: Find the previous heading from a given line.
- `get_parent_heading`: Find the parent heading in the hierarchy.
- `get_sibling_headings`: Find all sibling headings under the same parent.

### Extraction
- `extract_code_blocks`: Get all code blocks with their language and content.
- `extract_links`: Get all links with their text and URL.
- `extract_images`: Get all image references.

### Whitespace & Utilities
- `normalize_whitespace`: Collapse multiple blank lines into a single one.
- `trim_trailing_whitespace`: Remove trailing whitespace from all lines.
- `ensure_final_newline`: Ensure the document ends with a newline.
- `validate_markdown`: Check for markdown syntax errors.

### History & Versioning
- `undo`: Undo the last operation.
- `redo`: Redo the last undone operation.
- `get_history`: Get the current undo/redo status.
- `compute_diff`: Compute the line-level difference between two documents.
- `apply_patch`: Apply a set of insert/delete/replace operations to a document.
- `get_changed_lines`: Get the line numbers that have changed since the document was created.

### Advanced Operations
- `execute_sequence`: Execute a sequence of multiple tool calls in a single transaction.## Architecture

This MCP server is designed for local-only use via standard input/output (STDIO), ensuring fast, low-latency communication with clients like Claude Desktop without the need for an HTTP server.

**Core Components**:
- `src/index.ts`: The main FastMCP server that manages tool definitions and communication.
- `src/tiptap/client.ts`: A powerful wrapper around a headless TipTap editor instance. It uses JSDOM to run in a Node.js environment and handles all core document manipulations.
- `src/tools/tiptap.ts`: Contains the definitions for all 69 MCP tools, mapping user-friendly commands to the underlying `tiptapClient` methods.

**Key Features**:
- **Line:Column Addressing**: All operations use a human-readable, 1-indexed `{line, column}` coordinate system for intuitive text manipulation.
- **Per-Document Instances**: The server can manage multiple independent document sessions, each with its own content, clipboard, and history.
- **Built-in History**: TipTap automatically maintains an undo/redo history (up to 100 operations deep) for each document.
- **Synchronous API**: The tool design ensures predictable, atomic operations, making it easier for AI assistants to reason about document state.

## Installation

```bash
# Clone repository
git clone https://github.com/yourusername/mcp-tiptap-editor.git
cd mcp-tiptap-editor

# Install dependencies
npm install
# or
bun install

# Build
npm run build
```

## Usage

### Claude Desktop Configuration

Add to your Claude Desktop config (`claude_desktop_config.json`):

```json
{
  "mcpServers": {
    "tiptap-editor": {
      "command": "node",
      "args": ["/path/to/mcp-tiptap-editor/dist/index.js"]
    }
  }
}
```

### Example Workflows

**Move paragraph without rewriting:**
```
1. load_from_file with initial content
2. find_heading "Introduction" → gets line 5
3. find_heading "Conclusion" → gets line 50
4. move_block "Introduction" to line 50
```

**Surgical word replacement:**
```
1. load_from_file "article.md"
2. find_text "algorithm" → returns all positions
3. select_word_at_position at first occurrence (line 12, col 15)
4. replace_range with "method"
```

## Development

```bash
# Run in development mode with auto-reload
npm run dev

# Run tests
npm test

# Run tests in watch mode
npm run test:watch
```

## Technical Details

### Dependencies
- **@tiptap/core** - Core TipTap editor
- **@tiptap/pm** - ProseMirror libraries
- **@tiptap/starter-kit** - Essential extensions
- **jsdom** - Virtual DOM for headless operation
- **fastmcp** - MCP server framework
- **zod** - Schema validation

### Editor Extensions
The server uses the following TipTap extensions:
- Document, Paragraph, Text (basic structure)
- Bold, Italic, Strike (formatting)
- Heading (h1-h6)
- BulletList, OrderedList, ListItem
- Blockquote, CodeBlock
- HardBreak, HorizontalRule

Additional extensions can be enabled as needed.

## Roadmap

- [ ] Support for collaborative editing cursors
- [ ] Rich text format conversion (Markdown ↔ HTML)
- [ ] Multi-document session management
- [ ] Custom extension support
- [ ] Performance optimization for large documents
- [ ] Syntax highlighting for code blocks
- [ ] Table manipulation operations

## License

MIT

## Contributing

Contributions welcome! This is an early-stage project exploring efficient text editing for AI assistants.

## Acknowledgments

- [TipTap](https://tiptap.dev/) - Headless editor framework
- [ProseMirror](https://prosemirror.net/) - Document editing foundation
- [Model Context Protocol](https://modelcontextprotocol.io/) - AI integration standard