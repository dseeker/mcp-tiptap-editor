# Handoff: mcp-tiptap-editor

Roadmap and context for contributors. User documentation is in README.md, which carries a short roadmap summary; this file is the detailed source of truth. `CHANGELOG.md` is written by semantic-release.

## Goal

A local STDIO MCP server for surgical markdown and plain-text editing. The model sends short references (line:column, quoted text, heading paths, revision guards) and the server copies, moves, renames and transforms. It complements a client's own file tools: large files and structural edits, not one-line fixes in small files. Success: a model picks the cheap operation from the tool descriptions, finishes correctly and damages no bytes outside the edit.

## State

- 2.1.0 is on npm (release commit `e0ad2b8`), published by `release.yml` with trusted publishing. Its npm page shows the old README; this README reaches npm with the next release, and a `docs:` commit alone does not trigger one.
- Branch `main-mbi260`. Any push to `main` runs semantic-release.
- On `main-mbi260`, not yet released: strict per-operation parameters, open by path on first use, no save step, self-verifying results, server instructions, by-reference descriptions, `navigate` not destructive, new README top and package metadata, server key `text-refs` in install snippets.
- Open tasks are below.

## Layout

- `src/index.ts`: server; registers tools, prompts (`src/prompts.ts`), resources (`src/resources.ts`).
- `src/elicitation.ts`: fail-closed confirmation for large `edit.bulk_commit`.
- `src/tiptap/client.ts` (over 1000 lines: grep, never read whole), `headless.ts`, `literal.ts`, `lists.ts`, `text-transforms.ts`.
- `src/tools/`: 11 MCP tools. `index.ts` wraps handlers (footer, `expect`, lock, auto-save, rollback); `document.ts` holds file binding and reload.
- `src/utils/safe-path.ts`: allowed roots, extension allowlist, `.git/` refusal, atomic write.
- `scripts/eval/`: `bench.ts`, `measure-tools-list.mjs`, `smoke.mjs`, `roundtrip.ts`, `rc/` (harness). `scripts/eval/results/` is gitignored.
- Position model: 1-indexed line:column, UTF-16 columns, one paragraph per line, plain text.
- Stack: fastmcp, zod, `@tiptap/pm` (no DOM). bun 1.4.5 for tests and build; Node 22+ runs the shipped bundle.
- Env vars: see the README "Configuration and limits" table.

## Verify

```bash
bun test < /dev/null
npx tsc --noEmit
npx eslint .
bun run format:check
bun run build && node scripts/eval/smoke.mjs dist/index.js
node scripts/eval/measure-tools-list.mjs   # the e2e cap on tools/list is 21,000 chars
```

The tool descriptions are at the cap, so any new description or operation needs trimming first.

## Harness

```bash
bun run build     # rebuild after every source change
node scripts/eval/rc/run.mjs '^small-server-haiku-rename$' --list   # free: shows the runs
node scripts/eval/rc/run.mjs '^small-server-haiku-rename$'          # one cell, spends money
```

Cell id is `size-arm-model-task` (arms `base`, `server`, `mixed`); `--runs`, `--jobs`, `--out` (outside the repo). It needs a logged-in `claude` on PATH. Re-grade with `grade.mjs <outdir>`, summarise with `sum.mjs <outdir>/results.json`. Raw rows of the 3-run matrix are in `scripts/eval/results/bench-3runs.json` (gitignored); the results are in the README. The usage limit can cut a long run short: rows with zero cost did not run, so re-run those cells.

## Working rules

- Never push unless the owner says so. Short conventional commit messages. Do not commit `.ignore` changes made by tooling.
- Before committing: the checks under Verify. Never skip, weaken or delete a test.
- No `console.log` or other stdout writes in the server.
- Use `bun add` / `bun remove`, never `npm install` without save.
- No new docs; update README, this file or CLAUDE.md.
- Scratch output goes in `scripts/eval/results/<name>/`.

## Owner decisions (do not re-litigate)

- Node 22 or later.
- `release.yml` keeps publishing on push to `main`; it is not made manual.
- No surface cut: all tools and operations stay.
- Auto-save is the default for file-bound documents; `TIPTAP_AUTOSAVE=off` opts out.
- Keep MIT.

Design choices that still hold: no `outputSchema`, no real markdown nodes (the line model keeps files byte-exact), elicitation fails closed once the client declares form support.

## Decisions

**Taken**

