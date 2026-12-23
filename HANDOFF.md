# Handoff: mcp-tiptap-editor

State as of `f958633` (branch `main-mbi260`). Verify against `git log`. The README "Roadmap" is the source of truth for tasks; this file is context.

## Goal

A local STDIO MCP server for surgical markdown and plain-text editing. The model sends short references (line:column, quoted text, heading paths, revision guards) and the server copies, moves, renames and transforms. It complements a client's own file tools: large files and structural edits, not one-line fixes in small files. Success: a model picks the cheap operation from the tool descriptions, finishes correctly and damages no bytes outside the edit.

## State

- `origin/main` is `27b58d8`, `origin/main-mbi260` is `629d3df`. Later commits are local only. npm `latest` is 2.0.0; `package.json` says 2.0.0 (semantic-release sets the version).
- Since `origin/main`: trusted publishing in `release.yml`, multi-line rewrites in one step, unused dependencies and `.env` loading removed, extension allowlist and atomic save, committed real-client harness, scale gate, auto-save and serialised tool calls.
- Roadmap: 0.1-0.4, 0.6-0.8, 1.1 and 1.2 done; 0.5 partly; 2.4 partly (write-through done); the rest open. The harness has not been run against a model since it was committed.
- **npm publish waits for the owner** to configure trusted publishing: npmjs.com package settings > Trusted Publisher: owner `dseeker`, repo `mcp-tiptap-editor`, workflow `release.yml`.
- **Auto-save changes behaviour**, so the owner should consider 3.0.0 before merging to `main`. Any push to `main` runs semantic-release, which gives 2.1.0 unless a commit carries a `BREAKING CHANGE:` footer.

## Layout

- `src/index.ts`: server; registers tools, prompts (`src/prompts.ts`), resources (`src/resources.ts`).
- `src/elicitation.ts`: fail-closed confirmation for large `edit.bulk_commit`.
- `src/tiptap/client.ts` (over 1000 lines: grep, never read whole), `headless.ts`, `literal.ts`, `lists.ts`, `text-transforms.ts`.
- `src/tools/`: 11 MCP tools (107 operations in ten, plus `execute_sequence`). `index.ts` wraps handlers (footer, `expect`, lock, auto-save, rollback); `document.ts` holds file binding and reload.
- `src/utils/safe-path.ts`: allowed roots, extension allowlist, `.git/` refusal, atomic write.
- `scripts/eval/`: `bench.ts`, `measure-tools-list.mjs`, `smoke.mjs`, `roundtrip.ts`, `rc/` (harness). `scripts/eval/results/` is gitignored.
- Position model: 1-indexed line:column, UTF-16 columns, one paragraph per line, plain text.
- Stack: fastmcp, zod, `@tiptap/pm` (no DOM). bun 1.4.5 for tests and build; Node 22+ runs the shipped bundle.
- Env vars: see the README "Auto-save and environment variables" table.

## Verify

```bash
bun test < /dev/null        # 1099 pass
npx tsc --noEmit
npx eslint .
bun run format:check
bun run build && node scripts/eval/smoke.mjs dist/index.js
node scripts/eval/measure-tools-list.mjs   # 20,995 chars; the e2e cap is 21,000
```

The 5 chars of headroom mean any new description or operation needs trimming first.

## Owner decisions (do not re-litigate)

- Node 22+.
- `release.yml` keeps publishing on push to `main`; do not make it manual.
- No surface cut: keep all tools and operations.
- Auto-save by default, `TIPTAP_AUTOSAVE=off` opts out.
- Keep MIT.

Earlier design choices that still hold: no `outputSchema`, no real markdown nodes (the line model keeps files byte-exact), elicitation fails closed once the client declares form support.

## Next tasks

1. Run the harness matrix (task 1.3; spends model money, needs owner approval).
2. Finish 0.5: `packageManager`, drop the `bun` devDependency, frozen install in `release.yml`.
3. Path addressing (2.4), then the other Phase 2 lanes, then Phase 3.

Smaller items seen in earlier transcripts, not re-verified: models missed `data.list_toggle_task`/`list_add_item`; `section.duplicate` line count off by one; a no-op `replace_unique` bumps rev; inconsistent error formats. The README operation lists above the Roadmap show stale counts (for example `edit (9 operations)`; the schema has 14); task 4.1 rewrites them.

## Harness recipe

```bash
bun install
bun run build     # rebuild after every source change
node scripts/eval/rc/run.mjs '^small-server-haiku-rename$' --list   # free: shows the runs
node scripts/eval/rc/run.mjs '^small-server-haiku-rename$'          # one cell, spends money
```

Cell id is `size-arm-model-task` (arms `base`, `server`, `mixed`); `--runs`, `--jobs`, `--out` (outside the repo). It needs a logged-in `claude` on PATH. Re-grade with `grade.mjs <outdir>`, summarise with `sum.mjs <outdir>/results.json`.

## Working rules

- Never push unless the owner says so. Short conventional commit messages. Do not commit `.ignore` changes made by tooling.
- Before committing: the four checks under Verify. Never skip, weaken or delete a test.
- No `console.log` or other stdout writes in the server.
- Use `bun add` / `bun remove`, never `npm install` without save.
- No new docs; update README or CLAUDE.md. Delete this file when task 4.2 is reached.
- Scratch output goes in `scripts/eval/results/<name>/`.

## Benchmark result (2026-12-23)

The 3-run matrix (task 1.3) is done; see README Roadmap "Measured". Raw rows: `scripts/eval/results/bench-3runs.json` (gitignored). The usage limit can cut a long run short: rows with zero cost did not run, so re-run those cells.
