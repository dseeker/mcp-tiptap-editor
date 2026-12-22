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

| Operation            | Traditional Regeneration             | TipTap MCP Tool                            | Token Savings |
| :------------------- | :----------------------------------- | :----------------------------------------- | :------------ |
| **Move Paragraph**   | Rewrite section (~500 tokens)        | `move_lines` (~20 tokens)                  | **~96%**      |
| **Rename Variable**  | Rewrite code block (~300 tokens)     | `replace_all` (~50 tokens)                 | **~83%**      |
| **Indent 10 Lines**  | Rewrite indented code (~150 tokens)  | `indent_lines` (~20 tokens)                | **~87%**      |
| **Format 5 Matches** | Find & rewrite 5 times (~200 tokens) | `apply_formatting_to_matches` (~25 tokens) | **~88%**      |

### Common Workflows

- **Precise Editing**: Change a single word at `line: 42, column: 15` without touching the rest of the sentence.
- **Structural Reorganization**: Move the "Conclusion" section before the "Discussion" section using a single `move_block` command.
- **Code Refactoring**: Rename a function across an entire document with one `replace_all` call.
- **Format Preservation**: Apply bold to a phrase while preserving all other existing formatting.## MCP Tools

The server provides **11 grouped tools** for AI assistants, organized by operation type. Each tool accepts an `operation` parameter to specify the specific action to perform. This design reduces cognitive load and improves AI discoverability compared to having 65+ individual tools.

### Tool Groups Overview

| Tool Group    | Operations Count | Purpose                                                                                                                                                                                                                                                                                                                                    |
| :------------ | :--------------- | :----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| **document**  | 12               | Document lifecycle (create, set_content, load, save, read, get_content, get_info, list, delete, changes, compute_diff, apply_patch)                                                                                                                                                                                                        |
| **edit**      | 14               | Direct text manipulation (insert_text, delete_range, replace_range, replace_all, replace_unique, insert_before, insert_after, bulk, bulk_commit, get_text_range, get_lines, insert_lines, delete_lines, move_lines)                                                                                                                        |
| **clipboard** | 6                | Cut/copy/paste operations (cut_text, copy_text, paste_text, cut_block, copy_block, paste_block)                                                                                                                                                                                                                                            |
| **search**    | 5                | Find and locate content (find_text, find_heading, format_matches, delete_matches, get_changes)                                                                                                                                                                                                                                             |
| **navigate**  | 12               | Navigate document structure (outline, select, get_next, get_previous, get_parent, get_siblings, get_boundaries, get_block, move_block, select_paragraph, select_word, expand_selection)                                                                                                                                                    |
| **structure** | 9                | Analyze document structure (get_toc, get_hierarchy, extract_code, extract_links, extract_images, validate [autofix], auto_format_code, update_toc, get_statistics)                                                                                                                                                                         |
| **format**    | 24               | Text styling and transformation (apply_style, apply_heading, convert_levels, indent, dedent, to_list, toggle_list_type, wrap_quote, extract_quote, uppercase, lowercase, titlecase, camelcase, snakecase, kebabcase, slugify, reverse, sort_lines, deduplicate_lines, normalize_whitespace, trim_trailing, ensure_newline, toggle_comment) |
| **section**   | 9                | Heading-path sections (get, replace_body, delete, move, duplicate, swap, rename, concat, split_by_heading); cross-document via toDocumentId                                                                                                                                                                                                |
| **data**      | 8                | Markdown tables/lists as data (table_get, set_cell, add_row, delete_row, sort_by, list_add_item, list_toggle_task, list_sort); address by nth/within/line                                                                                                                                                                                  |
| **history**   | 7                | Undo/redo and checkpoints (undo, redo, get_history, checkpoint, revert, list_checkpoints, diff)                                                                                                                                                                                                                                            |
| **sequence**  | 1                | Batch operations (execute a sequence of operations atomically)                                                                                                                                                                                                                                                                             |

### Usage Pattern

All grouped tools follow this pattern:

```typescript
// Example: Get document content
{
  "tool": "document",
  "documentId": "my-doc",
  "operation": "get_content",
  "format": "text"  // operation-specific parameters
}

// Example: Replace all occurrences
{
  "tool": "edit",
  "documentId": "my-doc",
  "operation": "replace_all",
  "searchText": "foo",
  "replaceText": "bar",
  "caseSensitive": false
}

// Example: Move lines
{
  "tool": "edit",
  "documentId": "my-doc",
  "operation": "move_lines",
  "startLine": 10,
  "endLine": 15,
  "targetLine": 5
}
```

