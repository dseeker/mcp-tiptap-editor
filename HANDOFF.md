# Handoff: mcp-tiptap-editor

Written for an agent continuing this work in a fresh session. Snapshot as of the commit that adds this file; verify against `git log` and the README "Roadmap" (the roadmap is the single source of truth, this file is context).

## Final goal

An MCP server (local STDIO only) for **surgical markdown/text editing**, built to save **output tokens**: the model sends short references (line:column, quoted context, heading paths, revision guards) and the server does the copying, moving, renaming and transforming. Output tokens cost about 5x input tokens, so features are ranked by (token savings x reliability) / effort, not by TipTap feature coverage. Raw TipTap features are added only if they enable a reference-based operation.

Success means: a real model, given only the tool descriptions, picks the cheap operation, finishes the task correctly, never damages bytes outside the edit, and uses fewer tokens than plain Read/Edit on large documents or structural edits. For one-line fixes in small files, a plain Edit is cheaper and that is accepted (tool description says so).

## Stack and layout

fastmcp ^3.35, `@modelcontextprotocol/sdk` ^1.32, zod, `@tiptap/pm` (headless ProseMirror, no DOM, no jsdom). bun for tests and build, **node** for the shipped bin (Bun 1.2.21 crashes on `vm.runInNewContext` with a `timeout`).

- `src/index.ts` server, registers tools, prompts (`src/prompts.ts`), resources (`src/resources.ts`)
- `src/elicitation.ts` fail-closed confirmation for large `edit.bulk_commit`
- `src/tiptap/client.ts` (~2.5k lines, never read whole; grep or use graft) document manager, line:col mapping, `parseHeadings`, `replaceRanges`
- `src/tiptap/headless.ts` EditorState, schema, history, size-limit plugin, html converter
- `src/tools/*.ts` 11 grouped tools: document, edit, clipboard, search, navigate, structure, format, history, execute_sequence, section, data. Each has `inputSchema`, `Args`, a `REQUIRED` table, `requireParams` (`src/tools/validate.ts`). `wrapHandler` in `src/tools/index.ts` adds the `[rev N | lines a-b | Δlines d | hash]` footer, `expect {rev,text}` guards, confirmation hook.
- `src/utils/safe-path.ts` allowed-roots confinement, `O_NOFOLLOW`, byte cap, `listTextFiles`, `fileHint`
- `scripts/eval/` benchmark (`bench.ts`), `measure-tools-list.mjs`, `smoke.mjs`, `roundtrip.ts`; `scripts/eval/results/` is gitignored (scratch, harness runs)
- Position model: 1-indexed line:column, UTF-16 columns, one paragraph per line, plain text. Style ops write markdown markers into text.

Env: `TIPTAP_ALLOWED_ROOTS` (default cwd), `TIPTAP_MAX_DOCUMENTS` 50, `TIPTAP_MAX_DOCUMENT_BYTES` 5 MiB, `TIPTAP_MAX_CHECKPOINT_BYTES` 100 MiB, `TIPTAP_ELICIT_TIMEOUT_MS` 45000.

## Verify everything (run all, expect green)

```bash
bun test                     # 773 pass
npx tsc --noEmit
npx eslint .
bun run format:check
bun run build && node scripts/eval/measure-tools-list.mjs   # tools/list must stay <= 21,000 chars (now ~20,893)
node scripts/eval/smoke.mjs
bun scripts/eval/bench.ts medium
```

`tools/list` cap is asserted in `src/test/e2e-stdio.test.ts`. Only about 100 chars of headroom remain: any new operation or description text needs trimming elsewhere. `data.ts` also has its own 1,500-char budget.

## What was done (chronological, condensed)

