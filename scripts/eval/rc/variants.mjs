// What the client sees or has configured, varied one lever at a time on the default arm (--variant NAME).
//   patch: rewritten by proxy.mjs (what the package could ship)
//   key: name of the server in the config; config: extra fields of its entry; env: client environment
//   files: written to the working directory; project settings and skills are then switched on
// server instructions of 2.3.0, the starting point of every variant below that does not replace them
const V230 = `Edit existing markdown and text files by reference: move, copy, cut, delete, rename or transform text already in a file by sending a heading path, quoted anchor or line range, never the text itself.
Not for drafting: write new files and long new passages with your own file tools. For a one-line fix in a small file, your built-in edit takes fewer calls.
Search here for: move/duplicate/delete/rename section, copy section to another file, sort table, table row, task list, table of contents, replace across a large file.
Use the file path as documentId; it opens on first use. Successful edits are saved, so do not call save_to_file.
If the request names the heading or text, edit directly. Otherwise use navigate outline, then document read with heading.
The result shows what changed; do not re-read to verify. Put several edits in one execute_sequence.`;
const TRIGGER = `Before you read, script or edit a .md or .txt file to move, copy, duplicate, delete, rename or reorder a section, or to change a table, task list or table of contents, load these tools with ToolSearch and use them. Do not start with Read, grep, sed or python: one call here does the whole job from the heading text alone.`;
const MAP = `move/copy/duplicate/delete/rename a section, also into another file -> section
table row, table sort, task list item -> data
table of contents, link check -> structure
replace a word across a large file, or within one section -> edit
several edits -> execute_sequence`;
const REST = `documentId is the file path; it opens on first use and successful edits are saved. The result shows what changed; do not re-read to verify.
Not for drafting: write new files and new prose with your own tools. For a one-line fix, use your built-in edit.`;
const EXAMPLE = `Example: section {"operation":"move","documentId":"/abs/notes.md","path":"Setup","before":"Usage"}`;

const SNIPPET = `When a task moves, copies, duplicates, deletes or renames a section of a markdown or text file, or changes a table, task list or table of contents in one, use the KEY MCP tools (load them with ToolSearch: section, data, structure, edit) instead of Read, sed or python. Use the built-in Edit for one-line fixes and Write for new text.
`;
const skill = (key) => `---
name: edit-by-reference
description: Move, copy, duplicate, delete, rename or reorder sections of a markdown or text file, edit its tables and task lists, build its table of contents, or replace a word across it. Use before reading or scripting the file. Not for one-line fixes or for writing new text.
---

Use the ${key} MCP tools instead of Read, sed or python. Load them first:
ToolSearch {"query":"select:mcp__${key}__section,mcp__${key}__data,mcp__${key}__structure,mcp__${key}__edit"}

${MAP}

${REST}
${EXAMPLE}
`;

// replace: 'all' | 'section' | '' (which word replacements it claims); sequence: one worked step
function second({ replace = 'section', sequence = true } = {}) {
  const word = { all: 'replace a word in one section or everywhere', section: 'replace a word inside one section' }[replace];
  const several = sequence
    ? 'several edits in one file -> one execute_sequence: [{"tool":"section","operation":"rename","params":{"path":"Old","newTitle":"New"}},...]'
    : 'several edits in one file -> execute_sequence';
  return `Edit existing .md and .txt files by reference, without sending their text.
Before you read, script or edit such a file to rename a heading, move, copy, duplicate, delete or reorder a section, ${word ? `${word}, ` : ''}make several edits, or change a table, list or table of contents, load these tools with ToolSearch and use them. Do not start with Read, grep, sed or python: these work from the heading or text alone.
rename a heading, move/copy/delete a section -> section
table row, table sort, list item, task -> data
table of contents, link check -> structure${word ? `\n${word} -> edit` : ''}
${several}
documentId is the file path; it opens on first use, successful edits are saved. The result shows what changed; do not re-read to verify.
Not for drafting: write new files and prose with your own tools. For a one-line fix, use your built-in edit.`;
}

const third = (several, word, own = 'For a one-line fix, use your built-in edit.') => `Edit existing .md and .txt files by reference, without sending their text.
Before you read, script or edit such a file to rename a heading, move, copy, duplicate, delete or reorder a section, replace a word inside one section, make several edits, or change a table, list or table of contents, load these tools with ToolSearch and use them. Do not start with Read, grep, sed or python.
If the request names the heading or text, make the edit straight away: no load_from_file, outline, read or preview first. A name that does not match changes nothing.
rename a heading, move/copy/delete a section -> section
table row, table sort, list item, task -> data
table of contents, link check -> structure
replace a word inside one section -> edit${word}
several edits -> ${several}
documentId is the file path; successful edits are saved. The result shows what changed; do not re-read to verify.
Not for drafting: write new files and prose with your own tools. ${own}`;