### Detailed Tool Operations

<details>
<summary><b>document</b> - Document Management (12 operations)</summary>

- **load_from_file**: Load document from filesystem (`documentId` defaults to the file name)
- **list_files**: List loadable `.md`/`.markdown`/`.txt` files under the allowed roots
- **save_to_file**: Save document to filesystem. Text round-trips byte-exact: indentation, space runs, tabs and trailing spaces are kept (one paragraph per line, no HTML parsing). A UTF-8 BOM is stripped on load and a CRLF file (every break `\r\n`) is normalized to `\n` in memory; both are restored on text save. Mixed line endings are kept as-is (stray `\r` stays in the line). A final newline is kept as a trailing empty line, so its presence or absence round-trips.
- **get_content**: Retrieve content (text/html/json format)
- **get_info**: Get statistics (lines, words, characters)
- **list**: List all active document IDs
- **delete**: Close and remove document
- **compute_diff**: Calculate line-level diff between two documents
- **apply_patch**: Apply a unified diff by context (offset-tolerant, atomic, one undo step, `dryRun`) or the legacy `{operations}` list
- **create / set_content / read / changes**: create or replace a document, windowed read (`maxTokens`, `cursor`, `heading`), diff since a revision

</details>

<details>
<summary><b>edit</b> - Text Editing (9 operations)</summary>

- **insert_text**: Insert at line:column position
- **delete_range**: Delete character-level range
- **replace_range**: Replace specific range
- **replace_all**: Replace all text occurrences
- **get_text_range**: Extract text from range
- **get_lines**: Get specific line range
- **insert_lines**: Insert array of lines
- **delete_lines**: Delete line range
- **move_lines**: Move lines to new position

</details>

<details>
<summary><b>clipboard</b> - Clipboard Operations (6 operations)</summary>

- **cut_text**: Cut text range to clipboard
- **copy_text**: Copy text range to clipboard
- **paste_text**: Paste at position
- **cut_block**: Cut markdown block by heading
- **copy_block**: Copy markdown block
- **paste_block**: Paste block at line

</details>

<details>
<summary><b>search</b> - Search & Find (5 operations)</summary>

- **find_text**: Find all text occurrences with positions
- **find_heading**: Find heading by text, return line and level
- **format_matches**: Apply formatting to all matches
- **delete_matches**: Delete all text matches
- **get_changes**: Get line numbers that changed

</details>

<details>
<summary><b>navigate</b> - Navigation (12 operations)</summary>

- **outline**: headings with line numbers
- **select**: selector grammar (`codeblock[lang=ts]:nth(2)`, `list:last`, `paragraph:containing('TODO')`) returning line ranges

- **get_next**: Get next heading from position
- **get_previous**: Get previous heading from position
- **get_parent**: Get parent heading in hierarchy
- **get_siblings**: Get sibling headings
- **get_boundaries**: Get block start/end lines
- **get_block**: Get markdown section by heading
- **move_block**: Move markdown section
- **select_paragraph**: Get paragraph range at line
- **select_word**: Get word range at position
- **expand_selection**: Expand to word/sentence/paragraph

</details>

<details>
<summary><b>structure</b> - Structure Analysis (9 operations)</summary>

- **get_toc**: Extract table of contents
- **get_hierarchy**: Get document heading hierarchy
- **extract_code**: Get all code blocks with language
- **extract_links**: Get all links with URLs
- **extract_images**: Get all image references
- **validate**: Check markdown syntax; `autofix: true` applies safe mechanical fixes (trailing whitespace, blank-line runs, list markers, heading spacing) in one undo step and returns a summary
- **auto_format_code**: Auto-detect code block languages
- **update_toc**: Generate/update table of contents
- **get_statistics**: Get detailed document statistics

</details>

<details>
<summary><b>format</b> - Formatting & Transformation (24 operations)</summary>

**Styling:**

- **apply_style**: Apply bold/italic/strike/code to range
- **apply_heading**: Convert line to heading (h1-h6)
- **convert_levels**: Change heading levels (h2→h3, etc.)

**Layout:**

- **indent**: Indent line range
- **dedent**: Dedent line range
- **to_list**: Convert lines to bullet/numbered list
- **toggle_list_type**: Toggle bullet ↔ numbered
- **wrap_quote**: Wrap lines in blockquote
- **extract_quote**: Remove blockquote formatting
- **toggle_comment**: Add/remove comment syntax

**Text Transformation:**

