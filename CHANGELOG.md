# [2.7.0](https://github.com/dseeker/mcp-tiptap-editor/compare/v2.6.0...v2.7.0) (2026-12-25)


### Bug Fixes

* keep bulk previews, rename receipts and link listings truthful ([4e9b265](https://github.com/dseeker/mcp-tiptap-editor/commit/4e9b265252dbdd081eae2de307c4f68afa00b9b1))
* keep guessed names and retry hints from changing more than meant ([a1b3b78](https://github.com/dseeker/mcp-tiptap-editor/commit/a1b3b787e40846aa301329730a19131595c899a8))
* keep haiku on the server for large edits, and make always-load opt-in ([6e19125](https://github.com/dseeker/mcp-tiptap-editor/commit/6e19125865a46389f8d8c95afca4a3ef16d17cb0))
* name the text param of list_toggle_task in the cheat sheet ([fbe0c29](https://github.com/dseeker/mcp-tiptap-editor/commit/fbe0c292db4d620bd285c98f691acbee80695847))
* say that find_text takes no within ([3b021a2](https://github.com/dseeker/mcp-tiptap-editor/commit/3b021a21e3aa91e3b4f8506576bb786f327db396))
* say when a result's document is not on disk ([872b29c](https://github.com/dseeker/mcp-tiptap-editor/commit/872b29c676c08f9c8de9da98bd5142d60e5d059c))
* take unambiguous guessed names and give the exact call for the rest ([9c69a75](https://github.com/dseeker/mcp-tiptap-editor/commit/9c69a7525795d07257622a947ffefc0dc414f5f8))
* warn about every document that no file holds, with a safe save call ([9625407](https://github.com/dseeker/mcp-tiptap-editor/commit/96254078648885d9de6468be522f35f541f157a4))


### Features

* load execute_sequence up front with a cheat sheet of common operations ([c23bde2](https://github.com/dseeker/mcp-tiptap-editor/commit/c23bde2fea522375dc772ea783a1f5f7445bbdbd))
* make receipts answer the verify question ([157564a](https://github.com/dseeker/mcp-tiptap-editor/commit/157564aa96db88fc431edc2049a5e03d8025076c))
* place a new table of contents by anchor and check internal links ([0973490](https://github.com/dseeker/mcp-tiptap-editor/commit/0973490cfd9042cec9029e4f062ccf10522025b0))


### Performance Improvements

* group a long link listing by target ([d54e342](https://github.com/dseeker/mcp-tiptap-editor/commit/d54e3422ca96801fcefa18a582d304db2070d0cd))
* say that files open themselves and name a failing step's params ([7bfd82e](https://github.com/dseeker/mcp-tiptap-editor/commit/7bfd82e087aab50bddfcfb8ec7fa8fe00df452cf))
* say that relative paths are fine ([b57cddf](https://github.com/dseeker/mcp-tiptap-editor/commit/b57cddf21f97fb30e352ca61137e3ed706e97ffa))
* shorten instructions, tool descriptions and param descriptions ([f3420e5](https://github.com/dseeker/mcp-tiptap-editor/commit/f3420e59a28321c21fc24978ec3062670a764578))
* tell models that no read is needed before a table or TOC edit ([16c331d](https://github.com/dseeker/mcp-tiptap-editor/commit/16c331da228f2403c8fc4350b21423b335579943))

# [2.6.0](https://github.com/dseeker/mcp-tiptap-editor/compare/v2.5.0...v2.6.0) (2026-12-24)


### Bug Fixes

* answer --version and --help instead of starting a server ([dcac17e](https://github.com/dseeker/mcp-tiptap-editor/commit/dcac17e1e1a6b48342f25d34f2a3045363eff607))
* check the move and copy receipt in linear time ([52ba9b5](https://github.com/dseeker/mcp-tiptap-editor/commit/52ba9b53b3164cf137adfebffb1ae5dd009ef9c7))
* report every failed call in one format, schema errors included ([486bd7c](https://github.com/dseeker/mcp-tiptap-editor/commit/486bd7cf819b8275680abb69f42873c3388190df))


### Features

* say when a quote misses only on whitespace or quote characters ([561131d](https://github.com/dseeker/mcp-tiptap-editor/commit/561131dc1939d02ca58dae045b94554a2d897576))
* show what each edit changed and receipt moves, copies and splits ([4e6b8e1](https://github.com/dseeker/mcp-tiptap-editor/commit/4e6b8e143fb45337aea1f8dfcec78ec1f0adff26))

# [2.5.0](https://github.com/dseeker/mcp-tiptap-editor/compare/v2.4.0...v2.5.0) (2026-12-24)


### Features

* format text by heading and block number, without reading it first ([d87e53b](https://github.com/dseeker/mcp-tiptap-editor/commit/d87e53ba85336b3a5ceaa1c59fa4de475d97f735))
* merge the clipboard and format instructions and record the verification runs ([e6b677f](https://github.com/dseeker/mcp-tiptap-editor/commit/e6b677f04f3ac4920a471db518e0243bb2b96068))
* place cut or copied text in one call, and split into files ([12183d9](https://github.com/dseeker/mcp-tiptap-editor/commit/12183d9d0f25c5b5262fdfd8eac4a05e39fdbf49))

# [2.4.0](https://github.com/dseeker/mcp-tiptap-editor/compare/v2.3.0...v2.4.0) (2026-12-24)


### Bug Fixes

* keep list items with line separators and write many changed runs as one step ([a55366f](https://github.com/dseeker/mcp-tiptap-editor/commit/a55366f83e00bdd1889276a73aade8ef42ef9da9))
* one list item pattern and one line-coordinate validator ([f4ea47b](https://github.com/dseeker/mcp-tiptap-editor/commit/f4ea47ba219a4aed2454b4fdc8ab374b002f8b7c))
* stop section.move reading as nesting and take navigate.get_block by line ([79fab28](https://github.com/dseeker/mcp-tiptap-editor/commit/79fab2876239f279dd0fc80e00a0f3aecbaed01c))
* use or report values that were silently ignored ([7c13997](https://github.com/dseeker/mcp-tiptap-editor/commit/7c1399797c483b431976a3a1274fbbb2de2741c1))
* word server instructions so small models use the tools ([2fe6bc4](https://github.com/dseeker/mcp-tiptap-editor/commit/2fe6bc45aa7526fed3d3764529c143d128952efd))


### Features

* declare the execute_sequence tool param as an enum ([4e829f0](https://github.com/dseeker/mcp-tiptap-editor/commit/4e829f08f453249cddc7b17516f1e2f2f237cef9))
* name list items by text and get small models to use more tools ([f390d04](https://github.com/dseeker/mcp-tiptap-editor/commit/f390d045cd0055c75813a1c2b1f07cfc680a06dd))


### Performance Improvements

* keep only the changed lines in undo history ([4097a36](https://github.com/dseeker/mcp-tiptap-editor/commit/4097a3636f5fc12c9f80048152a6335fdfa89905))

# [2.3.0](https://github.com/dseeker/mcp-tiptap-editor/compare/v2.2.0...v2.3.0) (2026-12-23)


### Bug Fixes

* stop hashing the whole document on every call ([78c7b7f](https://github.com/dseeker/mcp-tiptap-editor/commit/78c7b7ff6b91b8c1bebd66aebf1430c7b738700f))
* treat spellings of one file as one document and tighten listing notes ([d58aa78](https://github.com/dseeker/mcp-tiptap-editor/commit/d58aa783bc03be8e4f4e3f6b2371dc57d82dd32c))


### Features

* bound listing results and show outline hashes only on request ([dfb7e11](https://github.com/dseeker/mcp-tiptap-editor/commit/dfb7e11dacbaf61f0922619aebb88a6c8a1990db))
* move and copy across files in one call ([ed7f8b9](https://github.com/dseeker/mcp-tiptap-editor/commit/ed7f8b9ee12682296d6b99c37c790f190f0284b3))
* one heading resolver, TOC levels and candidate lists ([e918b5e](https://github.com/dseeker/mcp-tiptap-editor/commit/e918b5ea87bf2eb2c2df80da90769e810b929248))

# [2.2.0](https://github.com/dseeker/mcp-tiptap-editor/compare/v2.1.1...v2.2.0) (2026-12-23)


### Bug Fixes

* refuse ignored params and keep paths bound to the right file ([e097ed1](https://github.com/dseeker/mcp-tiptap-editor/commit/e097ed1692b76bac78b224b11b4ea9de4845176c))
* reject parameters an operation does not use ([485fac7](https://github.com/dseeker/mcp-tiptap-editor/commit/485fac79c9aa17312b4291b4b48fdc8144674567))


### Features

* describe the server as editing by reference ([68e70bd](https://github.com/dseeker/mcp-tiptap-editor/commit/68e70bd49a3275e5031f3dd1c1b41e9aa7239538))
* make edit results self-verifying ([c9d457e](https://github.com/dseeker/mcp-tiptap-editor/commit/c9d457ef66d033fd5660f08e6cc8be54114813e0))
* open files by path on first use and drop the save step ([1c0bbc2](https://github.com/dseeker/mcp-tiptap-editor/commit/1c0bbc2976c695af01c1ffb58b2f575b0426ed9e))

## [2.1.1](https://github.com/dseeker/mcp-tiptap-editor/compare/v2.1.0...v2.1.1) (2026-12-23)


### Bug Fixes

* honest expect errors in sequences, no duplicate slots in list_files ([44ba0fb](https://github.com/dseeker/mcp-tiptap-editor/commit/44ba0fba96c25abe830ee3c252a9bf049953c47a))
* reusable listed paths, safer expect errors, revision in reads, case-exact replace ([808518b](https://github.com/dseeker/mcp-tiptap-editor/commit/808518b72f1954429c449fa97934580da259c11d))

# [2.1.0](https://github.com/dseeker/mcp-tiptap-editor/compare/v2.0.0...v2.1.0) (2026-12-23)


### Bug Fixes

* add scale gate, batch large patches, fix README defects ([b5f2e6d](https://github.com/dseeker/mcp-tiptap-editor/commit/b5f2e6df9ce32989805325d3fb5377d0f5b8cd6a))
* confine saves to allowed extensions and write atomically ([6fd3681](https://github.com/dseeker/mcp-tiptap-editor/commit/6fd3681266fb432025841052c0ac2d3d187844b5))
* **data:** keep bytes outside the requested list and table edits ([28c443d](https://github.com/dseeker/mcp-tiptap-editor/commit/28c443da1fad1919e69dfb75377dbb1a48edd0ac))
* drop unused deps and .env loading; stderr-only logger ([b5b97ea](https://github.com/dseeker/mcp-tiptap-editor/commit/b5b97ea3f0b6f9b7f609968f5095f1f50872d6cb))
* **engine:** no-op edits, footer range, get_changes, bulk, multi-line find, expand_selection, replace_all speed ([f79a29d](https://github.com/dseeker/mcp-tiptap-editor/commit/f79a29d101593e6fdb06c5832b9f58091b39e881))
* **format:** keep code and literal blocks intact in formatting, lists, whitespace, validate and extract ([6f97e3e](https://github.com/dseeker/mcp-tiptap-editor/commit/6f97e3e53d8a88c7b31b39def1542d44ba10d332))
* fuzz findings ([5a41f0a](https://github.com/dseeker/mcp-tiptap-editor/commit/5a41f0ad496e879ffcae8ea6f9414740b2c67583))
* **headings:** parse indented/CRLF headings, safe block matching and moves, TOC slugs ([1a98a03](https://github.com/dseeker/mcp-tiptap-editor/commit/1a98a03941202729c0762767d4ef8ea390b70355))
* integrate audit fix branches ([dba0c79](https://github.com/dseeker/mcp-tiptap-editor/commit/dba0c797288eef63e0e26c7aa71a4544ebf34016))
* **io:** protect files on load/save/patch, accept file names as ids, stop truncating logs ([a826279](https://github.com/dseeker/mcp-tiptap-editor/commit/a8262799475171233c6f16db971ca65dca5a54c7))
* keep final newline on section move/duplicate; feat: document.list_files, default documentId, path hints ([56d79c9](https://github.com/dseeker/mcp-tiptap-editor/commit/56d79c986827e2e4b3eb3733e542c26c8bbf27ee))
* **lines:** bounds-check line ranges and rewrite lines in place ([312de36](https://github.com/dseeker/mcp-tiptap-editor/commit/312de3653a79f24721595a520bac2a3d765816f4))
* literal block detection and CRLF handling in lists, data, links and generated lines ([3479c38](https://github.com/dseeker/mcp-tiptap-editor/commit/3479c382b3bcc8b2afe1aedf11171c9f0f4fd8bd))
* markdown-marker styles, one-transaction bulk ops, perf hot spots ([ddea7ad](https://github.com/dseeker/mcp-tiptap-editor/commit/ddea7ad7d770459f4d326de2b7f90b7d70652c89))
* one line model, safe range edits and moves, footer range, edit result echo ([5ef3a0d](https://github.com/dseeker/mcp-tiptap-editor/commit/5ef3a0dd9bb7a2261b92b560ac3d6b0a81dd2ec8))
* one undo step per tool call, emoji column split, comment/front-matter headings ([fbc0b7c](https://github.com/dseeker/mcp-tiptap-editor/commit/fbc0b7c2b725ea9c326c81add9c40c7df98af35b))
* preserve whitespace on load/save; feat: data tool for tables and lists ([7e53f4c](https://github.com/dseeker/mcp-tiptap-editor/commit/7e53f4c17b7f222da74efbecfc833caff4290698))
* rewrite many lines in one step; keep dedupe undoable ([98c91e2](https://github.com/dseeker/mcp-tiptap-editor/commit/98c91e23809b142649a5f9450641ee7785aa25e2))
* **section:** keep blank lines, anchors and reported ranges intact across section edits ([dbf97e9](https://github.com/dseeker/mcp-tiptap-editor/commit/dbf97e9d2e970f07e100adaff6c3694583d3b4d6))
* **sequence:** full rollback, per-step param validation, data tool, mapped coords ([5db26db](https://github.com/dseeker/mcp-tiptap-editor/commit/5db26db7d88b690826f6685ed2883d1a0c1b8911))
* serialize tool calls and close auto-save data-loss gaps ([f958633](https://github.com/dseeker/mcp-tiptap-editor/commit/f9586332b7c5273c57d408206995cc17fe978617))
* **text:** keep newlines, original match offsets and unicode in text ranges and transforms ([e90d56a](https://github.com/dseeker/mcp-tiptap-editor/commit/e90d56a838663ad1fdb88e2fff2aa1f8f8a82f47))


### Features

* auto-save file-bound documents (TIPTAP_AUTOSAVE=off opts out) ([4dfb524](https://github.com/dseeker/mcp-tiptap-editor/commit/4dfb524e5e72859df4e1e9798f365eaf6281379b))
* MCP resources and fail-closed elicitation for large bulk commits ([15b08ec](https://github.com/dseeker/mcp-tiptap-editor/commit/15b08ec76303b9bdb4943e8ac6041eba44706a47))
* require Node 22; safer editing after the audit fixes ([27b58d8](https://github.com/dseeker/mcp-tiptap-editor/commit/27b58d8035e9a65d48803f296e59a5af5f776a90))
* section.rename, unified-diff apply_patch, validate autofix, navigate.select ([8498f03](https://github.com/dseeker/mcp-tiptap-editor/commit/8498f035eb3fbaa04e00dd5e58b56a26ed3412d1))
* setext headings, one-step history.revert, cross-document revision snapshots ([70183f5](https://github.com/dseeker/mcp-tiptap-editor/commit/70183f54352eea5c20c79aabc58ffe415460dcd8))
* token benchmark, tool docstring review fixes ([0d0c26d](https://github.com/dseeker/mcp-tiptap-editor/commit/0d0c26d877f580c5d4b2719df563bd5acc8ed34a))
* token-saving edits, section/bulk tools, safety fixes, fastmcp 3 ([d945371](https://github.com/dseeker/mcp-tiptap-editor/commit/d945371639d3ecd99c15df17299867c8dfb0602c))


### Performance Improvements

* trim tools/list to 19.4k chars, add measure script, drop structured output ([cfbb23e](https://github.com/dseeker/mcp-tiptap-editor/commit/cfbb23e2281276a3d45672317fda944186b2c883))

# [2.0.0](https://github.com/dseeker/mcp-tiptap-editor/compare/v1.0.1...v2.0.0) (2025-10-12)


* feat!: Major version 2.0.0 with grouped tool architecture ([b4216a9](https://github.com/dseeker/mcp-tiptap-editor/commit/b4216a93c27fcfe461b8083f1130019467d5e0e1))


### BREAKING CHANGES

* Completely restructured MCP tool API from 65+ flat tools to 9 grouped modules. All tool invocations now require 'tool' and 'operation' parameters. For example, the previous 'insert_text' tool is now called as {tool: 'edit', operation: 'insert_text', ...}. This affects all MCP client implementations and requires updating integration code.

## [1.0.1](https://github.com/dseeker/mcp-tiptap-editor/compare/v1.0.0...v1.0.1) (2025-10-11)


### Bug Fixes

* Add Bun setup and build step to release workflow ([d74b7e2](https://github.com/dseeker/mcp-tiptap-editor/commit/d74b7e244b5b51a349c6f4b37e6604ba259a1ad6))

# 1.0.0 (2025-10-11)


### Bug Fixes

* Add new validation and schema dependencies ([22f24ca](https://github.com/dseeker/mcp-tiptap-editor/commit/22f24ca1a9c5e23bcecf3743b3c007c626a2220a))
* Add retry logic to dependency installation in CI ([8f72a1b](https://github.com/dseeker/mcp-tiptap-editor/commit/8f72a1b03da35acaee5715d0d86e0a76e8b1b239))
* Add test document and update test file paths ([9fa8b0a](https://github.com/dseeker/mcp-tiptap-editor/commit/9fa8b0ae8496721964d1edb519e959e4f24213d7))
* indentation in release workflow steps ([320fe6f](https://github.com/dseeker/mcp-tiptap-editor/commit/320fe6fc96ba8d13d1ddb6f078bda7660be50138))
* Refactor tests to use TipTapClient and improve line-column mapping ([d7d0e42](https://github.com/dseeker/mcp-tiptap-editor/commit/d7d0e4203af11d6657428b9509fdf5dea4944bf0))
* Remove npm cache from Node setup in release workflow ([face41a](https://github.com/dseeker/mcp-tiptap-editor/commit/face41a97feb1ce89230edc6fdf68c55e4b6811e))
* Update repository URLs in package.json ([cc92649](https://github.com/dseeker/mcp-tiptap-editor/commit/cc92649b03ce12fd5e5974c6b2ba42d2f2901be5))
