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
- **Format Preservation**: Apply bold to a phrase while preserving all other existing formatting.

## MCP Tools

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
| **sequence**  | 1                | Batch operations in one call; all-or-nothing with `mode: "mapped"`                                                                                                                                                                                                                                                                             |

### Usage Pattern

All grouped tools follow this pattern. The tool name is the MCP tool you call; the arguments carry `operation` and its parameters:

```typescript
// Tool "document": get document content
{
  "documentId": "my-doc",
  "operation": "get_content",
  "format": "text"  // operation-specific parameters
}

// Tool "edit": replace all occurrences
{
  "documentId": "my-doc",
  "operation": "replace_all",
  "searchText": "foo",
  "replaceText": "bar",
  "caseSensitive": false
}

// Tool "edit": move lines
{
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
- **list_files**: List loadable `.md`/`.mdx`/`.markdown`/`.txt`/`.html`/`.htm`/`.json` files under the allowed roots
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

Execute multiple operations in order (tool `execute_sequence`). Aborts on the first error. By default, steps that already ran stay applied. With `mode: "mapped"` the sequence is atomic and every line/column refers to the document as of the call; `atomic: true` also turns on rollback.

```typescript
{
  "documentId": "my-doc",
  "operations": [
    { "tool": "clipboard", "operation": "cut_text", "params": { "range": {...} } },
    { "tool": "clipboard", "operation": "paste_text", "params": { "position": {...} } }
  ]
}
```

**Token Efficiency**: 3-5 operations in one call saves ~50-100 tokens vs individual calls.
</details>

## Architecture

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
git clone https://github.com/dseeker/mcp-tiptap-editor.git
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

> **Note:** `npx -y mcp-tiptap-editor` installs the published 2.0.0, which still runs the old engine. This README describes the source tree; build from source (below) to get it.

### Claude Desktop

Claude Desktop uses a `claude_desktop_config.json` file, typically located in your user configuration directory. Add the `mcpServers` block to this file.

**Recommended (run from NPM):**
This configuration uses `npx` to download and run the latest published version from the NPM registry (currently 2.0.0, old engine).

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
      "command": "node",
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

### Auto-save and environment variables

A document becomes file-bound when it is loaded with `load_from_file`, or first saved with `save_to_file` in text format. From then on each successful mutating call (including undo, redo and revert) ends with one atomic write to that file; `execute_sequence` writes once, at the end. Failed calls, rolled-back sequences and dry runs write nothing; in a file-bound document a failed non-atomic sequence is rolled back too. Documents made with `document.create` stay in memory until saved. Saving a bound document to another path makes a copy and keeps the binding.

Before each call the bound file is checked by modification time and size. If it changed, the document is reloaded, the result says so and undo history restarts; check line numbers, or pass `expect.rev` to have a stale call fail. `save_to_file` onto the bound file does not reload: it refuses, unless `force:true`. MCP resources show the last state a tool call saw.

| Variable | Default | Effect |
|---|---|---|
| `TIPTAP_AUTOSAVE` | on | `off`: nothing is written or reloaded except by `save_to_file` / `load_from_file` |
| `TIPTAP_ALLOWED_ROOTS` | working directory | directories files may be read and written in (path-list separator) |
| `TIPTAP_ALLOWED_EXTENSIONS` | none | writable extensions beyond `.md .mdx .markdown .txt .html .htm .json` |
| `TIPTAP_MAX_DOCUMENTS` | 50 | open documents |
| `TIPTAP_MAX_DOCUMENT_BYTES` | 5 MiB | size of one document |
| `TIPTAP_MAX_CHECKPOINT_BYTES` | 100 MiB | checkpoint memory |
| `TIPTAP_ELICIT_TIMEOUT_MS` | 45000 | confirmation prompt timeout |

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
navigate.select_word({ documentId: "article", operation: "select_word", position: { line: 12, column: 15 } }) // → returns range

// 4. Replace with new text
edit.replace_range({ documentId: "article", operation: "replace_range", range: {...}, text: "method" })
```

**Batch formatting cleanup:**

