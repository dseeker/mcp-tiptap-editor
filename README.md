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
- **Extensible**: Rich ecosystem of extensions for various text operations

## Use Cases

### Token Efficiency
```
Traditional: "Rewrite this 500-word paragraph with X changed"
→ Costs: ~600 tokens (regenerating entire paragraph)

TipTap MCP: "Cut line 15-18, paste above line 10"
→ Costs: ~20 tokens (surgical operation)
```

### Precise Editing
- Move a paragraph above another without rewriting either
- Change a single word at line 42, column 15
- Insert a sentence between two existing sentences
- Swap two sections without regenerating content

### Format Preservation
- Maintain existing formatting while making edits
- Apply formatting to specific ranges
- Track changes at document structure level

## MCP Tools

The server provides the following tools for AI assistants:

### Document Management
- `create_document` - Initialize a new TipTap document
- `load_document` - Load document from file
- `save_document` - Save document to file
- `get_document_content` - Retrieve current document content

### Selection & Navigation
- `select_range` - Select text by line:column range
- `get_selection` - Get current selection details
- `find_text` - Search and return positions
- `get_position_info` - Get line:column from offset or vice versa

### Editing Operations
- `insert_text` - Insert at specific position
- `delete_range` - Delete from line:column to line:column
- `replace_range` - Replace selected range with new text
- `cut_text` - Cut selected range to clipboard
- `copy_text` - Copy selected range to clipboard
- `paste_text` - Paste clipboard content at position

### Text Manipulation
- `move_range` - Move text range to new position
- `swap_ranges` - Swap two text ranges
- `duplicate_range` - Duplicate a text range

### Formatting
- `apply_formatting` - Apply bold, italic, heading, etc.
- `remove_formatting` - Strip formatting from range
- `get_formatting` - Query formatting at position

### Advanced Operations
- `split_paragraph` - Split at position
- `join_paragraphs` - Merge adjacent paragraphs
- `get_document_structure` - Get hierarchical outline
- `transform_text` - Apply custom transformations

## Architecture

### Virtual Editor
The server creates headless TipTap instances using JSDOM for server-side operation:

```typescript
import { Editor } from '@tiptap/core'
import StarterKit from '@tiptap/starter-kit'
import { JSDOM } from 'jsdom'

// Create virtual DOM element
const dom = new JSDOM('<!DOCTYPE html><div id="editor"></div>')
const element = dom.window.document.querySelector('#editor')

// Initialize headless editor
const editor = new Editor({
  element,
  extensions: [StarterKit],
  content: documentText
})
```

### Position Tracking
All operations use line:column coordinates for human-readable positioning:
- `{ line: 5, column: 12 }` - Line 5, character 12
- Automatic conversion to/from ProseMirror offsets
- Range-based operations: `{ from: {line, col}, to: {line, col} }`

### STDIO Transport
Local-only MCP implementation using standard input/output:
- No HTTP server required
- Direct integration with Claude Desktop and other MCP clients
- Fast, low-latency communication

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
1. create_document with initial content
2. find_text "Introduction" → gets line 5
3. find_text "Conclusion" → gets line 50
4. select_range from line 5-8 (intro paragraph)
5. cut_text
6. select_range line 50, column 0
7. paste_text
```

**Surgical word replacement:**
```
1. load_document "article.md"
2. find_text "algorithm" → returns all positions
3. select_range at first occurrence (line 12, col 15-24)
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
- [ ] Undo/redo with granular history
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
