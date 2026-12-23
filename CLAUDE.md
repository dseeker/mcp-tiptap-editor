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

- Headless ProseMirror documents (`src/tiptap/headless.ts`, no DOM, no browser)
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
- Registers TipTap tools, prompts (`src/prompts.ts`) and read-only resources (`src/resources.ts`)
- Large `edit.bulk_commit` calls ask the user through MCP elicitation (`src/elicitation.ts`)
- No authentication (local only)

### Key Design Decisions

1. **No DOM**: each document is a ProseMirror `EditorState` (StarterKit-compatible schema) with history, size-limit and one-undo-per-call plugins; html is parsed/serialised by a tiny built-in converter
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

No environment variables are required; optional ones are listed in README "Configuration and limits". The server runs entirely locally via STDIO.

## Testing Strategy

Tests should cover:

- **Position Conversion**: line:column ↔ offset mapping
- **Edge Cases**: Empty documents, single line, multiline
- **Clipboard Operations**: Per-document clipboard isolation
- **Error Handling**: Invalid positions, missing documents
- **Concurrent Documents**: Multiple active documents

## Key Dependencies

**Runtime**:

- `@tiptap/pm` - ProseMirror libraries (model, state, transform, history)
- `fastmcp` - MCP server framework
- `zod` - Schema validation

## Tool Categories

11 grouped MCP tools. Each is called with an `operation` param (see `src/tools/tiptap-grouped.ts`; README has full operation lists):

- `document` - create, set_content, load_from_file (id defaults to file name), list_files, save_to_file, read (windowed/heading), get_content, get_info, list, delete, changes (since rev), compute_diff, apply_patch (unified diff by context, `dryRun`)
- `edit` - insert_text, delete_range, replace_range, replace_all, replace_unique, insert_before/after (`within` heading path), bulk + bulk_commit (preview token), get_text_range, get_lines, insert_lines, delete_lines, move_lines
- `clipboard` - cut/copy/paste for text and blocks (per-document clipboard)
- `search` - find_text (compact snippets, safe regex), find_heading, format_matches, delete_matches, get_changes
- `navigate` - outline, select (selector grammar), get_next/previous/parent/siblings, get_boundaries, get_block, move_block, select_*, expand_selection
- `structure` - get_toc, get_hierarchy, extract_code/links/images, validate (`autofix`), auto_format_code, update_toc, get_statistics
- `section` - get, replace_body, delete, move, duplicate, swap, rename (fixes `#slug` links), concat, split_by_heading; heading-path addressing, cross-document via `toDocumentId`
- `format` - styles, headings, lists, quotes, case conversions, sort/dedupe lines, whitespace, comments
- `data` - markdown tables/lists as data: table_get, set_cell, add_row, delete_row, sort_by, list_add_item, list_toggle_task, list_sort
- `history` - undo, redo, get_history, checkpoint, revert, list_checkpoints, diff
- `execute_sequence` - batch operations atomically; `mode:'mapped'` makes all coordinates refer to the original document

## Position Coordinate System

All positions use **1-indexed line:column**:

```typescript
interface Position {
  line: number; // 1-indexed (line 1 is first line)
  column: number; // 1-indexed (column 1 is first char)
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

- **STDIO only**: stdout carries JSON-RPC. Never write to stdout (`console.log`); use stderr.
- **Stateful**: documents live in memory until deleted. File-bound documents (loaded, or saved as text) are auto-saved after each mutating call and reloaded if the file changed (`TIPTAP_AUTOSAVE=off` disables); see README.
- **Line model**: content is one paragraph per line. Markdown is plain text, not real TipTap nodes (see HANDOFF.md).
- **Single process**: shared in-memory Map; tool calls are serialised; document count and size are limited (README).

## Roadmap

Single source of truth: `HANDOFF.md` (open tasks and decisions). The README carries only a short summary. `CHANGELOG.md` is written by semantic-release; do not edit it.

# Important Instruction Reminders

Do what has been asked; nothing more, nothing less.
NEVER create files unless they're absolutely necessary for achieving your goal.
ALWAYS prefer editing an existing file to creating a new one.
NEVER proactively create documentation files (*.md) or README files unless explicitly requested.