- **uppercase**: Transform to UPPERCASE
- **lowercase**: Transform to lowercase
- **titlecase**: Transform To Title Case
- **camelcase**: Transform toCamelCase
- **snakecase**: Transform to_snake_case
- **kebabcase**: Transform to-kebab-case
- **slugify**: Transform to-url-slug
- **reverse**: Reverse text

**Utilities:**

- **sort_lines**: Sort lines alphabetically
- **deduplicate_lines**: Remove duplicate lines
- **normalize_whitespace**: Collapse blank lines
- **trim_trailing**: Remove trailing whitespace
- **ensure_newline**: Ensure final newline

</details>

<details>
<summary><b>history</b> - History Operations (7 operations)</summary>

- **undo**: Undo last operation
- **redo**: Redo last undone operation
- **get_history**: Get undo/redo availability status
- **checkpoint / revert / list_checkpoints / diff**: named checkpoints; `revert` is one undoable step

</details>

<details>
<summary><b>sequence</b> - Batch Operations</summary>

Execute multiple operations atomically in sequence. Aborts on first error.

```typescript
{
  "tool": "execute_sequence",
  "documentId": "my-doc",
  "operations": [
    { "tool": "clipboard", "operation": "cut_text", "params": { "range": {...} } },
    { "tool": "clipboard", "operation": "paste_text", "params": { "position": {...} } }
  ]
}
```

**Token Efficiency**: 3-5 operations in one call saves ~50-100 tokens vs individual calls.
</details>## Architecture

This MCP server is designed for local-only use via standard input/output (STDIO), ensuring fast, low-latency communication with clients like Claude Desktop without the need for an HTTP server.

**Core Components**:

- `src/index.ts`: The main FastMCP server that manages tool definitions and communication.
- `src/tiptap/client.ts`: document manager and all core manipulations on headless ProseMirror state (`src/tiptap/headless.ts`: schema, history, DOM-free html converter); no JSDOM.
- `src/tools/`: Grouped tool definitions organized by operation type:
  - `document.ts` - Document lifecycle operations
  - `edit.ts` - Text editing operations
  - `clipboard.ts` - Cut/copy/paste operations
  - `search.ts` - Search and find operations
  - `navigate.ts` - Navigation operations
  - `structure.ts` - Structure analysis operations
  - `format.ts` - Formatting and transformation operations
  - `history.ts` - Undo/redo operations
  - `sequence.ts` - Batch operation execution
  - `tiptap-grouped.ts` - Exports all grouped tools
  - `index.ts` - Tool registry and MCP server registration

**Design Philosophy**:

- **Grouped Tools**: 9 tool groups instead of 65 flat tools for better AI discoverability (8x reduction in top-level tools)
- **Operation Parameter**: Each tool group uses an `operation` enum to specify the specific action
- **Token Efficiency**: Atomic operations save 83-96% tokens vs regenerating content
- **Line:Column Addressing**: All operations use a human-readable, 1-indexed `{line, column}` coordinate system for intuitive text manipulation.
- **Headings**: ATX (`## Title`) and setext (`Title` over `===` or `---`) headings are recognised outside code fences, comments and front matter. A setext heading is addressed by its text line; the underline belongs to the heading, so the section body starts after it. As in CommonMark, text directly above `---` without a blank line is a heading.
- **Per-Document Instances**: The server can manage multiple independent document sessions, each with its own content, clipboard, and history.
- **Built-in History**: TipTap automatically maintains an undo/redo history (up to 100 operations deep) for each document.
- **Synchronous API**: The tool design ensures predictable, atomic operations, making it easier for AI assistants to reason about document state.

## Installation

### From Source (for Developers)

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

This MCP server can be integrated with any AI assistant that supports the Model Context Protocol. Below are configuration instructions for common tools.

### Claude Desktop

Claude Desktop uses a `claude_desktop_config.json` file, typically located in your user configuration directory. Add the `mcpServers` block to this file.

**Recommended (run from NPM):**
This configuration uses `npx` to automatically download and run the latest version of the editor from the NPM registry.

```json
{
  "mcpServers": {
    "tiptap-editor": {
      "command": "npx",
      "args": ["-y", "mcp-tiptap-editor"]
    }
  }
}
```

**For Developers (run from source):**
If you are developing the server locally, point the command to your build output.

```json
{
  "mcpServers": {
    "tiptap-editor": {
      "command": "bun",
      "args": ["/path/to/your/mcp-tiptap-editor/dist/index.js"]
    }
  }
}
```

