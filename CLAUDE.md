# CLAUDE.md

Guidance for Claude Code and other contributors working in this repository. User documentation is `README.md`; open tasks and decisions are in `HANDOFF.md`.

## What this is

A local STDIO MCP server for editing existing markdown and text files by reference: the model sends line:column positions, quoted text or heading paths, and the server moves, copies and transforms the text. There is no remote transport, no authentication and no DOM.

## Architecture

- `src/index.ts`: server and instructions; registers tools, prompts (`src/prompts.ts`) and resources (`src/resources.ts`).
- `src/tools/index.ts`: registry and the handler wrapper (lock, open by path, `expect`, footer, auto-save, rollback).
- `src/tools/`: one file per MCP tool, each dispatching on an `operation` param; `tiptap-grouped.ts` lists them, `validate.ts` rejects params an operation does not use.
- `src/tools/document.ts`: also file binding, save and reload.
- `src/tiptap/`: the engine. Each document is a ProseMirror `EditorState` (`headless.ts`) with its own history and clipboard. `client.ts` is large: grep it, never read it whole.
- `src/utils/safe-path.ts`: allowed roots, extension allowlist, `.git/` refusal, atomic write.
- `src/elicitation.ts`: asks the user before a large `edit.bulk_commit`, and fails closed.
- `scripts/eval/`: smoke test, tarball check, benchmarks (`rc/` spends money; see HANDOFF).

## Invariants

- **stdout carries JSON-RPC only.** No `console.log`; log to stderr (`src/utils/logger.ts`).
- **Line model:** one paragraph per line, markdown is plain text. Positions are 1-indexed line:column in UTF-16 units. Bytes outside an edit do not change, including BOM, line endings and a missing final newline.
- **One undo step per call.**
- **Write-through:** a file-bound document is saved atomically after each successful mutating call and reloaded if the file changed on disk. A failed call writes nothing. `TIPTAP_AUTOSAVE=off` disables it.
- **Confinement:** writes go only to allowed extensions inside the allowed roots, never under `.git/`.
- **Strict params:** a param the operation does not use is an error, never ignored.
- **Description budget:** `tools/list` must stay under 21,000 chars (`src/test/e2e-stdio.test.ts`). It is almost full: trim before adding.
- **Runtime:** the shipped bundle runs on Node 22 or later. bun (version in `packageManager`) is for development only. Regex timeouts are reliable only on node.

## Verify

```bash
bun install --frozen-lockfile
bun test < /dev/null
npx tsc --noEmit
npx eslint .
bun run format:check
bun run build
node scripts/eval/smoke.mjs dist/index.js
bun run test:node    # golden session against dist over STDIO
bun run pack:check   # tarball contents, and a start without node_modules
```

CI (`ci.yml`, and `release.yml` before it publishes) runs these on Node 22 and 24.

## Working rules

- A push to `main` publishes to npm through `release.yml`. Do not push unless the owner says so. Keep its filename and OIDC: npm trusted publishing depends on them.
- Conventional commits; semantic-release derives the version and writes `CHANGELOG.md`. Do not edit that file.
- Never skip, weaken or delete a test. A guarantee stated in the docs needs a test that proves it.
- Change dependencies with `bun add` / `bun remove`.
- No tools or operations are removed. Test corpus files are written by us. License is MIT.
- No new documentation files.
