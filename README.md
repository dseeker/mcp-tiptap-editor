# mcp-tiptap-editor

[![npm version](https://img.shields.io/npm/v/mcp-tiptap-editor)](https://www.npmjs.com/package/mcp-tiptap-editor)
[![CI](https://img.shields.io/github/actions/workflow/status/dseeker/mcp-tiptap-editor/release.yml?branch=main&label=CI)](https://github.com/dseeker/mcp-tiptap-editor/actions/workflows/release.yml)
[![Node.js 22+](https://img.shields.io/badge/node-%3E%3D22-339933)](https://nodejs.org/)
[![License: MIT](https://img.shields.io/badge/license-MIT-blue)](https://github.com/dseeker/mcp-tiptap-editor/blob/main/LICENSE)

**Edit existing text by reference. Your agent moves, copies and transforms parts of a file without writing them out again.**

This is not a writing tool. An LLM that moves a section with a normal edit tool has to output that section again, token by token. Here it sends only a pointer (a heading, a quoted phrase or a line range) and the server moves the text.

`section {"operation":"move","documentId":"guide.md","path":"Appendix","before":"Usage"}` is the whole edit, whether Appendix has 5 lines or 500.

Measured with the 2.3.0 server on a large file, using this server only, against built-in file tools: moving or duplicating a section took 67-91% fewer output tokens with Claude Sonnet, 52-90% fewer with Claude Opus and 32-84% fewer with Claude Haiku. That is not true of every task, and next to a client's default tools a model does not always pick this server: see [Benchmark](#benchmark).

| Use it for | Do not use it for |
|---|---|
| Moving, copying, deleting or renaming sections, also between files | Writing new documents or long new passages |
| Changing case, sorting or reformatting long existing text | One-line fixes in a small file: built-in Edit needs fewer calls |
| Tables, task lists and tables of contents in large files | Source code |
| Agents without a shell, where the alternative is retyping | Expecting lower token use on every task: see [Benchmark](#benchmark) |

*About the name: TipTap's ProseMirror libraries hold the text in memory. There is no editor window and nothing to write in.*

It is a local [MCP](https://modelcontextprotocol.io/) server (STDIO).

> **This server writes to your files.** A file that a call names by its path, or opens with `load_from_file`, is **saved automatically** after every successful edit. Set `TIPTAP_AUTOSAVE=off` to write only on `save_to_file`.

[Install](#install) · [Guide for agents](#guide-for-agents) · [Configuration](#configuration) · [Security](#security-model) · [All tools](#tool-reference) · [Benchmark](#benchmark)

## Install

Requires Node.js 22 or later. `npx` downloads and runs the latest release; there is nothing to build. `npx -y mcp-tiptap-editor --version` (or `--help`) prints and exits.

**Claude Code**

```bash
claude mcp add text-refs --scope user -- npx -y mcp-tiptap-editor
claude mcp get text-refs
```

To pass a setting, put it after the name: `claude mcp add text-refs --scope user -e TIPTAP_AUTOSAVE=off -- npx -y mcp-tiptap-editor`.

**Codex CLI**

```bash
codex mcp add text-refs -- npx -y mcp-tiptap-editor
```

**Claude Desktop, Cursor and most other clients**

```json
{
  "mcpServers": {
    "text-refs": {
      "command": "npx",
      "args": ["-y", "mcp-tiptap-editor"],
      "env": { "TIPTAP_ALLOWED_ROOTS": "/absolute/path/to/your/notes" }
    }
  }
}
```

| Client | File |
|---|---|
| Claude Desktop | `claude_desktop_config.json` in `~/Library/Application Support/Claude/` (macOS), `%APPDATA%\Claude\` (Windows) or `~/.config/Claude/` (Linux) |
| Claude Code, shared with a project | `.mcp.json` in the project root |
| Cursor | `.cursor/mcp.json` in the project, or `~/.cursor/mcp.json` |
| VS Code | `.vscode/mcp.json`, with the top-level key `servers` instead of `mcpServers` |

**Which files can it open?** Only those inside `TIPTAP_ALLOWED_ROOTS`, by default the directory the server starts in. Desktop apps may start it in `/` or your home directory, and the server refuses both, so set the variable there.

**Check it:** restart the client or start a new session, then call `document` with `{ "operation": "list_files" }`. It lists editable files (at most 50), or says why it cannot.

## Guide for agents

### The loop

1. **Name the file:** use its path as `documentId` (`guide.md`). The first call that names an existing file with an allowed extension opens it. `document` `load_from_file` is only needed for another id or another extension; without a `documentId` the id is the file name without its extension.
2. **Look, if needed:** if the request names the heading or text, edit directly. Otherwise `navigate` `outline` (rows like `L9 ## Chapter 1 (483w)`; `hashes: true` adds a hash per section), then `document` `read` with `heading`, or `search` `find_text`. Do not read a large file whole: listings stop at about 8,000 characters and say `[truncated; …]` with how to narrow.
3. **Edit:** one operation from the table below. The file is saved when the call succeeds: there is no save step (unless `TIPTAP_AUTOSAVE=off`). Do not re-read to verify.
4. **Check the footer:** `[rev 6 | lines 7-23 | Δlines +0 | hash …]` gives the new revision and the lines that changed. `load_from_file`, `create`, `read`, `outline` and `get_info` report the current revision too.

### Which operation

Each row is a tool and its arguments. Add `"documentId": "guide.md"` to each.

| To | Tool | Arguments |
|---|---|---|
| see the headings | `navigate` | `{ "operation": "outline" }` |
| read one section | `document` | `{ "operation": "read", "heading": "Usage" }` |
| find text | `search` | `{ "operation": "find_text", "searchText": "colour" }` |
| change one phrase | `edit` | `{ "operation": "replace_unique", "find": "teh cat", "with": "the cat", "within": "Intro" }` |
| add a paragraph under a heading | `edit` | `{ "operation": "insert_after", "find": "## Intro", "text": "\n\nNew paragraph." }` |
| add whole lines | `edit` | `{ "operation": "insert_lines", "line": 5, "lines": ["New line", ""] }` |
| preview a replace everywhere | `edit` | `{ "operation": "bulk", "pattern": "colour", "replacement": "color" }` |
| apply that preview | `edit` | `{ "operation": "bulk_commit", "token": "<token from the preview>" }` |
| move a section | `section` | `{ "operation": "move", "path": "Appendix", "before": "Usage" }` |
| copy a section into another file (created if missing) | `section` | `{ "operation": "duplicate", "path": "Usage", "toDocumentId": "notes.md" }` |
| copy lines into another file (omit `copy` to move) | `edit` | `{ "operation": "move_lines", "startLine": 1, "endLine": 3, "targetLine": 1, "toDocumentId": "excerpt.md", "copy": true }` |
| copy a passage to several chapters at once (`cut_text` moves it) | `clipboard` | `{ "operation": "copy_text", "find": "First words", "through": "last words.", "into": ["Setup", "Usage"], "at": "start" }` |
| move part of a line behind other text | `clipboard` | `{ "operation": "cut_text", "find": "One sentence.", "after": "Contact the desk." }` |
| copy lines into another file from the clipboard tool (new file created) | `clipboard` | `{ "operation": "copy_text", "startLine": 1, "endLine": 3, "toDocumentId": "quotes.md" }` |
| quote, capitalise or number text without reading it | `format` | `{ "operation": "wrap_quote", "within": "Setup", "block": 1 }` (also `uppercase`, `to_list` with `"listType": "numbered"`) |
| append other files to this one | `section` | `{ "operation": "concat", "fromDocumentIds": ["part-1.md", "part-2.md"] }` |
| write one new file per heading | `section` | `{ "operation": "split_by_heading", "level": 2, "toFiles": "part-{n}.md" }` |
| rename a heading and its `#links` | `section` | `{ "operation": "rename", "path": "Appendix", "newTitle": "Extras" }` |
| rewrite a section | `section` | `{ "operation": "replace_body", "path": "Extras > Notes", "text": "New text." }` |
| tick a task | `data` | `{ "operation": "list_toggle_task", "text": "write tests" }` |
| add a list item after another | `data` | `{ "operation": "list_add_item", "text": "update docs", "after": "write tests" }` |
| change a table cell | `data` | `{ "operation": "set_cell", "within": "Usage", "row": 1, "col": "Qty", "value": "3" }` |
| add or refresh the table of contents | `structure` | `{ "operation": "update_toc", "insertLine": 3, "levels": [2] }` (no `insertLine` needed to refresh) |
| undo the last edit | `history` | `{ "operation": "undo" }` |

### Rules that prevent mistakes

- **Prefer headings and quoted text to line numbers.** Lines shift after every edit; anchors do not.
- **Positions** are 1-indexed `{line, column}`; the `to` of a range is exclusive. `startLine`/`endLine` are inclusive.
- **Headings** are addressed the same way by `section` paths, `within` and `document` `read` `heading`: `Title`, `Parent > Child`, `## Title` (that level only) or `Title#2` (the second heading of that name). A `>` that is part of a title can be written as it is. An ambiguous heading lists the lines.
- **Other files:** `section` `move`/`duplicate`, `edit` `move_lines` and `clipboard` cut, copy and paste take `toDocumentId`. A path that does not exist is created (inside the roots, allowed extensions only) and the result says so. If the call fails, neither file changes.
- **Blocks:** `format` line and case operations also take `within` (a heading) with `block`, and `toBlock` for several, so the text need not be read first: `{ "operation": "wrap_quote", "within": "Setup", "block": 1, "toBlock": 4 }`. Blocks are separated by blank lines and counted from the heading to the next heading of any level; a fenced code block is one block. `block` can be left out if the heading has one block, or, for list, sort and deduplicate operations, one list. The result shows how the first block begins.
- **Case operations** take `startLine`/`endLine` as well as `range`; an end column past the line means its end.
- **Do not retype text a file has.** `clipboard` `cut_text`/`copy_text` place it in one call: name the source by `startLine`/`endLine`, by `find` and `through` (quoted start and end) or by `range`, and the destination by `into` (headings, `at` their `start` or `end`), `after` (quoted text) or `toDocumentId`. Without a destination the text is kept for `paste_text`. For a whole section use `section`.
- **A section includes its subsections.** `replace_body`, `delete` and `move` act on them too.
- **Case:** `replace_unique`, `insert_before`/`insert_after`, `bulk` and `replace_all` match case exactly; `bulk` and `replace_all` ignore it with `caseSensitive: false`. `find_text`, `format_matches` and `delete_matches` ignore case unless `caseSensitive: true`.
- **`insert_after` continues the same line.** Start `text` with `\n` for a new one.
- **Paths:** pass a path from `list_files` as it is. Relative paths are resolved from the server's working directory, so files outside it are listed as absolute paths.
- **Guard risky edits** with `"expect": { "rev": 6 }`, using the last revision you saw. The call is refused if the document has changed since.
- **Before a large change,** `history` `checkpoint` with a `name`; `revert` with that name goes back.
- **Use parameter names exactly as in the schema.** A parameter the operation does not use is an error, and nothing is applied.

### When a call fails

A failed call on a file-bound document changes nothing on disk. Its result reads `Error in <tool>.<operation>: <message>`; a parameter of the wrong type or an unknown operation also lists what the call accepts.

| Message contains | Do this |
|---|---|
| `Document … not found` | use the path of an existing file, or `load_from_file` (needed for other extensions) |
| `does not use:` | keep only the parameters the message lists |
| `3 matches; pass occurrence` | add surrounding text to `find`, set `within`, or pass `occurrence` |
| `no match for` | copy the exact text from the candidates listed, or from `find_text` |
| `heading not found` | use a heading from the message or from `outline` |
| `is ambiguous (lines …)` | use a parent path, `## Title` or `Title#2` |
| `[truncated; …]` | narrow as the note says (`maxDepth`, a filter, `cursor`, `startLine`); for one very long line use `edit` `get_text_range` |
| `expect failed: document is at rev` (in a sequence also `expect failed at step`) | see what changed with `document` `changes` and `sinceRev`, or re-read, then retry. Do not only raise the number |
| `expect failed: text not found` | re-read: the text you expected is no longer there |
| `[reloaded … changed on disk` | someone else edited the file: look up line numbers again. Undo history was reset |
| `document changed since preview`, `unknown or expired token` | run `bulk` again for a new token (valid for 10 minutes) |
| `commit not confirmed` | the user did not approve the bulk change: do not retry without asking |
| `outside the allowed roots`, `too broad` | ask the user to set `TIPTAP_ALLOWED_ROOTS` |
| `not auto-saved: Cannot write` | the extension is not writable: ask the user about `TIPTAP_ALLOWED_EXTENSIONS` |
| `already open from another source` | pass a different `documentId` |

### Several edits in one call

`execute_sequence` runs steps in order. With `"mode": "mapped"` it is all-or-nothing, and every line and column means the document as it was before the call, so you need no offset arithmetic. Arguments go inside `params`:

```json
{
  "documentId": "guide.md",
  "mode": "mapped",
  "operations": [
    { "tool": "edit", "operation": "delete_lines", "params": { "startLine": 3, "endLine": 4 } },
    { "tool": "edit", "operation": "insert_lines", "params": { "line": 10, "lines": ["New line"] } }
  ]
}
```

<details>
<summary><strong>Snippet for your CLAUDE.md or AGENTS.md</strong></summary>

```markdown
## Editing markdown with the text-refs MCP server

- Use it for sections, tables, task lists, bulk replaces and large files. Use built-in Edit for one-line fixes.
- Use the file path as documentId; it opens on first use. If you do not know the heading, use navigate outline and read one section.
- Address by heading path (section) or quoted text (edit replace_unique), not by line number.
- Never retype text a file has: clipboard copy_text/cut_text places it in one call, section split_by_heading with toFiles writes new files, format takes within and block.
- Edits to files are saved automatically; do not call save_to_file. After changing the same file with another tool, look up line numbers again.
- Bulk replace: edit bulk shows a preview, edit bulk_commit applies it with the returned token. It matches case exactly unless caseSensitive is false.
- After a failed `expect`, check document changes before retrying.
```

</details>

## Configuration

All settings are environment variables. A `.env` file is not read.

| Variable | Default | Effect |
|---|---|---|
| `TIPTAP_AUTOSAVE` | **on** | `off`: nothing is written or reloaded except by `save_to_file` / `load_from_file` |
| `TIPTAP_ALWAYS_LOAD` | off | `on`: a client with tool search (Claude Code) loads `execute_sequence` at session start instead of on demand. Sonnet 5.6 was cheaper with it; Haiku 5.5 more often did large edits with its own tools instead |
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

A document is bound to a file when it is loaded with `load_from_file`, opened by using its path as `documentId` (allowed extensions only; a path that does not exist creates nothing), or first saved with `save_to_file` in text format. After that:

- each successful mutating call (also undo, redo and revert) ends with one atomic write; `execute_sequence` writes once, at the end;
- failed calls, rolled-back sequences and dry runs write nothing; in a bound document a failed sequence is rolled back even if not atomic;
- if the file changed on disk, the next call reloads it, says so and restarts undo history. Check line numbers again, or pass `expect: {rev}` so that a stale call fails;
- `save_to_file` onto the bound file refuses after an outside change unless `force: true`; saving to another path makes a copy and keeps the binding. If the file already holds the text, it answers `already saved`.

Documents made with `create` stay in memory until saved. A file that cannot be written (for example a disallowed extension) is loaded without auto-save, and the result says so.

Text round-trips keep indentation, tabs, trailing spaces and the final newline. A UTF-8 BOM and uniform CRLF line endings are restored on save; mixed line endings are left as they are.

## Security model

The server runs locally with your user's permissions and has no authentication; the MCP client decides which calls run.

- **Roots:** file paths are resolved, following symlinks, and must lie inside `TIPTAP_ALLOWED_ROOTS`.
- **Writes:** only the allowed extensions, through a temporary file and rename. An existing file is replaced by `save_to_file` only with `overwrite: true`; auto-save writes back to the bound file.
- **`.git/`:** never read or written.
- **Reads are not limited by extension.** `load_from_file` can read any UTF-8 file inside the roots, including `.env` files, and its content can reach the model. Choose the roots accordingly.
- `find_text` regex searches have a length limit and a time limit.

## Tool reference

Eleven tools; all but `execute_sequence` take an `operation`. Parameters are described in the schemas your client receives (`tools/list`).

<details>
<summary><strong>All tools and operations</strong></summary>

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

</details>

<details>
<summary><strong>Resources, prompts and confirmation</strong></summary>

**Resources** (read-only; URL-encode ids and paths, a literal `%` as `%25`):

- `tiptap://documents`: open documents with line counts
- `tiptap://doc/{documentId}`: full text
- `tiptap://doc/{documentId}/outline`: heading outline
- `tiptap://doc/{documentId}/section/{path}`: one section's body

Text and section resources are cut at 20,000 characters. Subscriptions are not offered.

**Prompts:** `edit-surgically`, `restructure-document`, `bulk-rename`.

**Elicitation:** `edit` `bulk_commit`, and `bulk` with `dryRun: false`, ask you to confirm when 50 or more matches would change, or 10 or more that amount to at least 25% of the line count. If the client declares elicitation support, anything but an explicit yes changes nothing. **A client without it gets no prompt** and the edit proceeds. Cancelling the tool call while the prompt is open is not detected; the edit still needs a yes.

</details>

## Benchmark

**Output tokens are saved on moving and duplicating sections. No general saving of tokens or cost over built-in tools is claimed.**

### Cost per task, this build against the previous one

The previous build is 2.5.0 plus edit receipts. The build measured here also loaded `execute_sequence` up front (now opt-in, `TIPTAP_ALWAYS_LOAD=on`) with a short list of common operations, places a table of contents by anchor, and has shorter descriptions. Measured with Claude Code 2.1.358 (Haiku 5.5, Sonnet 5.6, Opus 5.6) on the large file and the 13 tasks of the matrix below, both builds interleaved in one session, 2 to 3 runs per task, list prices with the 1-hour prompt cache. `default` is every built-in tool plus this server; the last column is the same client without the server. Dollars per task, lower is better:

| Model, setup | Previous build | This build | No server |
|---|---|---|---|
| Sonnet, default | 0.046 | 0.036 (-23%) | 0.061 |
| Opus, default | 0.083 | 0.068 (-18%) | 0.070 |
| Haiku, default | 0.0053 | 0.0059 (no clear difference) | 0.0072 |
| Sonnet, server only | 0.025 | 0.020 (-20%) | - |
| Opus, server only | 0.048 | 0.044 (no clear difference) | - |
| Haiku, server only | 0.0021 | 0.0019 (no clear difference) | - |

- With Sonnet and Opus in the `default` setup the saving comes from fewer requests: 11 of 13 and 12 of 13 tasks were cheaper.
- **Against no server, do not expect much.** Opus is level (-4%, within noise). Sonnet's gap comes mostly from a few runs without the server that read the whole file; without those runs it is -6%, also within noise.
- All runs of this build in the `default` setup were exact. It made more failed tool calls than the previous build, each costing about one extra request.
- **Haiku can cost more:** on the table and table of contents tasks it often read the whole file with its own Read before editing, which the previous build's runs did not.
- The table was measured before a fix to one parameter name in that list. Re-run after it, the list and five-edits tasks in the `default` setup were 30% (Sonnet) and 26% (Opus) cheaper than the previous build.
- A later round of error fixes was compared with this build (with that parameter fix), only on the tasks that had shown failed calls or whole-file reads, in the `default` setup, 200 runs. The new build was exact in all of its 100. Failed tool calls fell from 51 to 32 per 100 runs, clearly so for Haiku only, and dollars per task did not clearly change for Haiku, Sonnet or Opus. Haiku still sometimes reads the whole file first. The fixes were written from failures on these same tasks.
- The table's build had the opt-in on. The default build (opt-in off) was compared with 2.6.0 later, interleaved: 13 matrix tasks, 2 to 3 runs per task, all exact. In the `default` setup dollars per task were 0.049 -> 0.046 with Sonnet (at the edge of noise), and showed no clear difference with Opus (0.080 -> 0.079) or Haiku (0.0051 -> 0.0047). Server only: Sonnet 0.026 -> 0.020, Haiku 0.0023 -> 0.0018, Opus no clear difference (0.049 -> 0.045). On 15 large-block tasks in the `default` setup Haiku cost more, 0.0042 -> 0.0052, mostly because 3 of 45 runs read the whole file first; an earlier comparison of the same build, 60 runs each, measured 0.0049 for both.
- One task set, one large file, three models: your numbers will differ.

### Using text by reference (2.5.0)

Claude Haiku, large blocks of text (0.7-6.9k characters), both setups (this server only, and the client's default tools plus this server), 2 runs per task and setup. A run counts as done by reference if it typed no more than half of the block. **Higher is better:**

| Runs done by reference | 2.4.0 | 2.5.0 |
|---|---|---|
| copy or move text | 9 of 24 | 24 of 24 |
| change formatting (quote, capitals, numbering, sort) | 10 of 20 | 20 of 20 |
| split and join | 5 of 8 | 8 of 8 |

- All 2.5.0 verification runs gave exactly the expected files.
- These are small samples, and the wording was tuned on these tasks.
- **Known costs:** split and join in the default setup rose from $0.0030 to $0.0047 per run with Haiku, which used the shell before. In 18 runs of a one-word typo fix, where built-in Edit is the better choice, Haiku used the server once.

### Sonnet and Opus on a newer build

Measured after 2.5.0 (the 2.5.0 server plus edit receipts and error messages): the 13 tasks of the matrix below, large file, `default` and `server` setups, 2 runs per task, 104 runs, $6.32, all exact. The 2.3.0 figures are the same tasks with 3 runs each.

| Model and setup | Runs that used the server, 2.3.0 → new | Mean output tokens, 2.3.0 → new |
|---|---|---|
| sonnet default | 16 of 39 → 23 of 26 | 735 → 765 |
| opus default | 6 of 39 → 19 of 26 | 653 → 656 |
| sonnet server | 39 of 39 → 26 of 26 | 681 → 696 |
| opus server | 39 of 39 → 26 of 26 | 658 → 661 |

- The model picks the server far more often than before. That did not lower output tokens in the `default` setup.
- Single tasks moved both ways on 2 runs each. Moving a section with Sonnet and this server only took 473 output tokens here against 321 in the 2.3.0 matrix.
- Built-in setups were not run again, and cost is not compared: with 2 runs per task it mostly reflects which run wrote the prompt cache.

### Output tokens and cost (2.3.0 matrix)

Real-client matrix, 2026-12-23, run with the 2.3.0 server: headless Claude Code, one large file (about 40k tokens), 13 tasks, 3 runs per cell, 468 runs (Sonnet and Haiku 312, Opus 156), all graded exact, $21.28 in total. The prompts did not ask to save. The arms:

- `base`: built-in Read, Edit, Write, Grep and Bash
- `noshell`: the same without Bash
- `server`: this server only
- `default`: every built-in tool plus this server, with the client's default tool search and a prompt that names neither

Output tokens, mean per run, as `base` / `noshell` / `server`. Saving is `server` against the two built-in arms:

| Task | Sonnet | Saving | Opus | Saving | Haiku | Saving |
|---|---|---|---|---|---|---|
| move a section | 973 / 3395 / 321 | 67% / 91% | 1639 / 3721 / 387 | 76% / 90% | 1312 / 4402 / 890 | 32% / 80% |
| duplicate a section | 1610 / 2317 / 203 | 87% / 91% | 600 / 1897 / 285 | 52% / 85% | 1829 / 2331 / 369 | 80% / 84% |

The other tasks:

| Task | Sonnet | Opus | Haiku |
|---|---|---|---|
| copy a section to a new file | 1876 / 1656 / 404 | 544 / 1864 / 391 | 1386 / 1528 / 1531 |
| rename a heading | 679 / 548 / 426 | 751 / 724 / 538 | 776 / 649 / 946 |
| rename a heading and its links | 1829 / 1792 / 563 | 1296 / 1294 / 485 | 1592 / 1289 / 2420 |
| replace a word in one chapter | 659 / 673 / 568 | 662 / 771 / 521 | 545 / 551 / 858 |
| replace a word everywhere | 972 / 3221 / 787 | 887 / 907 / 624 | 5566 / 1212 / 964 |
| add a table row and sort | 644 / 673 / 351 | 619 / 669 / 442 | 519 / 528 / 854 |
| tick a task and add a list item | 522 / 562 / 605 | 587 / 765 / 555 | 587 / 524 / 1338 |
| five edits in a row | 1316 / 1305 / 1194 | 1938 / 1547 / 1329 | 1869 / 1978 / 3820 |
| edit after a stale revision | 558 / 604 / 778 | 590 / 633 / 565 | 628 / 576 / 1090 |
| add a table of contents | 2404 / 2094 / 1735 | 1649 / 2312 / 1379 | 3071 / 3043 / 2864 |
| rewrite a paragraph | 977 / 1042 / 923 | 1003 / 1038 / 1056 | 705 / 796 / 760 |

- Several tasks show no saving. Haiku with this server wrote more than with `base` on 9 of the 13 tasks.
- Each cell is three runs, so small differences are noise.

All 13 tasks together (39 runs per row):

| Model and arm | Total $ | Median $ per run | Mean output tokens | Tasks cheaper than base |
|---|---|---|---|---|
| sonnet base | 2.26 | 0.035 | 1155 | - |
| sonnet noshell | 2.47 | 0.033 | 1529 | 6 of 13 |
| sonnet server | 1.08 | 0.022 | 681 | 9 of 13 |
| sonnet default | 2.58 | 0.044 | 735 | 3 of 13 |
| opus base | 2.98 | 0.056 | 982 | - |
| opus noshell | 3.43 | 0.074 | 1396 | 5 of 13 |
| opus server | 2.12 | 0.038 | 658 | 11 of 13 |
| opus default | 3.17 | 0.072 | 653 | 4 of 13 |
| haiku base | 0.415 | 0.011 | 1568 | - |
| haiku noshell | 0.402 | 0.011 | 1493 | 9 of 13 |
| haiku server | 0.100 | 0.002 | 1439 | 13 of 13 |
| haiku default | 0.263 | 0.004 | 1364 | 10 of 13 |

- With the server only, total cost was below both `base` and `noshell` for all three models.
- **In the `default` setup the server was often not used:** Sonnet called it in 16 of 39 runs, Opus in 6 and Haiku in 1. Those `default` numbers are not evidence of what the server saves.

**2.4.0 reworded the server instructions** so that the server is picked more often. Checked with Haiku only, in the `default` setup, on a large file, 3 runs per task, comparing an earlier wording of 2.4.0 (already better than 2.3.0) with the released one:

- On 19 editing tasks (57 runs) it used the server in 31 runs before and 48 after; mean cost per run went from $0.0055 to $0.0039, the median stayed $0.0030.
- On 3 tasks where built-in tools are the better choice (9 runs) it stayed away both times.
- **On a small file it can cost more:** for five edits in a row the server went from unused to used in all 3 runs, and mean cost rose from $0.0034 to $0.0054.
- A replace across the whole file is not advertised to the model, since a shell command is as cheap.

The wording was tuned on these tasks, and the full matrix has not been run again, so treat this as indicative. These are results of one harness, one set of tasks and three models; your files and client may behave differently.

## Development

```bash
git clone https://github.com/dseeker/mcp-tiptap-editor.git
cd mcp-tiptap-editor
bun install
bun run build   # dist/index.js
bun test
bun run test:node && bun run pack:check   # the built server and the npm tarball
bun run lint && npx tsc --noEmit && bun run format:check
```

Run a local build with `node /absolute/path/to/dist/index.js` as the client's command. Contributor notes are in [CLAUDE.md](https://github.com/dseeker/mcp-tiptap-editor/blob/main/CLAUDE.md); planned work is in [HANDOFF.md](https://github.com/dseeker/mcp-tiptap-editor/blob/main/HANDOFF.md). Releases are made by semantic-release from `main`, which also writes `CHANGELOG.md`. Issues and contributions: [GitHub](https://github.com/dseeker/mcp-tiptap-editor/issues).

## License

MIT, see [LICENSE](https://github.com/dseeker/mcp-tiptap-editor/blob/main/LICENSE). Built on [ProseMirror](https://prosemirror.net/) (via [TipTap](https://tiptap.dev/)) and [fastmcp](https://github.com/punkpeye/fastmcp).
