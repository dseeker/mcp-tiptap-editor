# Handoff: mcp-tiptap-editor

Roadmap and context for contributors. User documentation is in README.md, which carries a short roadmap summary; this file is the detailed source of truth. `CHANGELOG.md` is written by semantic-release.

## Goal

A local STDIO MCP server for surgical markdown and plain-text editing. The model sends short references (line:column, quoted text, heading paths, revision guards) and the server copies, moves, renames and transforms. It complements a client's own file tools: large files and structural edits, not one-line fixes in small files. Success: a model picks the cheap operation from the tool descriptions, finishes correctly and damages no bytes outside the edit.

## State

- 2.4.0 is released (tag `v2.4.0`), published by `release.yml` with trusted publishing. 2.5.0 is published. Branch `main-mbi260` holds later work (phase A below), not pushed to `main`. Any push to `main` runs semantic-release, which sets the version.
- In 2.4.0: server instructions reworded for tool search; `data.list_add_item {after}`; undo history keeps changed lines only; one line-coordinate validator; silently ignored values are used or reported; `section.move` no longer reads as nesting; `navigate.get_block` takes `line`; property suite, corpus, node suite and tarball check.
- C3 matrix on the 2.3.0 server (large file, arms `base`, `noshell`, `server`, `default`; 13 tasks, 3 runs): Sonnet and Haiku 312 runs, $9.57 (`c3-large.json`); Opus 156 runs, $11.70 (`c3-opus.json`); all exact. Raw rows are in `scripts/eval/results/` (gitignored), tables in the README.
  - Server only against `base`/`noshell`, output: move 67%/91% (sonnet), 76%/90% (opus), 32%/80% (haiku) lower; duplicate 87%/91%, 52%/85%, 80%/84% lower.
  - Targets fixed beforehand for sonnet and haiku: all met except copyout against `noshell` with haiku (1531 against 1528 output tokens, a tie).
  - `default` arm, server used: sonnet 16 of 39, opus 6 of 39, haiku 1 of 39.
- Haiku adoption after the rewording (`default` arm, large file, 66 runs each, all exact; earlier 2.4.0 wording against the final one):
  - Server used on the 19 structural tasks in 31 of 57 runs before and 48 after; on the 3 over-eager tasks (typo, code, draft) in 0 of 9 both times. Mean cost, structural: $0.0055 to $0.0039, median $0.0030 both; over-eager mean $0.0052 to $0.0062 (3 typo runs rose from $0.0018 to $0.0050 without using the server).
  - Small file (3 runs): five edits in a row went from unused to used, $0.0034 to $0.0054, output 1618 to 2186.
  - `edit.bulk` is deliberately not pushed: the shell is as cheap (used in 1 of 3 bulk runs).
  - Sonnet check, 7 single runs: server used 6 before, 5 after; too few to say anything.
  - The wording was tuned on these tasks. Not re-measured with sonnet or opus beyond the above.
- Operation tasks (`ops-*`: history, clipboard, format, several files; 12 tasks, server only, small file, haiku and sonnet, 2 runs): 48 of 48 exact, $0.73, 14 tool errors, all recovered from. After the fixes in 79fab28, crossmove, numbered, quote and concat were rerun: 16 of 16 exact.
  - In those runs no model called a `clipboard` operation; models typed or retyped text instead. Addressed below.