| Decision | Reason |
|---|---|
| Auto-save shipped as 2.1.0, not 3.0.0 (owner) | Released 2026-12-23 |
| File-bound documents are written through: one atomic save after each successful mutating call, reload when the file changed on disk | Removes the load/save tax (88 of about 290 calls), crash data loss, and the stale-copy clobber the skeptic reproduced |
| Documents are addressed by path; first reference loads | Removes the remaining explicit load call |
| Write only `md`, `mdx`, `markdown`, `txt`, `html`, `htm`, `json` (env adds more); read or write never under `.git/`. Loading is not restricted by extension | Blocks writes to `.env`, `.git/config` and scripts with less code than a dot-segment rule, and keeps `.github/*.md` editable |
| Node 22 or later (owner); CI on 22 and 24; bun is for development only | Node 20 is past end of life; the server crashes on bun's `vm` timeouts |
| Keep the line model, ProseMirror and fastmcp | None is a measured problem for users; ProseMirror is 2% of the bundle |
| Guarantee wording ("byte-exact", "one undo step", "atomic") appears in docs only next to the test that proves it | 62 confirmed data-damage bugs sat behind those words |
| Three docs: README, CLAUDE.md, CHANGELOG (owned by semantic-release). HANDOFF.md holds the roadmap until the tasks close | Every hand-kept number and list has drifted |
| Keep the package name; fix the description and keywords | A rename costs more than it returns |
| Implicit opening by path uses the extension allowlist; `load_from_file` stays unrestricted (owner) | An explicit load is a deliberate call |
| `toDocumentId` may create a missing file (owner; task B1) | Copy to a new file in one call |
| Only `navigate` is marked not destructive | Every other tool can change text, and edits are auto-saved |
| No general "fewer tokens", "faster" or "cheaper" claim until measured (task 3.5) | The matrix does not show it |

**Not doing**

| Not doing | Reason |
|---|---|
| Recovery dump, dirty flag, signal handlers, global memory budget variable | Write-through makes every file-bound document clean and reloadable |
| Mutation testing, stateful session fuzzing, nightly random seeds | Add only when the property suite stops finding bugs |
| Differential test against a CommonMark parser | The line classifier is deliberately not conformant; permanent noise |
| Docs-drift test | The README keeps one short row per tool |
| `docs/` folder, ARCHITECTURE.md, CONTRIBUTING.md, SECURITY.md | A short README section covers each |
| Directory fsync, exec-bit rule, dev/ino swap checks, FIFO handling, file locking | Temp file plus rename and a regular-file check are enough for a local single-user tool |
| Per-call latency tuning, compile cache, worker threads, streaming | Calls take under 70 ms at 40k tokens; compile cache measured no gain |
| `DocSession` consolidation, per-operation discriminated-union schemas, lint rules for file size and import boundaries | Not needed for any open task |
| Structured output, named clipboard slots, block anchors, new format operations, Docker image, compiled binary, second transport | No evidence a model or user needs them |
| Windows and macOS CI, SHA-pinned actions, Dependabot, MCP registry listing, MCP roots, replacing fastmcp | Phase 5 |

## Open tasks

Effort: S = up to half a day, M = 1-2 days, L = 3-5 days. Tasks in different lanes of the same phase can run in parallel. The benchmark (1.3) is done.

### Left over from Phase 0

- [ ] **0.5 (lane C) Finish pinning the toolchain.** Bun 1.4.5 in both workflows, `engines.node` `>=22` and CI on 22 and 24 with `--frozen-lockfile` are done.
  - Files: `package.json`, `.github/workflows/release.yml`.
  - Accept: `packageManager` names the exact bun version and `bun` is removed from devDependencies. The `release.yml` test job installs with `--frozen-lockfile`. Publishing on push to `main` stays.

### Phase 2: reshape the surface, keeping every operation

The former tasks 2.1, 2.2 and 2.8 (surface cut and its 12,000-char budget) are dropped. Lanes G-K run in parallel. `tools/list` is 20,878 chars against a 21,000 cap in `src/test/e2e-stdio.test.ts`, so any added description text must be paid for by trimming elsewhere.

- [ ] **2.3 (lane G) One registry.** S
  - Files: `src/tools/index.ts`, `src/tools/tiptap-grouped.ts`, `src/tools/sequence.ts`.
  - Accept: `execute_sequence` builds its tool map from the registry and declares `tool` as an enum.
- [ ] **2.4 (lane H) Path addressing, remainder.** S. Opening by path, write-through and reload are done.
  - Accept: killing the process with SIGKILL after any call loses nothing, proven by a test.
- [ ] **B1 Cross-file in one call.** M
  - Files: `section.ts`, `edit.ts`, `document.ts`.
  - Accept: with nothing loaded, one `section.duplicate` with `toDocumentId` creates a missing `notes.md` (inside the roots, allowed extensions only, said in the result) and leaves the source byte-identical. `edit.move_lines` takes `toDocumentId` and `copy:true`. If either write fails, both files are unchanged.
- [ ] **B2 One heading resolver.** M
  - Accept: `path`, `within` and `heading` accept `A > B`, `Title#2`, `## Title` and a literal `>`; ambiguity errors list lines. Today `document.read` takes a bare title only.