1. Review, install, fix types/lint; Opus review against MCP spec and TipTap coverage; roadmap P0 (stdout safety, escaping, path confinement, isError) and P1 (validation, annotations, e2e STDIO tests, limits, fastmcp 3 upgrade).
2. Product re-think: reference-based operations. Phases A-D implemented: replace_unique/insert_before/after, revisions + `expect`, outline/read windows, checkpoints, save guard; section tool; mapped `execute_sequence`; bulk + token commit; `document.changes`; prompts; `section.rename` with link fixing; unified-diff `apply_patch`; `validate {autofix}`; `navigate.select`; `data` tool (tables/lists); resources; elicitation.
3. Engine rewrite: headless ProseMirror, dropped jsdom, bundle 13.1 MB to 3.6 MB; byte-exact load/save (indentation, trailing spaces, tabs, CRLF, BOM); one undo step per tool call.
4. Benchmark (`bun scripts/eval/bench.ts`): server saves 45% vs a caching client at 10k tokens, 81% at 40k, 88% at 80k; loses at 2k; crossover about 5k (estimate).
5. Setext headings, one-step `history.revert`, cross-document revision snapshots, usage hint in `edit` description.
6. **Real-client validation (this session's last phase).** Headless Claude Code (haiku and sonnet) drove the built server through 10 scenarios (rename, move, scoped replace, table, list task, duplicate, vague rewrite, cross-doc copy, stale-revision recovery, TOC+validate). Round 1 was invalid (prompt never named the file, dirty fixture, transient "Not logged in"). Round 2: 18/18 succeeded, both models chose correct ops unaided. Findings fixed:
   - **Bug:** `section.move`/`duplicate` dropped the file's final newline (`joinChunks` trims trailing blanks; the old tests strip trailing newlines so they missed it). Fixed in `save()` in `src/tools/section.ts`; regression test in `src/test/section.test.ts`.
   - `load_from_file` required `documentId`, haiku omitted it in 4 of 9 runs: now defaults to the file name.
   - New `document.list_files` (md/markdown/txt under allowed roots, depth 3, cap 50, skips node_modules/.git/dist).
   - Directory-as-path and missing-file errors now say so and list candidate files; "Document X not found" says how to open it; stale `expect.rev` error includes the rev to retry with.
   - Description edits: `document` (list_files, id default), `section` (duplicate needs `newTitle` in same doc, child headings keep titles; rename is one call and fixes anchors), `edit.insert_lines` (no blank separators added).
   - A fresh headless haiku session confirmed: list_files, load without id, move, save, trailing newline intact.

## Next tasks (checklist, in order)

- [ ] **Re-run the 10 real-client scenarios on the current build** and confirm the earlier failures are gone (documentId omission, directory/guess-the-filename loops, trailing newline). Harness below.
- [ ] **Large-document scenarios** (40k+ tokens fixture, e.g. `bench.ts` generators): the server is supposed to win there; the 143-line fixture only shows overhead. Record calls and tokens per arm (MCP vs built-in Read/Edit) from `--output-format stream-json` usage.
- [ ] Description gaps seen in transcripts, build only if `tools/list` headroom allows (trim first): haiku never found `data.list_toggle_task`/`list_add_item` and used generic edits (mention lists/tasks in the `data` tool-level description); `section.duplicate` `titleReplace {from,to}` that also retitles child headings; `saveTo` on cross-document copy to collapse create+copy+save; `update_toc` options (`links`, level filter) since both models avoided it; a block insert that pads blank lines; `structure.validate` should state what it checks (anchors, heading jumps, fences).
- [ ] Minor cosmetic reports not yet verified: `section.duplicate` reports 16 lines where the file has 15; footer says `lines 1-1` for an edit at line 7 in one run; a no-op `replace_unique` still bumps rev; `save_to_file` "(text format)" label on .md; stray `graft/` and `logs/` dirs created in the server cwd; logger name "mcp-workflowy-remote" appears in logs; error formats are inconsistent (`document.load_from_file requires: ...` vs `Error in X: ...`). Check each before fixing.
- [ ] Unconfirmed: cross-doc `save_to_file` reported "File exists; pass overwrite: true" on `notes.md`; probably a leftover from a previous run, verify on a clean dir.
- [ ] Optional, only on demand: named clipboard slots, multi-line `bulk` patterns, loading into an existing document as one undoable step, strengthen the weak `split_by_heading` snapshot test (only checks `document.changes` returns something), Phase 0 leftovers (60 `no-explicit-any` lint warnings, decide on committing `bun.lock`).

## Known limits (accepted)

`bulk` is single-line only; loading into an existing document can be undone to its previous content; named clipboard slots not built; `step.expect.text` is a whole-document check; resource subscriptions unavailable in fastmcp 3; cancelling a tool call during an elicitation prompt is undetectable; a `bulk dryRun:false` step inside a sequence is sized against the pre-sequence document; Bun crashes on vm timeouts (run on node).

## Decisions already made (do not re-litigate)

Structured output (`outputSchema`) dropped: adds tokens. Templates skipped. TipTap v3 / real markdown nodes dropped: the line model keeps files byte-exact. Elicitation fails closed once the client declares form capability. Do not add features whose only argument is TipTap coverage.

## Real-client harness (not committed; `scripts/eval/results/` is gitignored)

Fixture: a 143-line `handbook.md` (front matter, `# Handbook`, 8 chapters each with `### Details n`, bullets, a todo, a js fence, a `#handbook` link, then a `## Metrics` table). Generate:

```bash
node -e '
let s="---\ntitle: Handbook\n---\n\n# Handbook\n\nIntro paragraph about the handbook and its purpose.\n\n";
for(let i=1;i<=8;i++){s+=`## Chapter ${i}\n\nThe algorithm in chapter ${i} describes a method for processing data.\n\n### Details ${i}\n\n- item a${i}\n- item b${i}\n- [ ] todo ${i}\n\n\`\`\`js\nconst x${i} = ${i};\n\`\`\`\n\nSee [intro](#handbook) for context.\n\n`}
s+="## Metrics\n\n| Name | Score |\n|------|-------|\n| alpha | 3 |\n| beta | 9 |\n| gamma | 1 |\n";
require("fs").writeFileSync("handbook.orig.md",s)'
```

`mcp.json` next to it: `{"mcpServers":{"tiptap":{"command":"node","args":["<repo>/dist/index.js"]}}}`. Run one scenario from a fresh dir holding a fresh copy of the fixture (the server's allowed root is its cwd):

```bash
cp handbook.orig.md handbook.md
claude -p --model haiku --mcp-config mcp.json --strict-mcp-config \
  --allowedTools "mcp__tiptap__*" --permission-mode dontAsk \
  --output-format stream-json --verbose --max-turns 25 \
  "Use only the tiptap MCP tools. The working file is handbook.md in the current directory. Task: <task>. Save results to disk when done." \
  < /dev/null > run.jsonl 2> run.err
```

Then analyze `run.jsonl` tool_use inputs and tool_result texts, and `diff handbook.orig.md handbook.md`. Lessons: always name the file in the prompt; give every run its own directory (parallel runs on one fixture corrupt each other); redirect stdin from `/dev/null`; run `bun run build` first so `dist/` is current; sonnet runs can hit transient "Not logged in" under parallel load, retry once after 20 s. The scenario list is in the "Real-client validation" bullet above.

opencode was tried first and is unusable at the moment: every configured provider is blocked (Copilot quota 429, llmchat budget exceeded, llmhub model discontinued, opencode free tier exhausted, nvidia 401). Its sandbox config format (`opencode.json` with `mcp.tiptap {type:local, command:[...]}`) is fine if a provider is fixed later.

## Working rules for this repo (from the owner's instructions)

- Never mark a task done unless tested. Prefer simple, small, self-documenting functions.
- Do not read a file over 1000 lines whole (`src/tiptap/client.ts`): grep or `graft skeleton`.
- Never `npm install` without save; use `bun add` / `bun remove`.
- Update README/CLAUDE.md instead of creating new docs (README "Roadmap" is the source of truth). This `HANDOFF.md` exists only because the owner explicitly asked for it; fold its still-useful parts into README and delete it when the work moves on.
- Short commit messages. Never `git push` unless the owner explicitly says so. Do not commit `.ignore` (graft tooling artifact).
- No scratch files in `/tmp`; use `scripts/eval/results/<name>/` (gitignored).
- Never write to stdout in the server (JSON-RPC framing); log to stderr.
- Disk was once nearly full (ENOSPC broke tooling and left a half-edited file); if Bash fails with ENOSPC, tell the owner before deleting anything.
