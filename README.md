# MCP TipTap Editor

A local [Model Context Protocol](https://modelcontextprotocol.io/) server (STDIO) for surgical editing of markdown and plain-text files. The model refers to text by line:column, quoted text or heading path, and the server does the editing: it moves, duplicates, renames and transforms content without the model retyping it. Documents are held in headless ProseMirror state, one paragraph per line; markdown stays plain text.

> **This server writes to your files.** A file you load with `load_from_file` is **auto-saved by default** after every successful edit. Set `TIPTAP_AUTOSAVE=off` to write only on an explicit `save_to_file`. See [Configuration](#configuration-and-limits) and [Security model](#security-model).

## When to use it, and when not

Use it next to your client's own file tools:

- structural edits: move, duplicate, rename or delete a section; tables, task lists, table of contents; bulk replace with a preview;
- large markdown or text files (roughly 5k tokens and up) that should not be read whole.

Do **not** use it for:

- a one-line fix in a small file: a built-in Edit tool takes fewer calls;
- source-code refactoring: it knows headings, lines and text, not languages;
- saving output tokens in general: in our [measurements](#measured-real-client-matrix-2026-12-23) it usually produced more, not fewer;
- rich-text or collaborative editing: there is no UI, and markdown is not parsed into rich nodes.

## Requirements

Node.js 22 or later.

## Install

`npx -y mcp-tiptap-editor` downloads and runs the latest published release.

### Claude Code

```bash
claude mcp add tiptap --scope user -- npx -y mcp-tiptap-editor
claude mcp list
```

To pass settings, add them after the name: `claude mcp add tiptap --scope user -e TIPTAP_AUTOSAVE=off -- npx -y mcp-tiptap-editor`.

### Claude Desktop

Add to `claude_desktop_config.json` (macOS `~/Library/Application Support/Claude/`, Windows `%APPDATA%\Claude\`, Linux `~/.config/Claude/`), then restart the app:

```json
{
  "mcpServers": {
    "tiptap": {
      "command": "npx",
      "args": ["-y", "mcp-tiptap-editor"],
      "env": { "TIPTAP_ALLOWED_ROOTS": "/absolute/path/to/your/notes" }
    }
  }
}
```

Set `TIPTAP_ALLOWED_ROOTS` here. The default is the server's working directory, which a desktop app may set to `/` or your home directory, and the server refuses both.

### Other MCP clients

Use the same JSON: command `npx`, args `["-y", "mcp-tiptap-editor"]`, and the `env` block as needed.

## Configuration and limits

All settings are environment variables. A `.env` file is not read.

| Variable | Default | Effect |
|---|---|---|
| `TIPTAP_AUTOSAVE` | **on** | `off`: nothing is written or reloaded except by `save_to_file` / `load_from_file` |
| `TIPTAP_ALLOWED_ROOTS` | working directory | directories where files may be read and written, separated like `PATH`; `/` and the home directory are refused |
| `TIPTAP_ALLOWED_EXTENSIONS` | none | writable extensions in addition to `.md .mdx .markdown .txt .html .htm .json` (comma or space separated) |
| `TIPTAP_MAX_DOCUMENTS` | 50 | open documents |
| `TIPTAP_MAX_DOCUMENT_BYTES` | 5 MiB | size of one document |
| `TIPTAP_MAX_CHECKPOINT_BYTES` | 100 MiB | memory for checkpoints |
| `TIPTAP_ELICIT_TIMEOUT_MS` | 45000 | wait for a confirmation answer |
| `MCP_LOG_LEVEL` | `info` | `error`, `warn`, `info` or `debug` |
| `MCP_LOG_PATH` | unset | log to files in `<path>/logs/` instead of stderr |
| `MCP_LOG_CONSOLE` | unset | `true`: with `MCP_LOG_PATH`, also log to stderr |

Fixed limits: a file over 10 MiB is never read; files must be valid UTF-8; 100 undo steps; 20 checkpoints per document. Documents live in memory and are gone when the server stops, unless saved.

### Auto-save

A document is bound to a file when it is loaded with `load_from_file`, or first saved with `save_to_file` in text format. After that:

- each successful mutating call (also undo, redo and revert) ends with one atomic write; `execute_sequence` writes once, at the end;
- failed calls, rolled-back sequences and dry runs write nothing; in a bound document a failed sequence is rolled back even if not atomic;
- if the file changed on disk, the next call reloads it, says so and restarts undo history. Check line numbers again, or pass `expect: {rev}` so that a stale call fails;
- `save_to_file` onto the bound file refuses after an outside change unless `force: true`; saving to another path makes a copy and keeps the binding.

Documents made with `create` stay in memory until saved. A file that cannot be written (for example a disallowed extension) is loaded without auto-save, and the result says so.

Text round-trips keep indentation, tabs, trailing spaces and the final newline. A UTF-8 BOM and uniform CRLF line endings are restored on save; mixed line endings are left as they are.

## Security model

The server runs locally with your user's permissions and has no authentication; the MCP client decides which calls run.

- **Roots:** file paths are resolved, following symlinks, and must lie inside `TIPTAP_ALLOWED_ROOTS`.
- **Writes:** only the allowed extensions, through a temporary file and rename. An existing file is replaced by `save_to_file` only with `overwrite: true`; auto-save writes back to the bound file.
- **`.git/`:** never read or written.
- **Reads are not limited by extension.** `load_from_file` can read any UTF-8 file inside the roots, including `.env` files, and its content can reach the model. Choose the roots accordingly.
- `find_text` regex searches have a length limit and a time limit.

## How to work

- **Address** with 1-indexed `{line, column}` (columns are UTF-16 units), with literal text (`replace_unique`, `insert_before`, `insert_after`) or with heading paths such as `Parent > Child` (`section`, `within`). ATX and setext headings are recognised outside code fences, comments and front matter.
- **Look before reading:** `navigate` `outline`, then `document` `read` with `heading`, or `search` `find_text`.
- **Guard:** edits end with `[rev N | lines a-b | Δlines d | hash …]`. Pass `expect: {rev: N}` (and/or `expect: {text}`) on the next call to refuse it if the document has moved on.
- **Recover:** `history` `undo`, or `checkpoint` and `revert`.

Each example is a tool name followed by its arguments. `load_from_file` without a `documentId` names the document after the file (`guide.md` becomes `guide`).

```jsonc
// document
{ "operation": "load_from_file", "filePath": "guide.md" }
// navigate
{ "documentId": "guide", "operation": "outline" }
// edit: fails with candidates if the text is missing or ambiguous
{ "documentId": "guide", "operation": "replace_unique", "find": "teh cat", "with": "the cat", "within": "Intro" }
// section: move a section without sending its text
{ "documentId": "guide", "operation": "move", "path": "Appendix", "before": "Usage" }
// edit: preview, then apply with the returned token
{ "documentId": "guide", "operation": "bulk", "pattern": "colour", "replacement": "color" }
{ "documentId": "guide", "operation": "bulk_commit", "token": "<token from the preview>" }
```

`execute_sequence` runs several operations in one call. With `"mode": "mapped"` it is atomic and every line and column refers to the document as it was before the call:

```json
{
  "documentId": "guide",
  "mode": "mapped",
  "operations": [
    { "tool": "edit", "operation": "delete_lines", "params": { "startLine": 3, "endLine": 4 } },
    { "tool": "edit", "operation": "insert_lines", "params": { "line": 10, "lines": ["New line"] } }
  ]
}
```

## Tools

Eleven tools; all but `execute_sequence` take an `operation`. Parameters are described in the schemas your client receives (`tools/list`).

| Tool | Operations |
|---|---|
| `document` | `create`, `set_content`, `load_from_file`, `list_files`, `save_to_file`, `get_content`, `get_info`, `read`, `list`, `delete`, `changes`, `compute_diff`, `apply_patch` |
| `edit` | `insert_text`, `delete_range`, `replace_range`, `replace_all`, `get_text_range`, `get_lines`, `insert_lines`, `delete_lines`, `move_lines`, `replace_unique`, `insert_before`, `insert_after`, `bulk`, `bulk_commit` |
| `clipboard` | `cut_text`, `copy_text`, `paste_text`, `cut_block`, `copy_block`, `paste_block` |
| `search` | `find_text`, `find_heading`, `format_matches`, `delete_matches`, `get_changes` |
| `navigate` | `get_next`, `get_previous`, `get_parent`, `get_siblings`, `get_boundaries`, `get_block`, `move_block`, `select_paragraph`, `select_word`, `expand_selection`, `outline`, `select` |
| `structure` | `get_toc`, `get_hierarchy`, `extract_code`, `extract_links`, `extract_images`, `validate`, `auto_format_code`, `update_toc`, `get_statistics` |
| `format` | `apply_style`, `apply_heading`, `convert_levels`, `indent`, `dedent`, `to_list`, `toggle_list_type`, `wrap_quote`, `extract_quote`, `uppercase`, `lowercase`, `titlecase`, `camelcase`, `snakecase`, `kebabcase`, `slugify`, `reverse`, `sort_lines`, `deduplicate_lines`, `normalize_whitespace`, `trim_trailing`, `ensure_newline`, `toggle_comment` |
| `section` | `get`, `replace_body`, `delete`, `move`, `duplicate`, `swap`, `rename`, `concat`, `split_by_heading` |
| `data` | `table_get`, `set_cell`, `add_row`, `delete_row`, `sort_by`, `list_add_item`, `list_toggle_task`, `list_sort` |
| `history` | `undo`, `redo`, `get_history`, `checkpoint`, `revert`, `list_checkpoints`, `diff` |
| `execute_sequence` | `operations: [{tool, operation, params}]`, `mode`, `atomic` |

## Resources, prompts and confirmation

**Resources** (read-only; URL-encode ids and paths, a literal `%` as `%25`):

- `tiptap://documents`: open documents with line counts
- `tiptap://doc/{documentId}`: full text
- `tiptap://doc/{documentId}/outline`: heading outline
- `tiptap://doc/{documentId}/section/{path}`: one section's body

Text and section resources are cut at 20,000 characters. Subscriptions are not offered.

**Prompts:** `edit-surgically`, `restructure-document`, `bulk-rename`.

**Elicitation:** `edit` `bulk_commit`, and `bulk` with `dryRun: false`, ask you to confirm when 50 or more matches would change, or 10 or more that amount to at least 25% of the line count. If the client declares elicitation support, anything but an explicit yes changes nothing. **A client without it gets no prompt** and the edit proceeds. Cancelling the tool call while the prompt is open is not detected; the edit still needs a yes.

## Measured: real-client matrix (2026-12-23)

Headless Claude Code, 13 tasks, 3 runs per cell, 468 runs, all graded correct. `base` is Read/Edit/Write/Grep/Bash, `server` is this server only, `mixed` offers both with a neutral prompt. Large file is about 40k tokens.

| large file | total $ (39 runs) | median $ per run | tasks cheaper than base | mean output tokens |
|---|---|---|---|---|
| sonnet base | 2.33 | 0.024 | - | 807 |
| sonnet server | 1.42 | 0.030 | 3 of 13 | 1131 |
| sonnet mixed | 1.53 | 0.031 | 3 of 13 | 1091 |
| haiku base | 0.40 | 0.011 | - | 1304 |
| haiku server | 0.13 | 0.003 | 12 of 13 | 2000 |
| haiku mixed | 0.22 | 0.003 | 9 of 13 | 1496 |

- Sonnet's lower total comes from three tasks where the base arm read the whole file (table, TOC, five-edit session). On the other ten it was cheaper with built-in tools.
- The server arm produced more output tokens than base for both models, and more on small files too.
- A rule set before the run: in the mixed arm sonnet used the server in 24 of 27 large-file structural runs (89%, threshold 60%), so the server is positioned as a complement to Edit in Claude Code and similar clients. Haiku used it in 10 of 27.
- The only claim this supports: cheaper for structural work that would otherwise need the whole file read; no general output-token or cost saving.

These are results of one harness, one set of tasks and two models, with three runs per cell; your files and client may behave differently.

## Development

```bash
git clone https://github.com/dseeker/mcp-tiptap-editor.git
cd mcp-tiptap-editor
bun install
bun run build   # dist/index.js
bun test
bun run lint && npx tsc --noEmit && bun run format:check
```

Run a local build with `node /absolute/path/to/dist/index.js` as the client's command. Contributor notes are in `CLAUDE.md` and `HANDOFF.md` in the repository. Releases are made by semantic-release from `main`, which also writes `CHANGELOG.md`. Issues and contributions: [GitHub](https://github.com/dseeker/mcp-tiptap-editor/issues).

## Roadmap

Details and acceptance criteria are in [HANDOFF.md](https://github.com/dseeker/mcp-tiptap-editor/blob/main/HANDOFF.md). Planned, not yet done:

- one tool registry, accurate annotations and server instructions;
- load a document by path on first use;
- results that show the changed text, and bounded listings;
- lists, tables and table of contents in one call;
- property tests, a round-trip corpus and tests of the packed release.

## License

MIT, see [LICENSE](https://github.com/dseeker/mcp-tiptap-editor/blob/main/LICENSE). Built on [ProseMirror](https://prosemirror.net/) (via [TipTap](https://tiptap.dev/)) and [fastmcp](https://github.com/punkpeye/fastmcp).