- [ ] **2.5 (lane I) Self-verifying results; budgets on every listing.** L
  - Files: `src/tools/edit.ts`, `src/tools/bulk-edit.ts`, `src/tools/search.ts`, `src/tools/navigate.ts`, result footer code.
  - Accept: every existing replace operation stays; ambiguity errors list candidates. Every mutation returns the changed text (3 lines or 200 chars at most) and a footer `[rev N | L a-b | +d]` with no hash. Outline lines read `L9 ## Chapter 1 (483w)`. `outline`, `get_toc`, `get_lines`, `read`, `find`, `extract_*` and `select` stay within about 2,000 tokens by default, say `[truncated; ...]` with how to narrow, and window over-long lines by column. A 5,000-heading document and a 2 MB single line both return under 10k chars.
- [ ] **2.6 (lane J) Lists, tables and TOC in one call.** M
  - Files: `src/tools/data.ts`, `src/tools/structure.ts`.
  - Accept: `list_toggle_task` and `list_add_item` given only text search the whole document and fail only on zero or several matches, listing candidates with line and heading path. `update_toc {levels, after, title}` writes links, replaces an existing TOC in place, is idempotent, and returns only the range and entry count.
- [ ] **2.7 (lane K) Section operations as line splices; bounded undo memory.** M
  - Files: `src/tools/section.ts`, `src/tiptap/headless.ts`.
  - Accept: no whole-document rebuild remains in `section.ts`. After 100 `section.move` calls on a 1.3 MB document, retained heap after GC is 50 MB or less (today about 840 MB). `document.changes` above 1 MiB either works or states the limit in its error and description.

**Exit gate:** all tests and the scale gate pass; a one-run-per-cell smoke of the Phase 1 matrix is all correct and uses no more calls per task than Phase 1.

### Phase 3: prove it

Lanes L-O run in parallel; 3.5 follows them.

- [ ] **3.1 (lane L) Property suite.** L
  - Files: new `src/test/properties/*`, `package.json` (fast-check as a dev dependency).
  - Accept: one generator of adversarial documents (LF, CRLF, lone `\r`, BOM, no final newline, front matter, nested lists, tilde and long fences, setext, tables, unicode). For every mutating operation, with a fixed seed: bytes outside the reported range are identical; undo restores the exact bytes; the footer range matches the actual change; line, range and section operations equal a plain-string model of 150 lines or less. Runs under 60 s in CI. Every failure it finds is fixed, with a regression test, before the gate.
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

### Phase 4: docs and release hardening

- [ ] **4.2 Rewrite `CLAUDE.md`** to about 80 lines; delete `HANDOFF.md` once no task is open. S
  - Accept: architecture map, invariants (stdout, line model, one undo per call, write-through, description budget), verify commands and working rules; no dead paths and no tool list.
- [ ] **4.3 Package metadata, remainder.** S
  - Files: `package.json`, `src/utils/logger.ts`, header comments in `src/tools/*.ts`. Do not hand-edit `CHANGELOG.md`; semantic-release owns it.
  - Accept: the `module` field is removed; runtime dependencies are zero because the bundle is self-contained; `--version` and `--help` work.
- [ ] **4.4 Harden the release workflow.** M
  - Files: `.github/workflows/release.yml`.
  - Accept: it still publishes with semantic-release on push to `main`, and only after frozen install, all checks, build, the node suite and a smoke test of the `npm pack` tarball in a clean directory.

**Exit gate:** the production-ready definition below.

### Phase 5: later (not gating)

MCP roots for confinement; MCP registry listing; Windows and macOS CI; pinned actions; replacing fastmcp with the bare SDK (measured floor: 65-90 ms startup and 58 MB against 300-420 ms and 135 MB) if registration is rewritten again.

### Production-ready means

1. **No data loss:** the property suite (outside-range bytes, undo identity, footer agreement, string-model equality) and the round-trip corpus pass in CI with no open data-damage bug.
2. **No crash:** every mutating operation on a 40k-line document finishes under 2 s in a 512 MB heap, and SIGKILL after any call loses no file-bound edit.
3. **Confined:** writes go only to allowed text extensions inside the allowed roots, never under `.git/`, by atomic rename; nothing in the cwd configures the server; nothing is written that the user did not ask for.
4. **What ships is what was tested:** CI drives the built bundle on Node 22 and 24, and the published tarball is the one that passed.
5. **Small prefix:** `tools/list` stays within its tested cap, and every listing result is bounded.
6. **Measured claim:** the README states only what the three-run matrix shows, including where built-in Edit is the better choice.
7. **Docs match the code:** README, CLAUDE.md and CHANGELOG describe the released version, with no guarantee that lacks a named test.

### Only the owner can do

- Merge and push `main-mbi260` to `main` (this publishes), and branch protection with the required checks.
- Deprecate 2.0.0 on npm.
- Approve the model cost of the task 3.5 matrix run.
- Accept the licences of the vendored corpus files (task 3.3).
- MCP registry listing (Phase 5).

## Unverified observations

Seen in earlier transcripts, not re-checked: models missed `data.list_toggle_task`/`list_add_item`; inconsistent error formats.