export const VARIANTS = {
  current: {},
  // the shipped server under the name the README configures
  textrefs: { key: 'text-refs' },
  v230: { patch: { instructions: V230 } },
  trigger: { patch: { instructions: `${TRIGGER}\n${REST}` } },
  map: { patch: { instructions: `${TRIGGER}\n${MAP}\n${REST}` } },
  direct: { patch: { instructions: `Edit existing .md and .txt files by reference, without sending their text.
Before you read, script or edit such a file to move, copy, duplicate, delete, rename or reorder a section, or to change a table, task list or table of contents, load these tools with ToolSearch and use them. Do not start with Read, grep, sed or python: one call here works from the heading text alone.
If the request names the heading, call section straight away: no load_from_file, no outline first.
${MAP}
${REST}` } },
  example: { patch: { instructions: `${TRIGGER}\n${MAP}\n${REST}\n${EXAMPLE}` } },
  load1: { patch: { instructions: V230, alwaysLoad: ['section'] } },
  load2: { patch: { instructions: V230, alwaysLoad: ['section', 'data'] } },
  load3: { patch: { instructions: V230, alwaysLoad: ['section', 'data', 'edit'] } },
  'load1-map': { patch: { instructions: `${TRIGGER}\n${MAP}\n${REST}`, alwaysLoad: ['section'] } },
  'load2-map': { patch: { instructions: `${TRIGGER}\n${MAP}\n${REST}`, alwaysLoad: ['section', 'data'] } },
  names: { patch: { instructions: V230, rename: { section: 'move_copy_rename_section', data: 'edit_table_or_list', structure: 'table_of_contents_and_links' } } },
  key: { key: 'markdown-edit', patch: { instructions: V230 } },
  'user-load': { patch: { instructions: V230 }, config: { alwaysLoad: true } },
  'user-nosearch': { patch: { instructions: V230 }, env: { ENABLE_TOOL_SEARCH: 'false' } },
  claudemd: { patch: { instructions: V230 }, files: () => ({ 'CLAUDE.md': SNIPPET.replace('KEY', 'tiptap') }) },
  agentsmd: { patch: { instructions: V230 }, files: () => ({ 'AGENTS.md': SNIPPET.replace('KEY', 'tiptap') }) },
  skill: { patch: { instructions: V230 }, files: () => ({ '.claude/skills/edit-by-reference/SKILL.md': skill('tiptap') }) },
  // which sentence of the trigger carries the effect
  'trigger-noavoid': { patch: { instructions: `${TRIGGER.split(' Do not start')[0]}\n${REST}` } },
  'trigger-nosearch': { patch: { instructions: `${TRIGGER.replace('load these tools with ToolSearch and use them', 'use these tools')}\n${REST}` } },
  'trigger-only-avoid': { patch: { instructions: `To move, copy, duplicate, delete, rename or reorder a section of a .md or .txt file, or to change a table, task list or table of contents: do not start with Read, grep, sed or python. One call here does the whole job from the heading text alone.\n${REST}` } },
  // the same words through the other channels, and under the server name the README uses
  'claudemd-trigger': { patch: { instructions: V230 }, files: () => ({ 'CLAUDE.md': TRIGGER.replace('these tools', 'the tiptap MCP tools') + '\n' }) },
  'skill-trigger': { patch: { instructions: V230 }, files: () => ({ '.claude/skills/edit-by-reference/SKILL.md': skill('tiptap').replace(/description: .*/, `description: Before you read, script or edit a .md or .txt file to move, copy, duplicate, delete, rename or reorder a section, or to change a table, task list or table of contents, use this skill. Do not start with Read, grep, sed or python.`) }) },
  'map-textrefs': { key: 'text-refs', patch: { instructions: `${TRIGGER}\n${MAP}\n${REST}` } },
  // second iteration: heading rename, several edits and replace across a file named in the trigger
  verbs: { patch: { instructions: second({ replace: 'all', sequence: false }) } },
  'verbs-seq': { patch: { instructions: second({ replace: 'all' }) } },
  'verbs-noreplace-seq': { patch: { instructions: second({ replace: '' }) } },
  'verbs-section-seq': { patch: { instructions: second() } },
  'verbs-section': { patch: { instructions: second({ sequence: false }) } },
  // the same with "no outline first" back, which 'verbs' lost
  'now-line': { patch: { instructions: third('one execute_sequence', '', 'For a one-line fix or one added line, use your built-in edit.').replace('names the heading or text, make the edit', 'names the heading, edit').replace('outline, read or preview first', 'outline or preview first') } },
  'now-batch': { patch: { instructions: third('one execute_sequence with all steps, not a call per edit', '', 'For a one-line fix or one added line, use your built-in edit.').replace('names the heading or text, make the edit', 'names the heading, edit').replace('outline, read or preview first. A name that does not match changes nothing.', 'outline or preview first.') } },
  now: { patch: { instructions: third('one execute_sequence', '') } },
  'now-bulk': { patch: { instructions: third('one execute_sequence', ' bulk, within, dryRun:false') } },
  'now-bulk-seq': { patch: { instructions: third('one execute_sequence: [{"tool":"section","operation":"rename","params":{...}},...]', ' bulk, within, dryRun:false') } }
};
