#!/usr/bin/env node
import { FastMCP } from 'fastmcp';
import { registerTools } from './tools/index.js';
import { registerPrompts } from './prompts.js';
import { registerResources } from './resources.js';
import { enableElicitation } from './elicitation.js';
import packageJson from '../package.json' assert { type: 'json' };

const server = new FastMCP({
  name: 'tiptap-editor',
  version: packageJson.version as `${number}.${number}.${number}`
});

registerTools(server);
registerPrompts(server);
registerResources(server);
enableElicitation(server);

server.start({
  transportType: 'stdio'
});