- In 2.5.0, by-reference work: `clipboard` cut/copy/paste take a source and destination in one call, `section.split_by_heading` writes files, `format` line and case operations take a heading and block number, `section.get` and `structure.extract_code` report file lines, server instructions reworded. 15 large-block `big-*` tasks were added to the harness.
  - Merged build: haiku `big-*` and `ops-*` on `server` and `default` arms, 2 runs, 108 of 108 exact; sonnet 1 run, 54 of 54 exact. On the clipboard and format tasks with a baseline, no run retyped more than half of the block (haiku before: 3 to 9 of 10 to 12 runs per group). Cost per run rose for haiku split/concat in the `default` arm ($0.0030 to $0.0047; it used the shell before).
  - Success counts, haiku, both arms, 2.4.0 build -> merged build (higher is better; "by reference" = no more than half of the block typed): copy/paste 9 of 24 -> 24 of 24; format 10 of 20 -> 20 of 20; split and join 5 of 8 -> 8 of 8. All merged-build runs exact. Small samples, wording tuned on these tasks.
  - Adoption (`default` arm, large file, 22 tasks, 3 runs): 66 of 66 exact, structural tasks 51 of 51 in this run (17 target tasks); over-eager tasks used the server once (a typo run), then 0 of 15 more typo runs: 1 of 18 typo runs in all.
  - Instruction wording is sensitive. "quote or capitalise text" in the trigger sentence, or the `quote, capitals, numbered list` line below the clipboard line, made haiku use built-in Edit on `big-notice` in part of the runs. Re-run `big-notice`, `big-numbered` and the 22 tasks after any change.
  - Still little or unused: `clipboard` block operations (`section` does the same in one call), `history` get_history/list_checkpoints (nothing to ask), `section.duplicate`, `section.concat` with haiku (copies file by file).
  - `tools/list` is 20,856 characters; instructions are 996. The description of `expect` was dropped from the schema to make room.
- Phase A of `scripts/eval/results/brainstorm/REPORT2.md` (gitignored) is committed: change echo and receipts, long-session replay test, whitespace/quote miss diagnosis, one registry, one error format, `--version`/`--help`.
- Phase B, measured on that build (claude-sonnet-5-6 and claude-opus-5-6, client 2.1.358; large file, the 13 matrix tasks, `default` and `server` arms, 2 runs; 104 runs, $6.32, all exact; raw rows `phaseb-sonnet.json`, `phaseb-opus.json`). Compared with the 2.3.0 rows (3 runs, client 2.1.357). Calls are means per run.

| Model, arm | Used server | Output tokens | $ | locate | edit | verify |
|---|---|---|---|---|---|---|
| sonnet default | 16/39 → 23/26 | 735 → 765 | 0.066 → 0.054 | 1.33 → 0.65 | 1.15 → 1.19 | 0.05 → 0.58 |
| opus default | 6/39 → 19/26 | 653 → 656 | 0.081 → 0.089 | 1.41 → 0.96 | 1.13 → 1.15 | 0.00 → 0.23 |
| sonnet server | 39/39 → 26/26 | 681 → 696 | 0.028 → 0.035 | 1.08 → 1.04 | 1.15 → 1.00 | 0.54 → 0.50 |
| opus server | 39/39 → 26/26 | 658 → 661 | 0.054 → 0.065 | 1.77 → 1.38 | 1.03 → 1.08 | 0.54 → 0.73 |

  - Opus `default` did not use the server on `bulk`, `stale`, `vague` (0 of 2 each) and 1 `list` run; Sonnet on `vague` and 1 `stale` run.
  - The receipts did not measurably reduce verify calls: `toc` still takes about 5 in the `server` arm, and `anchors` went from 0 to 1 (sonnet) and 2 (opus).
  - `$` is not comparable: the first runs of a cell write the prompt cache (opus `server` move: $0.121 and $0.022 for the same task).
  - The build has the 2.4.0 and 2.5.0 wording changes too, so phase A alone is not measured.
  - Item 5 (outline on a first-contact miss): **not warranted**. No first-contact miss in the 104 runs; the only server errors were two ambiguous `find_heading` calls, which list the candidates.
  - Item 6 (plugin with opt-in hook): **warranted by the plan's rule** (adoption under about 80%) on Opus at 73%, not on Sonnet at 88%. It is marginal: 26 runs, and without the `vague` rewrite task Opus is at 79%. Using the server is not always cheaper (opus `default` five edits: 814 → 1145 output tokens).
