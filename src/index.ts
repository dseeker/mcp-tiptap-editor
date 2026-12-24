#!/usr/bin/env node
import { FastMCP } from 'fastmcp';
import { registerTools } from './tools/index.js';
import { registerPrompts } from './prompts.js';
import { registerResources } from './resources.js';
import { enableElicitation } from './elicitation.js';
import packageJson from '../package.json' assert { type: 'json' };

// mirrors document.ts: with auto-save off the caller has to save
const saving =
  process.env.TIPTAP_AUTOSAVE?.trim().toLowerCase() === 'off'
    ? 'auto-save is off: call save_to_file to keep edits'
    : 'successful edits are saved';

// Clients with tool search load only tool names and this text at session start, so it decides whether
// the tools are used at all. "Before you read ..." is what makes haiku use them: re-measure with
// scripts/eval/rc (default arm, --variant v230 is the earlier text) before rewording it.
const instructions = `Edit existing .md and .txt files by reference, without sending their text.
Before you read, script or edit such a file to move, copy, duplicate, delete, rename or reorder a section, or to change a table, task list or table of contents, load these tools with ToolSearch and use them. Do not start with Read, grep, sed or python: one call here works from the heading text alone.
If the request names the heading, call section straight away: no load_from_file, no outline first.
move/copy/delete/rename a section, also into another file -> section
table row, table sort, task list item -> data
table of contents, link check -> structure
replace a word across a large file or in one section -> edit
several edits -> execute_sequence
documentId is the file path; it opens on first use, ${saving}. The result shows what changed; do not re-read to verify.
Not for drafting: write new files and prose with your own tools. For a one-line fix, use your built-in edit.`;

const server = new FastMCP({
  name: 'tiptap-editor',
  instructions,
  version: packageJson.version as `${number}.${number}.${number}`
});

registerTools(server);
registerPrompts(server);
registerResources(server);
enableElicitation(server);

server.start({
  transportType: 'stdio'
});
