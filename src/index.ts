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
    ? 'no auto-save: call save_to_file'
    : 'edits are saved; do not re-read';

// Clients with tool search load only tool names and this text at session start, so it decides whether
// the tools are used at all. "Before you read ..." is what makes haiku use them: re-measure with
// scripts/eval/rc (default arm, --variant v230 is the earlier text) before rewording it. The
// "A -> tool" lines matter too: without them haiku more often took its own tools on large edits.
const instructions = `Edit existing .md and .txt files by reference, without sending their text.
Before you read, script or edit such a file to rename a heading, move, copy, duplicate, delete or reorder a section or passage, replace a word inside one section, make several edits, or change a table, list or table of contents, load these tools with ToolSearch and use them. Do not start with Read, grep, sed or python.
If the request names the heading, edit straight away: no outline first.
rename, move, copy, delete a section, also into a new file; join/split -> section
quote, capitals, numbered list -> format
copy/move text that is no section, to one or many places -> clipboard
table, list, task -> data
table of contents -> structure
word in one section -> edit
several edits -> one execute_sequence
documentId is the file path; ${saving}.
Never retype text a file has. Not for drafting or rewording: write new files and prose with your own tools. One-line fix or added line: built-in edit.`;

const usage = `mcp-tiptap-editor ${packageJson.version}
MCP server (STDIO) for editing markdown and text files by reference. An MCP client starts it; see
${packageJson.homepage}

Options:
  --version  print the version and exit
  --help     print this text and exit

Environment:
  TIPTAP_AUTOSAVE            off: write only on save_to_file
  TIPTAP_ALWAYS_LOAD         on: load execute_sequence at session start
  TIPTAP_ALLOWED_ROOTS       directories to read and write (default: the working directory)
  TIPTAP_ALLOWED_EXTENSIONS  further writable extensions
`;

function serve(): void {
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
}

// the only writes to stdout besides JSON-RPC: the server is not started
const flag = process.argv[2];
if (flag === '--version') process.stdout.write(`${packageJson.version}\n`);
else if (flag === '--help') process.stdout.write(usage);
else serve();