- Cost round 3 (branch `main-mbi260`, unreleased): old is `14be78e`, new is `4e9b265`. Client 2.1.358, claude-haiku-5-5, claude-sonnet-5-6, claude-opus-5-6, large file, arms `default`, `server`, `noserver`; 13 matrix tasks plus `typo`, `code`, `draft` (no `server` arm for those three); builds interleaved, one warm-up per prompt prefix, 1-hour cache writes. Two full repetitions plus part of a third (tasks `rename` to `table`), 515 runs, $20.44; with pilot and re-run $23.90. Rows: `round3-main.json`, `round3-fix.json`, `round3-pilot.json`. No row had zero cost.

  13 matrix tasks, mean of per-task means. "used" = runs that called the server. Tokens are per run; 5-minute writes were 0.

  | Model, arm | Build | $/task | exact | used | turns | requests | 1h write | cache read | input | output |
  |---|---|---|---|---|---|---|---|---|---|---|
  | haiku default | old | 0.0053 | 30/31 | 27/31 | 5.6 | 5.0 | 15048 | 155192 | 10 | 1402 |
  | haiku default | new | 0.0059 | 31/31 | 28/31 | 4.0 | 3.7 | 19996 | 125152 | 7 | 1377 |
  | haiku noserver | - | 0.0072 | 30/30 | - | 4.4 | 3.9 | 25706 | 142572 | 8 | 1300 |
  | sonnet default | old | 0.0462 | 31/31 | 27/31 | 4.1 | 3.8 | 7156 | 105739 | 8 | 703 |
  | sonnet default | new | 0.0358 | 31/31 | 30/31 | 3.5 | 3.3 | 5185 | 91463 | 7 | 588 |
  | sonnet noserver | - | 0.0611 | 30/30 | - | 3.8 | 3.4 | 10996 | 97003 | 7 | 737 |
  | opus default | old | 0.0825 | 30/30 | 23/30 | 4.2 | 3.6 | 6177 | 98663 | 7 | 667 |
  | opus default | new | 0.0676 | 31/31 | 26/31 | 3.3 | 2.9 | 5031 | 78617 | 6 | 578 |
  | opus noserver | - | 0.0705 | 30/30 | - | 3.4 | 3.2 | 5021 | 84878 | 6 | 665 |
  | haiku server | old | 0.0021 | 31/31 | 31/31 | 5.2 | 4.2 | 4269 | 57927 | 8 | 1243 |
  | haiku server | new | 0.0019 | 30/31 | 31/31 | 4.9 | 3.8 | 3735 | 52602 | 8 | 1221 |
  | sonnet server | old | 0.0253 | 31/31 | 31/31 | 4.4 | 3.8 | 3456 | 48219 | 8 | 662 |
  | sonnet server | new | 0.0203 | 31/31 | 31/31 | 3.0 | 2.9 | 2826 | 37226 | 6 | 521 |
  | opus server | old | 0.0480 | 31/31 | 31/31 | 4.2 | 2.9 | 3452 | 36597 | 6 | 650 |
  | opus server | new | 0.0443 | 31/31 | 31/31 | 3.6 | 2.8 | 3210 | 35195 | 6 | 577 |

  - Paired over tasks (95% bootstrap interval, $ per task), new minus old: sonnet default -0.0105 [-0.0184, -0.0031], opus default -0.0150 [-0.0224, -0.0087], sonnet server -0.0050 [-0.0087, -0.0020]; haiku default +0.0007 [-0.0017, +0.0031], haiku and opus server within noise.
  - New against `noserver`: opus -0.0029 [-0.0094, +0.0038]; sonnet -0.0253 [-0.0556, -0.0018] from the mean, but -6% (12 tasks) once the runs that read the whole file are left out. Old against `noserver`: opus was 17% dearer.
  - At 5-minute cache prices (recomputed, not measured): sonnet default 0.0355 -> 0.0280, no server 0.0446; opus 0.0640 -> 0.0525, no server 0.0554.
  - The three unrelated tasks show no extra cost for the new build. Their large `$` gaps come from whole-file reads on `draft`, which happen by chance in every arm; claim nothing from them. The always-loaded tool adds about 850 tokens to the first request.
  - Defect found and fixed (`fbe0c29`): the cheat sheet said `list_toggle_task{item}`, but `item` is a number, so `list` and `session` runs spent a request on the error. `list` and `session`, `default` arm, re-run old against fixed, 3 runs: sonnet 0.0494 -> 0.0344, opus 0.0925 -> 0.0689, haiku 0.0055 -> 0.0050 (noise); all exact. The main table is from before the fix. No commit was reverted.
  - The error gate failed: failed calls per run rose (sonnet default 0.04 -> 0.45, haiku 0 -> 0.42). Haiku also read the whole file with built-in Read before its first edit on `table` and `toc` (4 of 6 new runs, 0 of 6 old), and one server-arm `copyout` lost its content in a `document create` document that was never written.
  - Fixed since (measured in cost round 4): unambiguous guessed names are taken (`src/tools/aliases.ts`), ambiguity and strict-param errors say how to redo the call, a result for a document with no file says it is not on disk, and the instructions say that a heading, table or list item needs no read first. Replaying the failed calls of the new-build transcripts on the fixed build, 26 of 60 succeed; the rest are refused on purpose (ambiguous text, a param the operation does not use, the task's own stale revision) or cannot replay (bulk tokens).
  - Not tried this round: a Haiku subagent recipe, flattened sequence steps, stripping schema keys, user-side settings.
  - Owner decision: `execute_sequence` is always loaded by default (replaced in cost round 5, below).
- Cost round 4 (same branch): old is `45b53af` (the round 3 build with the cheat sheet fix), new is `9625407`. Client 2.1.358, same three models, large file, `default` arm only, builds interleaved with one warm-up per prefix. Only tasks that had shown failed calls or whole-file reads: haiku `anchors`, `table`, `list`, `session`, `bulk`, `stale`, `toc`, `big-notice`, `big-numbered`; sonnet the same with `scoped` and `copyout` for `anchors` and `bulk`; 5 runs per cell; opus `table`, `list`, `session`, `stale`, `toc`, 2 runs. 200 runs plus 6 warm-ups, $6.54. Rows: `round4-main.json`. No row had zero cost. New was exact in 100 of 100 runs, old in 99 (one differed in blank lines).

  Means per run, old -> new, with the 95% bootstrap interval over tasks of new minus old. "Failed" is tool calls that returned an error.

  | Model | Runs per build | $/task | requests | failed calls |
  |---|---|---|---|---|
  | haiku | 45 | 0.0060 -> 0.0060 [-0.0015, +0.0015] | 4.07 -> 3.56 [-0.87, -0.16] | 0.42 -> 0.22 [-0.42, -0.02] |
  | sonnet | 45 | 0.0417 -> 0.0402 [-0.0067, +0.0028] | 3.62 -> 3.49 [-0.49, +0.20] | 0.71 -> 0.49 [-0.62, +0.11] |
  | opus | 10 | 0.0735 -> 0.0718 [-0.0043, +0.0006] | 2.90 -> 2.70 [-0.60, 0.00] | 0 -> 0 |

  | Task | haiku $ | haiku requests | haiku failed | sonnet $ | sonnet requests | sonnet failed |
  |---|---|---|---|---|---|---|
  | table | .0105 -> .0061 | 4.0 -> 3.0 | 0.2 -> 0 | .022 -> .022 | 2.0 -> 2.0 | 0 -> 0 |
  | toc | .0102 -> .0139 | 4.0 -> 4.0 | 0 -> 0.2 | .066 -> .049 | 4.4 -> 4.0 | 0 -> 0 |
  | session | .0040 -> .0050 | 4.8 -> 3.4 | 1.6 -> 0.6 | .045 -> .042 | 3.6 -> 3.4 | 1.0 -> 0.8 |
  | list | .0022 -> .0039 | 3.0 -> 2.8 | 0.2 -> 0 | .023 -> .023 | 2.0 -> 2.0 | 0 -> 0 |
  | stale | .0047 -> .0062 | 3.4 -> 3.4 | 1.2 -> 1.0 | .030 -> .030 | 3.0 -> 3.2 | 1.0 -> 1.0 |
  | big-notice | .0096 -> .0107 | 6.0 -> 5.0 | 0.2 -> 0.2 | .064 -> .071 | 5.8 -> 6.6 | 1.8 -> 2.2 |
  | big-numbered | .0045 -> .0025 | 3.2 -> 3.0 | 0.2 -> 0 | .040 -> .033 | 4.2 -> 3.0 | 1.0 -> 0 |
  | anchors | .0023 -> .0016 | 3.0 -> 2.0 | 0 -> 0 | | | |
  | bulk | .0057 -> .0040 | 5.2 -> 5.4 | 0.2 -> 0 | | | |
  | copyout | | | | .046 -> .043 | 3.8 -> 3.2 | 1.6 -> 0.2 |
  | scoped | | | | .041 -> .049 | 3.8 -> 4.0 | 0 -> 0.2 |

  - Outside noise: Haiku requests and failed calls fell. No cost difference is, for any model. Sonnet's failed calls fell in the first two repetitions and the interval crosses zero with the third. Single cells have 5 runs; claim nothing from their `$`.
  - The fixes were written from failures on these tasks, so this is not a held-out measurement, and it does not compare against `14be78e`, where the round 3 error gate was set.
  - Failed calls, old 51 -> new 32. Of the 32: 16 are a `## Chapter N` find that also matches Chapters N0-N9 (`stale`, `big-notice`), 7 are `replace_unique` of "7" (`session`), 2 are the stale task's own revision, 4 are guessed operations (`search.search`, `navigate.get_outline`), 3 are unused params.
  - Haiku still reads the whole file with its own Read: 14 of 45 new runs against 12 of 45 old, before the first edit in 9 of 45 for both. Before the first edit per 5 runs, old -> new: `table` 4 -> 2, `toc` 3 -> 4, `big-notice` 2 -> 3 (those `big-notice` runs then used built-in Edit and never the server). The "no read needed" wording shows no clear effect. Sonnet and Opus did not read the whole file; Sonnet's `toc` runs read the tail after a Grep, in both builds.
  - Next, not done: take a find that is a whole heading line as that line (16 of 32 failures), alias `search.search` and `navigate.get_outline`, and find another lever for Haiku on `toc`.
- Cost round 5 (same branch): Haiku did worse with the round 3 build than with `14be78e` on the large-block tasks (`big-*`, `default` arm, large file, client 2.1.358). Cause, isolated by reverting one thing at a time (15 tasks, 90 runs per build): the `alwaysLoad` flag and the rewritten server instructions, each on its own part; not server behaviour. HEAD `492d19a` was 83/90 exact, server used 53/90, $0.0083 per run; `14be78e` 90/90, 84/90, $0.0047; HEAD with both reverted 89/90, 83/90, $0.0048; instructions alone reverted 90/90, 76/90, $0.0057.
  - Changed: the `14be78e` instruction text is back, and `alwaysLoad` is opt-in (`TIPTAP_ALWAYS_LOAD=on`).
  - Default build against `14be78e`, 60 new runs each: exact 59 and 60, server used 57 and 57, by reference 59 and 59, $0.0049 both.
  - The price is Sonnet (13 matrix tasks, the 10 with all four builds, 1 run): `14be78e` $0.044, HEAD $0.030, default $0.042, opted in $0.032. So the Sonnet saving of round 3 came from `alwaysLoad`, not the instructions, and users now get it only by opting in. Opus was not re-measured.
  - Rejected: keeping the flag with a description that names the large-block operations (30 runs: 30 exact, server used 26, $0.0059).
  - For the owner: this replaces the decision to always load. To go back, make `TIPTAP_ALWAYS_LOAD` default on in `src/tools/sequence.ts`; Haiku then measured 76/90 server use and about $0.001 more per large-block run.
- Cost round 5 confirmation: `14be78e` (published as 2.6.0) against `4142bdf` (opt-in off), interleaved, large file, `default` and `server` arms, client 2.1.358. Haiku: 13 matrix and 15 `big-*` tasks, 3 runs; Sonnet and Opus: 13 matrix tasks, 2 runs. 544 runs; with warm-ups and the 40 extra runs below, $12.81. Rows: `round5-confirm-*.json`. All 544 exact on both builds.

  Old -> new. `$` is the mean of per-task means; the interval is the 95% bootstrap interval over tasks of new minus old. Used server and failed calls are totals.

  | Model, arm | Runs per build | Used server | $/task | requests | failed calls |
  |---|---|---|---|---|---|
  | haiku default | 84 | 74 -> 74 | .0046 -> .0049 [-.0002, +.0011] | 4.96 -> 4.90 | 14 -> 12 |
  | haiku server | 84 | 84 -> 84 | .0026 -> .0025 [-.0004, +.0002] | 4.83 -> 4.51 | 20 -> 22 |
  | sonnet default | 26 | 22 -> 23 | .0490 -> .0459 [-.0068, -.0001] | 3.92 -> 3.73 | 2 -> 1 |
  | sonnet server | 26 | 26 -> 26 | .0260 -> .0195 [-.0111, -.0027] | 3.69 -> 2.81 | 1 -> 3 |
  | opus default | 26 | 20 -> 20 | .0805 -> .0788 [-.0064, +.0020] | 3.46 -> 3.27 | 0 -> 1 |
  | opus server | 26 | 26 -> 26 | .0490 -> .0446 [-.0125, +.0023] | 2.96 -> 2.69 | 0 -> 0 |

  - By reference (Haiku `big-*`, 45 runs per cell): `default` 45 -> 44, `server` 45 -> 45.
  - **Not as good in one cell:** Haiku `default` on the 15 `big-*` tasks, $.0042 -> $.0052 per run [+.0001, +.0021 for the difference]. Medians are $.0039 and $.0040: about three quarters of the gap is 3 runs in 45 that read the whole file with built-in Read (`big-undo` twice, `big-movepara` once; old 0 of 45). Without them new is $.0045, interval of the difference over zero. `server` arm there: .0029 -> .0031, noise. Haiku on the 13 matrix tasks: `default` .0051 -> .0047 (noise), `server` .0023 -> .0018 (clear).
  - Extra check, 10 more runs per build of those two tasks: whole-file reads on `big-movepara` 0 -> 5 of 10, on `big-undo` 2 -> 1 of 10. One of the 20 old runs failed the grade (`big-undo`); the 20 new ones were exact. Earlier round 5 runs had `big-movepara` at 4 of 10 (old) and 2 of 4 (opt-in off), so a real difference is not established. If it is real, the candidate is the shortened tool descriptions (the instructions are identical), for example `clipboard`. Not tested.
  - The same server code had been compared on these 15 tasks earlier in round 5 (above), 60 runs each: $.0049 both, whole-file reads 4 (old) and 2 (new). Both comparisons pooled, 105 runs each: $.0046 -> $.0050 [-.0002, +.0012 for the difference], whole-file reads 4 and 5.
  - Sonnet and Opus never read the whole file in these runs. So the default build is at least as good as 2.6.0 for both; the Sonnet `default` gain is at the edge of noise.

## Layout

- `src/index.ts`: server; registers tools, prompts (`src/prompts.ts`), resources (`src/resources.ts`).
- `src/elicitation.ts`: fail-closed confirmation for large `edit.bulk_commit`.
- `src/tiptap/client.ts` (over 1000 lines: grep, never read whole), `headless.ts`, `literal.ts`, `lists.ts`, `text-transforms.ts`.
- `src/tools/`: 11 MCP tools. `index.ts` wraps handlers (footer, `expect`, lock, auto-save, rollback); `document.ts` holds file binding and reload.
- `src/utils/safe-path.ts`: allowed roots, extension allowlist, `.git/` refusal, atomic write.
- `scripts/eval/`: `bench.ts`, `measure-tools-list.mjs`, `smoke.mjs`, `pack-check.mjs`, `roundtrip.ts`, `rc/` (harness). `scripts/eval/results/` is gitignored.
- Position model: 1-indexed line:column, UTF-16 columns, one paragraph per line, plain text.
- Stack: fastmcp, zod, `@tiptap/pm` (no DOM). bun 1.4.5 for tests and build; Node 22+ runs the shipped bundle.
- Env vars: see the README "Configuration" table.

## Verify

```bash
bun test < /dev/null
npx tsc --noEmit
npx eslint .
bun run format:check
bun run build && node scripts/eval/smoke.mjs dist/index.js
bun run test:node && bun run pack:check   # built server under node; npm tarball
node scripts/eval/measure-tools-list.mjs   # the e2e cap on tools/list is 21,000 chars
```

The tool descriptions are at the cap, so any new description or operation needs trimming first.

## Harness

```bash
bun run build     # rebuild after every source change
node scripts/eval/rc/run.mjs '^small-server-haiku-rename$' --list   # free: shows the runs
node scripts/eval/rc/run.mjs '^small-server-haiku-rename$'          # one cell, spends money
```

Cell id is `size-arm-model-task` (arms `base`, `noshell`, `server`, `mixed`, `default`); `--runs`, `--jobs`, `--out` (outside the repo). `--server old=FILE,new=FILE` compares two builds interleaved, `--warmup` pays the cold cache write apart, `--budget USD` caps the spend. Arm `noserver` is the baseline of `default`. It needs a logged-in `claude` on PATH. Re-grade with `grade.mjs <outdir>`, summarise with `sum.mjs <outdir>/results.json`. Raw rows of the matrices are in `scripts/eval/results/` (gitignored): `c3-large.json` and `c3-opus.json` (in the README) and `bench-3runs.json` (the earlier one, before 2.2.0). The usage limit can cut a long run short: rows with zero cost did not run, so re-run those cells.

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
| `toDocumentId` may create a missing file (owner) | Copy to a new file in one call |
| Only `navigate` is marked not destructive | Every other tool can change text, and edits are auto-saved |
| Claim output savings only for moving and duplicating sections, with the measured percentages; no general "fewer tokens", "faster" or "cheaper" claim | The C3 matrix shows no saving on several tasks |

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

- [x] **0.5 (lane C) Finish pinning the toolchain.** `packageManager` names bun 1.4.5, `bun` is no longer a dependency, and both jobs of `release.yml` install with `--frozen-lockfile`.

### Phase 2: reshape the surface, keeping every operation

The former tasks 2.1, 2.2 and 2.8 (surface cut and its 12,000-char budget) are dropped. Lanes G-K run in parallel. `tools/list` is 20,957 chars against a 21,000 cap in `src/test/e2e-stdio.test.ts`, so any added description text must be paid for by trimming elsewhere.

- [x] **2.3 (lane G) One registry.** S
  - Files: `src/tools/index.ts`, `src/tools/tiptap-grouped.ts`, `src/tools/sequence.ts`.
  - Accept: `execute_sequence` builds its tool map from the registry. (`tool` is declared as an enum.)
- [ ] **2.4 (lane H) Path addressing, remainder.** S. Opening by path, write-through and reload are done.
  - Accept: killing the process with SIGKILL after any call loses nothing, proven by a test.
- [ ] **2.5 (lane I) Result echo, remainder.** S. Listings are bounded (`src/tools/listing.ts`; B5).
  - Files: `src/tools/edit.ts`, `src/tools/bulk-edit.ts`, result footer code.
  - Accept: ambiguity errors of every replace operation list candidates. Every mutation returns the changed text (3 lines or 200 chars at most) and a footer `[rev N | L a-b | +d]` with no hash.
  - Not bounded, because they return content that was asked for: `get_content`, `get_text_range`, `get_block`, `data.table_get` (rows limited, cells not), the outline resource.
- [x] **2.7 (lane K) Section operations as line splices; bounded undo memory.** M
  - Files: `src/tools/section.ts`, `src/tiptap/headless.ts`.
  - Accept: no whole-document rebuild remains in `section.ts`. After 100 `section.move` calls on a 1.3 MB document, retained heap after GC is 50 MB or less (today about 840 MB). `document.changes` above 1 MiB either works or states the limit in its error and description.

**Exit gate:** all tests and the scale gate pass; a one-run-per-cell smoke of the Phase 1 matrix is all correct and uses no more calls per task than Phase 1.

### Phase 3: prove it

Lanes L-O run in parallel; 3.5 follows them.

- [x] **3.1 (lane L) Property suite.** L. Done in `src/test/properties/` (fast-check, seeded); runs with `bun test`.
  - Files: new `src/test/properties/*`, `package.json` (fast-check as a dev dependency).
  - Accept: one generator of adversarial documents (LF, CRLF, lone `\r`, BOM, no final newline, front matter, nested lists, tilde and long fences, setext, tables, unicode). For every mutating operation, with a fixed seed: bytes outside the reported range are identical; undo restores the exact bytes; the footer range matches the actual change; line, range and section operations equal a plain-string model of 150 lines or less. Runs under 60 s in CI. Every failure it finds is fixed, with a regression test, before the gate.
- [x] **3.2 (lane M) Test the artifact that ships.** `src/test/node/golden.mjs` (`bun run test:node`) drives `dist/index.js` under node; `scripts/eval/pack-check.mjs` (`bun run pack:check`) checks the tarball and starts it without `node_modules`. Both run in CI and in `release.yml`.
- [x] **3.3 (lane N) Round-trip corpus.** S. Done with our own files, so no licence question; `src/test/corpus.test.ts`.
  - Files: new `src/test/corpus/` (10-15 permissively licensed files, about 300 KB).
  - Accept: open then save is byte-identical for every file; every read-only operation leaves the bytes unchanged.
- [x] **3.4 (lane O) One line classifier and one coordinate validator.** M
  - Files: `src/tiptap/literal.ts`, `src/tiptap/lists.ts`, `src/tiptap/client.ts`, `src/tools/data.ts`, `src/tools/navigate.ts`, `src/tools/structure.ts`.
  - Accept: the list-item pattern is defined once (today five times); every line or range entry point goes through one validator; a hand-written table of about 100 line-context cases passes. Derived text and headings are cached per immutable document only if this work already touches that code.
- [ ] **3.5 Re-run the full matrix against the packed tarball.** S, plus model spend. The matrix above ran on 2.3.0; 2.4.0 and 2.5.0 changed the instructions.
  - Accept: three runs per cell, all graded correct or explained; cost and calls are no worse than Phase 1 on every large-file task.

**Exit gate:** property suite, node suite, corpus and scale gate are required CI checks and pass; no known data-damage bug is open; the matrix result is recorded.

### Phase 4: docs and release hardening

- [x] **4.2 Rewrite `CLAUDE.md`.** Done. Still open from it: delete `HANDOFF.md` once no task is open.
- [ ] **4.3 Package metadata, remainder.** S
  - Files: `package.json`, `src/utils/logger.ts`, header comments in `src/tools/*.ts`. Do not hand-edit `CHANGELOG.md`; semantic-release owns it.
  - Accept: the `module` field is removed; runtime dependencies are zero because the bundle is self-contained; `--version` and `--help` work.
- [x] **4.4 Harden the release workflow.** It still publishes with semantic-release on push to `main`, after a frozen install, all checks, build, smoke, the node suite and the tarball check.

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
- MCP registry listing (Phase 5).

## Unverified observations

Seen in earlier transcripts, not re-checked: Sonnet ops-undo runs cost about $0.064 for 3-4 turns, well above the other operation tasks; cause unknown.
