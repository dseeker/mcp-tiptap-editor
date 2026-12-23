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
    ? 'Auto-save is off: call save_to_file to keep edits.'
    : 'Successful edits are saved, so do not call save_to_file.';

// Clients with tool search load only tool names and this text at session start
const instructions = `Edit existing markdown and text files by reference: move, copy, cut, delete, rename or transform text already in a file by sending a heading path, quoted anchor or line range, never the text itself.
Not for drafting: write new files and long new passages with your own file tools. For a one-line fix in a small file, your built-in edit takes fewer calls.
Search here for: move/duplicate/delete/rename section, copy section to another file, sort table, table row, task list, table of contents, replace across a large file.
Use the file path as documentId; it opens on first use. ${saving}
If the request names the heading or text, edit directly. Otherwise use navigate outline, then document read with heading.
The result shows what changed; do not re-read to verify. Put several edits in one execute_sequence.`;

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
