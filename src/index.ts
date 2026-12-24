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
    : 'edits are saved';

// Clients with tool search load only tool names and this text at session start, so it decides whether
// the tools are used at all. "Before you read ..." is what makes haiku use them: re-measure with
// scripts/eval/rc (default arm, --variant v230 is the earlier text) before rewording it.
const instructions = `Edit existing .md and .txt files by reference, without sending their text.
Before you read, script or edit such a file to rename a heading, move, copy, duplicate, delete or reorder a section or passage, replace a word inside one section, make several edits, or change a table, list or table of contents, load these tools with ToolSearch and use them. Do not start with Read, grep, sed or python.
If the request names the heading, edit straight away: no outline first.
rename, move, copy, delete a section, also into a new file; join/split files -> section
copy/move text that is no section, to one or many places -> clipboard
quote, capitals -> format
table, list, task -> data
table of contents -> structure
word in one section -> edit
several edits -> one execute_sequence
documentId is the file path; ${saving}; do not re-read to verify.
Never retype text a file has. Not for drafting or rewording: write new files and prose with your own tools. One-line fix or added line: built-in edit.`;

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
