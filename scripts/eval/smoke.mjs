// Smoke test: spawn the built server over STDIO, initialize, list tools.
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { StdioClientTransport } from '@modelcontextprotocol/sdk/client/stdio.js';

const entry = process.argv[2] ?? 'dist/index.js';
const started = performance.now();
const client = new Client({ name: 'smoke', version: '0.0.0' });
await client.connect(new StdioClientTransport({ command: 'node', args: [entry] }));
const { tools } = await client.listTools();
const ms = Math.round(performance.now() - started);
await client.close();

if (tools.length === 0) {
  console.error('smoke: no tools listed');
  process.exit(1);
}
console.log(`smoke ok: ${tools.length} tools, initialize+list in ${ms}ms`);
