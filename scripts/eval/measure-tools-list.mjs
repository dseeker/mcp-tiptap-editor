import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { StdioClientTransport } from '@modelcontextprotocol/sdk/client/stdio.js';

const client = new Client({ name: 'measure', version: '1.0.0' });
await client.connect(new StdioClientTransport({ command: 'node', args: ['dist/index.js'] }));
const result = await client.listTools();
const sizes = result.tools
  .map((t) => [t.name, JSON.stringify(t).length])
  .sort((a, b) => b[1] - a[1]);
console.log(`tools: ${result.tools.length}`);
console.log(`total: ${JSON.stringify(result).length}`);
for (const [name, size] of sizes) console.log(`${String(size).padStart(6)}  ${name}`);
await client.close();