### Claude Code CLI (`claude-code`)

the quickest way to add the server is with the `claude mcp add` command:

```bash
claude mcp add mcp-tiptap-editor --scope user -- npx -y mcp-tiptap-editor
```

You can verify the installation by running `claude mcp list`.

### AI Assistant Integration

This tool can be integrated with any AI assistant that supports the Model Context Protocol (MCP).

#### **Manual Configuration (All Other Tools)**

For most other tools, you will need to add the following JSON object to their respective configuration files.

**1. The MCP Server Object**

Copy this JSON snippet. This is the only configuration you need.

```json
{
  "mcpServers": {
    "mcp-tiptap-editor": {
      "command": "npx",
      "args": ["-y", "mcp-tiptap-editor"]
    }
  }
}
```

**2. Locate Your Tool's Configuration File**

Find the appropriate configuration file for your tool and paste the `mcpServers` object into it.

- **Claude (Manual):**
  - **Linux:** `~/.config/Claude/claude_desktop_config.json`
  - **macOS:** `~/Library/Application Support/Claude/claude_desktop_config.json`
  - **Windows:** `%APPDATA%\Claude\claude_desktop_config.json`
- **Google Gemini CLI:** `~/.gemini/settings.json`
- **Windsurf (Codium):** `~/.codeium/windsurf/mcp_config.json`
- **Roo Code:** `cline_mcp_settings.json` (location may vary)

#### **GUI-Based Setup**

Some tools allow you to add MCP servers through their settings interface.

- **Cursor:**
  1.  Go to `File > Settings > MCP Tools`.
  2.  Click "Add Custom MCP".
  3.  Enter the **Name** (`mcp-tiptap-editor`), **Command** (`npx`), and **Args** (`-y`, `mcp-tiptap-editor`).

- **JetBrains AI Assistant (IntelliJ, PyCharm, etc.):**
  1.  Go to `Settings > Tools > AI Assistant > Model Context Protocol (MCP)`.
  2.  Add a new server with the same command and arguments.

After adding the configuration, you may need to restart the tool or use a built-in "refresh" command to load the `mcp-tiptap-editor`.

### Example Workflows

**Move a paragraph without rewriting:**

```typescript
// 1. Load document
document.load_from_file({ documentId: 'article', filePath: 'article.md' });

// 2. Find section locations
search.find_heading({ documentId: 'article', operation: 'find_heading', text: 'Introduction' }); // → line 5
search.find_heading({ documentId: 'article', operation: 'find_heading', text: 'Conclusion' }); // → line 50

// 3. Move the Introduction section
navigate.move_block({
  documentId: 'article',
  operation: 'move_block',
  headingText: 'Introduction',
  targetLine: 50
});
```

**Surgical word replacement:**

```typescript
// 1. Load document
document.load_from_file({ documentId: "article", filePath: "article.md" })

// 2. Find all occurrences
search.find_text({ documentId: "article", operation: "find_text", searchText: "algorithm" }) // → returns positions

// 3. Select word at first occurrence
navigate.select_word({ documentId: "article", operation: "select_word", line: 12, column: 15 }) // → returns range

// 4. Replace with new text
edit.replace_range({ documentId: "article", operation: "replace_range", range: {...}, text: "method" })
```

**Batch formatting cleanup:**

```typescript
// Execute multiple operations atomically
execute_sequence({
  documentId: 'article',
  operations: [
    { tool: 'format', operation: 'normalize_whitespace', params: {} },
    { tool: 'format', operation: 'trim_trailing', params: {} },
    { tool: 'format', operation: 'ensure_newline', params: {} }
  ]
});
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

- **@tiptap/pm** - ProseMirror libraries (model, state, transform, history)
- **fastmcp** - MCP server framework
- **zod** - Schema validation

### Bundle Size

`dist/index.js` was 13.1 MB unminified (jsdom 3.4 MB, effect 2.1 MB, undici 1.0 MB). `--minify` took it to 7 MB; dropping jsdom and the TipTap `Editor` (documents are plain headless ProseMirror state) took it to 3.6 MB with initialize + tools/list at ~0.35 s (was ~0.6 s).

- Externalizing big packages was rejected: smaller file but startup ~2x slower.
- CI (`.github/workflows/ci.yml`) smoke-tests the built bundle with `scripts/eval/smoke.mjs` on Node 18/20/22.

### Editor Extensions

The server uses the following TipTap extensions:

- Document, Paragraph, Text (basic structure)
- Bold, Italic, Strike (formatting)
- Heading (h1-h6)
- BulletList, OrderedList, ListItem
- Blockquote, CodeBlock
- HardBreak, HorizontalRule

Additional extensions can be enabled as needed.

### Resources and elicitation

Both are optional protocol features; `tools/list` is unaffected.

Read-only resources (reads never change the revision; URL-encode ids and paths; `documentId` supports completion):

- `tiptap://documents` - open document ids with line counts
- `tiptap://doc/{documentId}` - full text
- `tiptap://doc/{documentId}/outline` - same output as `navigate.outline`
- `tiptap://doc/{documentId}/section/{path}` - section body without its heading line, e.g. `/section/Parent%20%3E%20Child`