```typescript
// Run several operations in one call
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
- CI (`.github/workflows/ci.yml`) smoke-tests the built bundle with `scripts/eval/smoke.mjs` on Node 22 and 24. Node 22 or later is required.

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

Baseline: `c9d5545` on `main-mbi260` (two audit-fix rounds and fuzzing merged; 1051 tests pass; CI green on Node 22, red on Node 18 and 20). `origin/main` and npm `latest` are still 2.0.0. The plan was written before the second fix round; some Phase 0 items may already be partly done. Decisions marked for the owner are not yet confirmed.

Effort: S = up to half a day, M = 1-2 days, L = 3-5 days. Tasks in different lanes of the same phase touch different files and can run in parallel; tasks in the same lane run in order.

### Positioning

**A structural and large-file editor for markdown and plain text, used alongside a client's own file tools, not instead of them.**

- **Use it for:** files above roughly 5k tokens, and structural edits at any size (move, duplicate, rename or delete a section, tables, task lists, TOC, bulk replace).
- **Do not use it for:** a one-line fix in a small file. Built-in Edit takes fewer calls there.
- **What we claim:** lower cost on large files because the file is never read whole, and large output savings on move and duplicate. We do not claim general output-token savings: on large files the server produced more output tokens than Read/Edit on 8 of 11 haiku tasks and 7 of 11 sonnet tasks.
- **Open question, settled in Phase 1:** whether a model picks this server unprompted when Edit is also available. The result changes only the README wording and the audience, not the engineering plan (rule in task 1.3).

### Decisions

**Taken**

| Decision | Reason |
|---|---|
| Next release is 3.0.0, breaking, shipped first as an rc on the `next` dist-tag | The surface cut and write-through both break 2.x callers |
| Cut the surface first, then test, then refactor | Deleting is the cheapest fix; the 102 bugs came from 106 operations sharing duplicated recognisers and whole-document rebuilds |
| Cut by rule, not by usage count: an operation stays only if its call is shorter than the text the model would otherwise emit, or it avoids a whole-file read | "80 of 106 never called" comes from 11 tasks we wrote ourselves |
| Target 6-7 tools, 45 operations or fewer, `tools/list` 12,000 chars or less | The tool definitions are about half of the per-turn prefix and are re-read every turn |
| File-bound documents are written through: one atomic save after each successful mutating call, reload when the file changed on disk | Removes the load/save tax (88 of about 290 calls), crash data loss, and the stale-copy clobber the skeptic reproduced |
| Documents are addressed by path; first reference loads | Removes the remaining explicit load call |
| Load and save only `md`, `markdown`, `mdx`, `txt` (env override), and never under `.git/` | Blocks `.env`, `.git/config` and scripts with less code than a dot-segment rule, and keeps `.github/*.md` editable |
| Node 22 or later; CI on 22 and 24; bun is for development only | Node 20 is past end of life; the server crashes on bun's `vm` timeouts |
| Keep the line model, ProseMirror and fastmcp for 3.0 | None is a measured problem for users; ProseMirror is 2% of the bundle |
| Guarantee wording ("byte-exact", "one undo step", "atomic") appears in docs only next to the test that proves it | 62 confirmed data-damage bugs sat behind those words |
| Three docs only: README, CLAUDE.md, CHANGELOG. HANDOFF.md is deleted | Every hand-kept number and list has drifted |
| Keep the package name; fix the description and keywords | A rename costs more than it returns |

**Not doing**

| Not doing | Reason |
|---|---|
| Recovery dump, dirty flag, signal handlers, global memory budget variable | Write-through makes every file-bound document clean and reloadable |
| Mutation testing, stateful session fuzzing, nightly random seeds | Add only when the property suite stops finding bugs |
| Differential test against a CommonMark parser | The line classifier is deliberately not conformant; permanent noise |
| Docs-drift test and hand-kept operation tables in the README | The README points to `tools/list` instead |
| `docs/` folder, ARCHITECTURE.md, CONTRIBUTING.md, SECURITY.md | A short README section covers each |
| Directory fsync, exec-bit rule, dev/ino swap checks, FIFO handling, file locking | Temp file plus rename and a regular-file check are enough for a local single-user tool |
| Per-call latency tuning, compile cache, worker threads, streaming | Calls take under 70 ms at 40k tokens; compile cache measured no gain |
| `DocSession` consolidation, per-operation discriminated-union schemas, lint rules for file size and import boundaries | Re-evaluate after the cut; most per-document state goes away |
| Structured output, named clipboard slots, block anchors, new format operations, Docker image, compiled binary, second transport | No evidence a model or user needs them |
| Windows and macOS CI, SHA-pinned actions, Dependabot, MCP registry listing, MCP roots, replacing fastmcp | After 3.0.0 is on `latest` (Phase 5) |

---

### Phase 0: stop data loss on HEAD

All S unless marked. Lanes A-F run in parallel.

- [ ] **0.1 (lane A) Single-step `replaceLines`; batch path in mapped sequences.** M
  - Files: `src/tiptap/client.ts`.
  - Accept: `format.indent` and `format.to_list` over all lines of a 41k-line, 1.3 MB document finish under 2 s with a 512 MB heap (today: 8.3 GB then SIGABRT; 12.5 s and 5.9 GB). A mapped `execute_sequence` with one `bulk` step of 7,500 matches finishes under 2 s and under 512 MB (today 6.2 s, 2.6 GB). If the multi-range step map is not done in one day, refuse more than 500 edits in one mapped step with a clear error.
- [ ] **0.2 (lane A, after 0.1) `deduplicate_lines` then undo restores the text when the document has a lone `\r`.**
  - Files: `src/tiptap/client.ts`, `src/tiptap/text-transforms.ts`, one regression test.
  - Accept: `scripts/eval/results/plan/fuzz.ts`, seeds 1-3, 3,000 iterations, reports nothing after its model is updated to accept mid-surrogate rejection.
- [ ] **0.3 (lane B) `nextNonBlank` without the per-line slice.**
  - Files: `src/tools/structure.ts`.
  - Accept: `structure.validate {autofix:true}` at 41k lines under 300 ms (today 1.6-2.8 s).
- [ ] **0.4 (lane C) Remove `dotenv`, `winston`, `effect`, `arktype`, `valibot`, `@valibot/to-json-schema`, `ts-node`; stderr-only logger.**
  - Files: `src/index.ts`, `src/utils/logger.ts`, `package.json`, `bun.lock`.
  - Accept: a `.env` in the cwd that sets `TIPTAP_ALLOWED_ROOTS` has no effect (e2e test). No file or directory is created in the cwd. The logger is under 40 lines and gated by `MCP_LOG_LEVEL`. Bundle is 2.7 MB or less with identical `tools/list` output.
- [ ] **0.5 (lane C, after 0.4) Disarm publishing; pin the toolchain.**
  - Files: `.github/workflows/release.yml`, `.github/workflows/ci.yml`, `package.json`.
  - Accept: `release.yml` runs only on `workflow_dispatch`. Bun is pinned to an exact version in both workflows and in `packageManager`; `bun` is removed from devDependencies. `engines.node` is `>=22`; CI runs on 22 and 24 with `--frozen-lockfile`.
- [ ] **0.6 (lane D) Extension allowlist, `.git/` refusal, atomic save.** M
  - Files: `src/utils/safe-path.ts`, `src/tools/document.ts`, one test file.
  - Accept: `save_to_file` to `.git/config`, `.env` and `x.sh` is refused; `.github/a.md` works; `TIPTAP_ALLOWED_EXTENSIONS` extends the list; `list_files` uses the same list. Save writes a temp file in the same directory, then renames, keeps the file mode, and leaves no temp file on failure. Non-regular files are refused. `readFileCapped` allocates by file size, not 10 MiB. The `document` description states the real 5 MiB cap.
- [ ] **0.7 (lane E) Fix the seven README defects that break users.**
  - Files: `README.md`.
  - Accept: the three glued headings render; the developer config uses `node dist/index.js`; the clone URL is `dseeker/mcp-tiptap-editor`; the `select_word` example uses `position`; no `"tool":` inside arguments; sequences are called atomic only for `mode:"mapped"`; the `npx` line says it installs 2.0.0 with the old engine.
- [ ] **0.8 (lane F) Scale gate.**
  - Files: new `src/test/scale.test.ts`, `.github/workflows/ci.yml` (after 0.5).
  - Accept: a child process started with `--max-old-space-size=512` runs every mutating operation over the whole range of a 40k-line fixture; the test fails if the process dies or a call exceeds 2 s. A 4k-line document keeps every operation under 250 ms. Thresholds have 3x headroom over local measurements so the test does not flake. The wall-clock assertion in the existing 10k-match perf test is replaced by this gate.

**Exit gate:** `bun test`, `tsc --noEmit` and `eslint` pass; the scale gate passes on CI; `release.yml` cannot publish on push; the skeptic's `.git/config` reproduction (`scripts/eval/results/plan/skeptic/mix.mjs`) is refused.

---

### Phase 1: decide the audience with evidence

Harness work (1.1, 1.2) runs in parallel with Phase 0. The run (1.3) needs the Phase 0 build.

- [ ] **1.1 Commit the real-client harness.** S
  - Files: new `scripts/eval/rc/{run,grade,tasks,sum}.mjs` moved from the gitignored `scripts/eval/results/rc/`, with the recipe as a header comment.
  - Accept: one command runs one cell from a clean checkout.
- [ ] **1.2 Fix the grader and the arms.** M
  - Files: `scripts/eval/rc/*`.
  - Accept: the bulk golden accepts grammatical variants ("an approach"), and the 6 `blank-lines` grades are explained or fixed. Arms: base with Read, Edit, Write, Grep and Bash; server only; mixed (both toolsets, neutral prompt that names neither). A small-file base arm exists. One multi-edit session task (5 edits in one session) and one rename task with real `#anchor` links are added. The prompt that mentions "revision precondition" is made neutral. Output per cell: correctness, dollars, output tokens, calls, fixed prefix tokens times turns, and in the mixed arm which toolset was chosen.
- [ ] **1.3 Run three runs per cell and record the decision.** S, plus model spend (my estimate: under $50)
  - Files: `scripts/eval/results/` (gitignored), a summary table in `README.md` at Phase 4.
  - Accept and decision rule: if sonnet in the mixed arm uses the server on at least 60% of large-file structural runs, the README targets Claude Code and similar clients as a complement to Edit. If not, the README targets clients without file tools and gives one line to add to a project's instructions to route large-file edits here. The "3x cheaper" figure is published only as measured here, with the multi-edit session result beside it.

**Exit gate:** summary table with three runs per cell committed to the results directory; the positioning sentence chosen by the rule above.

---

### Phase 2: cut and reshape the surface (3.0)

2.1 and 2.2 run first, in order. Then lanes G-K run in parallel.

- [ ] **2.1 Freeze the kept list.** S
  - Files: `CHANGELOG.md` (3.0 migration table: removed or renamed operation, replacement).
  - Accept: every current operation is marked keep, merge or remove by the rule in Decisions. Starting point: remove the `clipboard` tool, case conversions, `apply_style`/`apply_heading`/quote and comment toggles, `navigate.get_block`/`move_block` and the `select_*` family, `document.compute_diff`, `search.get_changes`, the `{operations}` form of `apply_patch`, and the `html`/`json` formats. Keep indent/dedent by range, sort, dedupe, undo/redo and checkpoints.
- [ ] **2.2 Delete removed operations, their tests and the html/json converters.** L
  - Files: `src/tools/*.ts`, `src/tiptap/client.ts`, `src/tiptap/headless.ts`, `src/test/*`.
  - Accept: the schema is doc > paragraph > text; no handler, client method or test remains for a removed operation; all remaining tests pass.
- [ ] **2.3 (lane G) One registry, correct annotations, server instructions.** M
  - Files: `src/tools/index.ts`, `src/tools/tiptap-grouped.ts`, `src/tools/sequence.ts`, `src/index.ts`, `src/prompts.ts`.
  - Accept: `execute_sequence` builds its tool map from the registry and declares `tool` as an enum. Unknown keys and misplaced `expect` are errors. Read-only operations live in a tool with `readOnlyHint:true`; in-memory edit tools are not marked destructive. `instructions` (700 chars or less) teach: address by path, outline then scoped read, quoted anchors and heading paths before columns. At most one prompt remains. "Trust the footer" wording is tied to the Phase 3 invariant or removed.
- [ ] **2.4 (lane H) Path addressing and write-through.** L
  - Files: `src/tools/document.ts`, `src/utils/safe-path.ts`, the document store in `src/tiptap/client.ts`, `src/tools/history.ts`.
  - Accept: any `documentId` that is a path loads on first use. Each successful mutating call on a file-bound document, including undo, redo and revert, ends with one atomic save; a sequence saves once at the end; a failed call writes nothing. Before each call the file is checked by mtime and size; if it changed, the document is reloaded and the result says so. `force` is gone. Documents made with `document.create` stay in memory until saved to a path. The skeptic's stale-read and clobber reproduction now returns the external content. Killing the process with SIGKILL after any call loses nothing.
- [ ] **2.5 (lane I) One `edit.replace`; self-verifying results; budgets on every listing.** L
  - Files: `src/tools/edit.ts`, `src/tools/bulk-edit.ts`, `src/tools/search.ts`, `src/tools/navigate.ts`, result footer code.
  - Accept: one replace operation `{find, with, all?, regex?, wholeWord?, within?, occurrence?}` errors with candidates when ambiguous, and previews only on request or above the elicitation threshold. Every mutation returns the changed text (3 lines or 200 chars at most) and a footer `[rev N | L a-b | +d]` with no hash. Outline lines read `L9 ## Chapter 1 (483w)`. `outline`, `get_toc`, `get_lines`, `read`, `find`, `extract_*` and `select` stay within about 2,000 tokens by default, say `[truncated; ...]` with how to narrow, and window over-long lines by column. A 5,000-heading document and a 2 MB single line both return under 10k chars.
- [ ] **2.6 (lane J) Lists, tables and TOC in one call.** M
  - Files: `src/tools/data.ts`, `src/tools/structure.ts`.
  - Accept: `list_toggle_task` and `list_add_item` given only text search the whole document and fail only on zero or several matches, listing candidates with line and heading path. `update_toc {levels, after, title}` writes links, replaces an existing TOC in place, is idempotent, and returns only the range and entry count.
- [ ] **2.7 (lane K) Section operations as line splices; bounded undo memory.** M
  - Files: `src/tools/section.ts`, `src/tiptap/headless.ts`.
  - Accept: no whole-document rebuild remains in `section.ts`. After 100 `section.move` calls on a 1.3 MB document, retained heap after GC is 50 MB or less (today about 840 MB). `document.changes` above 1 MiB either works or states the limit in its error and description.
- [ ] **2.8 (after G-K) Lower the budget and count tokens.** S
  - Files: `src/test/e2e-stdio.test.ts`, `scripts/measure-tools-list.mjs`.
  - Accept: the e2e cap is 12,000 chars; the script reports tokens; every kept operation has one line naming its required parameters.

**Exit gate:** 45 operations or fewer; `tools/list` 12,000 chars or less; all tests and the scale gate pass; a one-run-per-cell smoke of the Phase 1 matrix is all correct and uses fewer calls per task than Phase 1.

---

### Phase 3: prove it on the survivors

Lanes L-O run in parallel; 3.5 follows them.

- [ ] **3.1 (lane L) Property suite.** L
  - Files: new `src/test/properties/*`, `package.json` (fast-check as a dev dependency).
  - Accept: one generator of adversarial documents (LF, CRLF, lone `\r`, BOM, no final newline, front matter, nested lists, tilde and long fences, setext, tables, unicode). For every kept mutating operation, with a fixed seed: bytes outside the reported range are identical; undo restores the exact bytes; the footer range matches the actual change; line, range and section operations equal a plain-string model of 150 lines or less. Runs under 60 s in CI. Every failure it finds is fixed, with a regression test, before the gate.
- [ ] **3.2 (lane M) Test the artifact that ships.** M
  - Files: `src/test/e2e-stdio.test.ts`, new node-run suite, `.github/workflows/ci.yml`.
  - Accept: CI builds, then drives `node dist/index.js` over STDIO through a golden session of about 30 calls (each tool, error paths, write-through bytes on disk, path refusals, a catastrophic regex returning "timed out" under 1 s with the server still answering). The packed tarball starts in a directory with no `node_modules`.
- [ ] **3.3 (lane N) Round-trip corpus.** S
  - Files: new `src/test/corpus/` (10-15 permissively licensed files, about 300 KB).
  - Accept: open then save is byte-identical for every file; every read-only operation leaves the bytes unchanged.
- [ ] **3.4 (lane O) One line classifier and one coordinate validator.** M
  - Files: `src/tiptap/literal.ts`, `src/tiptap/lists.ts`, `src/tiptap/client.ts`, `src/tools/data.ts`, `src/tools/navigate.ts`, `src/tools/structure.ts`.
  - Accept: the list-item pattern is defined once (today five times); every line or range entry point goes through one validator; a hand-written table of about 100 line-context cases passes. Derived text and headings are cached per immutable document only if this work already touches that code.
- [ ] **3.5 Re-run the full matrix against the packed tarball.** S, plus model spend
  - Accept: three runs per cell, all graded correct or explained; cost and calls are no worse than Phase 1 on every large-file task.

**Exit gate:** property suite, node suite, corpus and scale gate are required CI checks and pass; no known data-damage bug is open; the matrix result is recorded.

---

### Phase 4: document once and release

4.1-4.3 run in parallel; 4.4 and 4.5 follow.

- [ ] **4.1 Rewrite `README.md`** to about 250 lines. M
  - Accept: sections are what it is and when not to use it, install and client config on node, configuration and limits table, security model (10-15 lines), how to work, pointer to `tools/list`, measured results with caveats, roadmap of 25 lines or less, licence. No test counts, char counts or operation tables. Each guarantee names its test.
- [ ] **4.2 Rewrite `CLAUDE.md`** to about 80 lines and **delete `HANDOFF.md`.** S
  - Accept: architecture map, invariants (stdout, line model, one undo per call, write-through, description budget), verify commands and working rules; no dead paths and no tool list.
- [ ] **4.3 `CHANGELOG.md` 3.0.0 entry and package metadata.** S
  - Files: `CHANGELOG.md`, `package.json`, `src/utils/logger.ts`, header comments in `src/tools/*.ts`.
  - Accept: breaking changes, the migration table from 2.1, engine change, Node floor, fixed data-damage classes. Description and keywords say markdown and plain-text editing (no `wysiwyg`); the `module` field is removed; runtime dependencies are zero because the bundle is self-contained; `--version` and `--help` work.
- [ ] **4.4 Gated release workflow.** M
  - Files: `.github/workflows/release.yml`, `package.json` (semantic-release removed).
  - Accept: `workflow_dispatch` with version and dist-tag inputs runs frozen install, all checks, build, node suite, `npm pack`, a smoke test of the tarball in a clean directory, then `npm publish --provenance --tag <input>` and a GitHub release from the changelog section.
- [ ] **4.5 Publish `3.0.0-rc.1` on `next`, then promote.** S
  - Accept: `npx -y mcp-tiptap-editor@next` passes the node golden session; after one week or three real sessions without a data-damage report, publish 3.0.0 on `latest`, update the README install line, and deprecate 2.0.0.

**Exit gate:** the production-ready definition below.

---

### Phase 5: after 3.0.0 (not gating)

MCP roots for confinement; MCP registry listing; Windows and macOS CI; trusted publishing and pinned actions; replacing fastmcp with the bare SDK (measured floor: 65-90 ms startup and 58 MB against 300-420 ms and 135 MB) if registration is rewritten again; a further cut of `section.concat`, `split_by_heading` and `swap` if the next matrix still shows no use.

---

### Production-ready means

1. **No data loss:** the property suite (outside-range bytes, undo identity, footer agreement, string-model equality) and the round-trip corpus pass in CI with no open data-damage bug.
2. **No crash:** every mutating operation on a 40k-line document finishes under 2 s in a 512 MB heap, and SIGKILL after any call loses no file-bound edit.
3. **Confined:** writes go only to allowed text extensions inside the allowed roots, never under `.git/`, by atomic rename; nothing in the cwd configures the server; nothing is written that the user did not ask for.
4. **What ships is what was tested:** CI drives the built bundle on Node 22 and 24, and the published tarball is the one that passed.
5. **Small prefix:** `tools/list` is 12,000 chars or less, and every listing result is bounded.
6. **Measured claim:** the README states only what the three-run matrix shows, including where built-in Edit is the better choice.
7. **Docs match the code:** README, CLAUDE.md and CHANGELOG describe 3.0, with no guarantee that lacks a named test.

### Only the owner can do

- **Merge and push:** `main-mbi260` to `main` (after task 0.5, so nothing publishes), and branch protection with the required checks.
- **npm:** the publish token or trusted-publisher setup, running the release workflow, promoting `next` to `latest`, and deprecating 2.0.0.
- **Spend:** approve the model cost of the Phase 1 and Phase 3 matrix runs.
- **Licence:** confirm MIT and the copyright holder in `LICENSE`, and that the vendored corpus files are acceptable.
- **Accounts later:** MCP registry listing (Phase 5).
- **One veto worth using early:** write-through changes when the server touches your files (after every edit, not on an explicit save). If you want explicit save kept, say so before task 2.4; the dirty-flag and recovery work then comes back into the plan.

## License

MIT

## Contributing

Contributions welcome! This is an early-stage project exploring efficient text editing for AI assistants.

## Acknowledgments

- [TipTap](https://tiptap.dev/) - Headless editor framework
- [ProseMirror](https://prosemirror.net/) - Document editing foundation
- [Model Context Protocol](https://modelcontextprotocol.io/) - AI integration standard