The full text and section resources stop at 20,000 characters and end with a `[truncated at 20000 chars; ...]` line; use `document.read` for the rest. The outline is never cut. A literal `%` in an id or heading must be written `%25` (`/section/100%25%20done`): a raw `%` fails in fastmcp before the server sees the request.

Subscriptions are not offered: fastmcp 3 cannot advertise `resources.subscribe`.

Elicitation: `edit.bulk_commit` and `edit.bulk` with `dryRun:false` ask the user to confirm when they change 50 or more matches, or 10 or more matches that amount to at least 25% of the document's line count. Matches whose replacement equals the matched text do not count.

- **Fail closed**: if the client declared the `elicitation` capability, only an explicit yes applies the edit. Decline, cancel, a client error, a disconnect, a malformed answer or no answer in time fails with `commit not confirmed` and changes nothing. The token is spent, so run the preview again to retry.
- **Timeout**: 45 s; set `TIPTAP_ELICIT_TIMEOUT_MS` to change it. Keep it below the client's tool-call timeout.
- **No capability**: if the client did not declare `elicitation`, the edit proceeds without a prompt. The same applies if the session is still unknown 5 s after the call (fastmcp announces it only once the client has answered `roots/list`).
- **Edits while waiting**: if the document changes before the user answers, the call fails with `document changed while waiting for confirmation`.
- **`execute_sequence`** asks once, before any step runs, counting matches in the document as it is at that moment; matches that earlier steps would add or remove are not foreseen. A `bulk_commit` after a step that edits the document is rejected up front, because its token would be stale.
- **Known limit**: cancelling the tool call while the prompt is open is not detected (fastmcp 3.35 does not pass on the abort signal). The edit still needs an explicit yes, and the prompt ends at the timeout.

## Roadmap

Based on a review against the MCP spec (revision 2025-11-25, checked from memory, re-verify against current docs before implementing) and a TipTap coverage analysis (installed: TipTap 2.27.3, fastmcp 1.27.7).

**Done (2.0.0):** 9 grouped tools, line:column editing, file load/save, undo/redo, block/markdown helpers, batch sequences.

### P0 - Correctness and safety

- [x] Stop writing to stdout (`console.log` in `src/tools/index.ts` and the logger's `info` break STDIO framing); log to stderr
- [x] HTML-escape text when building paragraphs (`<`, `>`, `&` currently corrupt content)
- [x] Confine `load`/`save` file paths (allowed roots / MCP roots, size cap, `overwrite` flag)
- [x] Return `isError` on failures (throw `UserError`) instead of plain text
- File I/O opens with `O_NOFOLLOW` and reads/writes through the same file descriptor with a byte cap. Set `TIPTAP_ALLOWED_ROOTS` to a project dir (filesystem root and home are refused).

### P1 - MCP spec compliance and DX

- [x] Per-operation required-param validation (`requireParams`, `Requires:` lines in descriptions); full `oneOf` schemas not done (flat schema kept for client compatibility and token cost)
- [x] Tool `title` and conservative annotations (every group has a mutating operation, so `readOnlyHint: false`, `destructiveHint: true`, `openWorldHint: false`); splitting read-only operations into separate tools would rename tools (breaking), so not done
- [ ] `outputSchema` / `structuredContent` for read operations (check fastmcp 3.x support)
- [x] `document.create` and `set_content`
- [x] End-to-end MCP tests over real STDIO (`src/test/e2e-stdio.test.ts`)
- [x] Limits: `TIPTAP_MAX_DOCUMENTS` (50), `TIPTAP_MAX_DOCUMENT_BYTES` (5 MiB); idle eviction not done
- [x] Upgraded to fastmcp 3.x / SDK 1.32 (fastmcp 1.27 never declared the `completions` capability, so the server crashed on startup with current SDKs)

### Product direction

Goal: the model never re-emits text it only wants to move, rename or tweak. It sends short references (quoted context, heading paths, anchors) and the server does the copying and transforming. Output tokens cost about 5x input tokens and are slow, so features are ranked by (token savings x reliability) / effort, not by TipTap coverage. Raw TipTap features (tables, marks, ...) come only where they enable a reference-based operation.

Note: the ideas below come from an Opus brainstorm that did not check the MCP spec live (spec notes are from memory, revision 2025-11-25); verify before building resources, prompts or structured output.

### Phase A - Reliable, cheap edits (works on the current line model)

- [x] `edit.replace_unique` / `insert_before` / `insert_after`: edit by quoted context, error with candidate snippets if 0 or more than 1 match; optional `within` section
- [x] Minimal mutation results: `{changed ranges, lines_delta, rev, hash}` instead of echoed content; revision counter per document
- [x] `expect` preconditions on mutations (`rev` or `text`), refuse on mismatch
- [x] Outline-first reading: `navigate.outline` (heading path, line, word count, hash) and windowed `read` with `maxTokens` and a `next` cursor
- [x] Search results with snippet, section path, line/col; multi-document search
- [x] Named checkpoints: `history.checkpoint`, `revert`, `diff {from}`
- [x] Write-through safety: `load` records mtime and hash, `save` refuses if the file changed on disk
- Notes: regex search runs in a `node:vm` sandbox with a 300 ms timeout (accurate on node, late/absent for polynomial patterns under bun); `revert` is one undoable step; the `find_text` output format is now compact snippets (breaking for parsers of the old text)

### Phase B - Reference operations

- [x] Section ops by heading path (`get`, `replace_body`, `move`, `duplicate`, `delete`, `swap`), including across documents, plus `concat` and `split_by_heading` (named clipboard slots not built)
- [x] `execute_sequence` v2: all positions refer to the original document and are mapped through each step (one transaction + mapping), all-or-nothing, per-step `expect`
- [x] Bulk edit with preview and commit (`edit.bulk` dry run + `edit.bulk_commit {token}`; regex runs in a timed sandbox)
- [x] `document.changes {since_rev}`: diff since last read
- [x] MCP prompts that teach the cheap workflow (outline, find, anchored edit, expect)
- [ ] `outputSchema` / `structuredContent` for read operations (check fastmcp 3 support)
- Notes: fastmcp 3 supports `outputSchema`/`structuredContent` (verified via Context7) so the remaining item is unblocked but not built; `tools/list` is ~22.8k chars of a 24k guarded cap, so new operations need description trimming; mapped sequences use a coordinate table (ops not listed run unmapped); `bulk` is single-line only

### Phase C - Reference features on the line model

Decision: the TipTap v3 + real-markdown-nodes migration is dropped from this phase. The line model keeps markdown files byte-exact; converting to ProseMirror nodes and back would normalise (reformat) user files, which defeats surgical editing. Revisit only if a feature needs real nodes (tables, task lists).

- [x] Setext headings in every heading-based operation; `history.revert` as one undoable step
- [x] `section.rename`: rename a heading and fix `#slug` links (duplicate-heading suffixes included)
- [x] `document.apply_patch` accepting a unified diff, applied by context (offset-tolerant, atomic, one undo step, `dryRun`)
- [x] `structure.validate {autofix}`: server-side lint and mechanical fixes, summary-only result
- [x] `navigate.select`: tiny selector grammar (`codeblock[lang=ts]:nth(2)`, `list:last`, `paragraph:containing('TODO')`) returning line ranges
- [-] `outputSchema` / `structuredContent`: dropped for now. Clients forward text and structured payloads both to the model, so it adds tokens instead of saving them; revisit only for programmatic (non-LLM) clients
- [ ] Stable block anchors that survive edits (only if `expect` + mapped sequences prove insufficient)

### Current state and next steps

Phases 0-C done; Phase D done except skipped templates. 11 tools, 773 tests, `tools/list` about 20.9k of a 21k guarded cap (`scripts/eval/measure-tools-list.mjs`), bundle 3.6 MB, headless ProseMirror engine (no JSDOM). Load/save is byte-exact (verified on 25 real markdown files); each tool call is exactly one undo step. Resources and fail-closed elicitation for large bulk commits are in (see "Resources and elicitation"). Setext headings, one-step `history.revert` and cross-document revision snapshots are in. Benchmark with naive, cached-client and server arms: `bun scripts/eval/bench.ts` (the server wins on large docs and structural edits; a plain Edit is cheaper for one-line fixes in small files).
Known limits: `bulk` single-line only; loading into an existing doc can be undone to the previous content; named clipboard slots not built; `step.expect.text` is a whole-document check; resource subscriptions unavailable in fastmcp 3; cancelling a tool call while an elicitation prompt is open cannot be detected; a `bulk dryRun:false` step inside a sequence is sized against the pre-sequence document; Bun crashes on `vm` timeouts, run the server with node (the shipped bin does).
Decisions: structured output dropped (adds tokens); templates skipped (`section.duplicate` + `edit.bulk` cover it, no `tools/list` headroom); TipTap v3 / real markdown nodes dropped (line model keeps files byte-exact).
Real-client validation (headless Claude Code, haiku and sonnet, 10 scenarios): 18/18 runs succeeded and both models picked correct operations unaided. It found and fixed: section move/duplicate dropped the file's final newline; `load_from_file` needed an explicit `documentId` (now defaults to the file name); no way to list loadable files (`document.list_files`); directory and missing-file errors now list candidates. A plain Edit is cheaper for every one-line fix on a 143-line file, which matches the benchmark crossover (about 5k tokens).
Next, in order (see HANDOFF.md for the full checklist):

1. Re-run the 10 real-client scenarios on the current build and confirm the fixed failures are gone; add scenarios on a large (40k+ token) document, where the server should win.
2. Open description/operation ideas from the transcripts, only if `tools/list` headroom allows: `section.duplicate` `titleReplace` for child headings, `saveTo` for cross-document copies, `update_toc` links and level filter, a block insert that pads blank lines.
3. Named clipboard slots, multi-line `bulk` patterns, and loading into an existing document as one undoable step, if real use shows demand.

### Phase D - Data operations and surface

- [x] Tables and lists as data ops: `data` tool (`table_get`, `set_cell`, `add_row`, `delete_row`, `sort_by`, `list_add_item`, `list_toggle_task`, `list_sort`)
- [-] Templates and placeholder fill: skipped (`section.duplicate` + `edit.bulk` cover it; no `tools/list` headroom)
- [x] MCP resources (`tiptap://documents`, `tiptap://doc/{id}`, `/outline`, `/section/{path}`); no subscriptions (fastmcp 3 cannot advertise them)
- [x] Elicitation to confirm large `edit.bulk_commit` and `edit.bulk` `dryRun:false` calls (see "Resources and elicitation")
- [x] Bundle diet (13.1 -> 3.6 MB: minify + headless engine without jsdom) and Node 18/20/22 CI matrix

### Cut (no token win or out of scope)

Server-side sampling rewrites, multi-cursor (covered by mapped batches), raw mark toggles such as sub/superscript, syntax highlighting, collaboration/Yjs, custom extension loading, file watching beyond the hash check.

### Measuring token savings

Deterministic replay benchmark, no API cost: `bun scripts/eval/bench.ts [small|medium|large|xlarge]` (default: first three; `xlarge` is about 80k tokens; also run on the small fixture by `src/test/bench.test.ts`).

- 11 tasks on generated fixtures (about 2k, 10k, 40k, 80k tokens; token proxy = chars/4). Each task runs through the real tool handlers and the final document must equal a golden computed with plain string operations (the baseline arm is checked the same way).
- Three arms. **Naive baseline**: built-in Read/Edit/Write only, re-reads the whole file for every task (input = file size) and emits Edit calls (output = tool name + JSON arguments; old_string grows until unique). **Cached baseline**: the client already holds the file, so no per-task Read; it pays one full read per session plus its Edit output and results. **Server**: output = tool name + JSON arguments of every call, input = result text it must read; per session it also pays `tools/list` (about 4.2k tokens) and one `navigate.outline`. Input counts tool results only (not re-sent context).
- Results, 10k-token document (out / in tokens):

| task                       | naive out/in | cached out/in | server out/in | saved vs naive (total) | saved vs cached (total) | saved vs cached (out) | trips naive/server |
| -------------------------- | ------------ | ------------- | ------------- | ---------------------- | ----------------------- | --------------------- | ------------------ |
| fix a typo                 | 28 / 9553    | 28 / 10       | 22 / 17       | 100%                   | -3%                     | 21%                   | 2 / 1              |
| rename term in one section | 32 / 9553    | 32 / 10       | 45 / 103      | 98%                    | -252%                   | -41%                  | 2 / 2              |
| move a section             | 174 / 9562   | 174 / 19      | 19 / 23       | 100%                   | 78%                     | 89%                   | 3 / 1              |
| copy a section across docs | 76 / 9558    | 76 / 10       | 27 / 12       | 100%                   | 55%                     | 64%                   | 3 / 1              |
| rewrite one paragraph      | 70 / 9553    | 70 / 10       | 55 / 56       | 99%                    | -39%                    | 21%                   | 2 / 2              |
| reorder a list item        | 71 / 9562    | 71 / 19       | 63 / 56       | 99%                    | -32%                    | 11%                   | 3 / 3              |
| update a table cell        | 32 / 9553    | 32 / 10       | 27 / 18       | 100%                   | -7%                     | 16%                   | 2 / 1              |
| 5 scattered edits          | 107 / 9592   | 107 / 49      | 130 / 37      | 98%                    | -7%                     | -21%                  | 6 / 1              |
| rename heading + fix links | 56 / 9562    | 56 / 19       | 22 / 26       | 100%                   | 36%                     | 61%                   | 3 / 1              |
| apply a unified diff       | 60 / 9562    | 60 / 19       | 74 / 21       | 99%                    | -20%                    | -23%                  | 3 / 1              |
| revert an experiment       | 61 / 9562    | 61 / 19       | 62 / 82       | 99%                    | -80%                    | -2%                   | 3 / 3              |
| **total**                  | 767 / 105172 | 767 / 194     | 546 / 451     | 99%                    | -4%                     | 29%                   | 32 / 17            |
| **median**                 |              |               |               | 99%                    | -7%                     | 16%                   |                    |

Session view (the 11 tasks in sequence on the same doc, cumulative in+out tokens, 10k doc):

| arm                                                          | tokens | server saves |
| ------------------------------------------------------------ | ------ | ------------ |
| naive baseline (re-read each task)                           | 105939 | 95%          |
| cached baseline (one read)                                   | 10512  | 45%          |
| cached baseline, context evicted after 5 tasks (one re-read) | 20063  | 71%          |
| server (tools/list 4181 + one outline 614 + tasks)           | 5792   |              |

Session totals by doc size (naive / cached / cached+evicted / server): 2k 24814 / 3137 / 5313 / 5400; 10k 105939 / 10512 / 20063 / 5792; 40k 411554 / 38297 / 75631 / 7299; 80k 820141 / 75434 / 149913 / 9339.

- Honest caveats:
  - The old single headline (about 99% total) is the naive arm only; it is dominated by re-reading the file for every task. Against a client that already caches the file it is 45% fewer tokens at 10k, 81% at 40k, 88% at 80k.
  - Cached baseline wins on 8 of 11 tasks on total tokens at 10k (typo, bulk rename with dry run, paragraph rewrite, list reorder, table cell, 5 scattered edits, unified diff, revert): its Edit call is tiny and the server pays extra result text or longer arguments. Output-only the server also loses on bulk rename, 5 scattered edits, unified diff and ties on revert. Server wins on move a section (78%), copy across docs (55%) and rename heading + fix links (36%).
  - At 2k tokens the server does not pay off against a cached client: 5400 vs 3137 tokens over the 11 tasks, never breaks even, and only about ties when the cached client has to re-read once (5313). From about 10k tokens the fixed server cost (tools/list + outline, about 4.8k) is below the single full read, so it breaks even immediately; the crossover lies near 5k tokens (estimate from the fixed costs, not measured).
  - The server's win over a cached client comes from output tokens on moves, copies and rewrites of large sections, and from not re-reading after context loss (the evicted scenario). It stays flat as the document grows (about 5.8k to 9.3k), while the cached read grows linearly.
  - Fixed per-session cost: `tools/list` is about 4.2k tokens (`scripts/eval/measure-tools-list.mjs` measures the built server).
- Still open: the real-model arms (temperature 0, 5 runs per task, success = golden match, usage from the API), re-sent context cost per turn, and a server-with-new-features arm.

### Phase 0 - Housekeeping (done or in progress)

- [x] P0/P1 items above, 424 tests, about 93% line coverage, CI runs format, `tsc`, lint, tests
- [ ] Clear the 60 `no-explicit-any` lint warnings
- [ ] Decide on committing `bun.lock`

## License

MIT

## Contributing

Contributions welcome! This is an early-stage project exploring efficient text editing for AI assistants.

## Acknowledgments

- [TipTap](https://tiptap.dev/) - Headless editor framework
- [ProseMirror](https://prosemirror.net/) - Document editing foundation
- [Model Context Protocol](https://modelcontextprotocol.io/) - AI integration standard
