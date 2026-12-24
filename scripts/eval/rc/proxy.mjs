// node proxy.mjs <server.js> <patch.json>  -> stdio proxy that rewrites what the client sees at start:
// {instructions?: string, alwaysLoad?: string[], describe?: {tool: description}, rename?: {tool: name}}
import fs from 'node:fs';
import { spawn } from 'node:child_process';

const [server, patchFile] = process.argv.slice(2);
const patch = JSON.parse(fs.readFileSync(patchFile, 'utf8'));
const original = Object.fromEntries(Object.entries(patch.rename ?? {}).map(([from, to]) => [to, from]));
const child = spawn('node', [server], { stdio: ['pipe', 'pipe', 'inherit'] });

function lines(stream, edit, target) {
  let buffer = '';
  stream.setEncoding('utf8').on('data', (chunk) => {
    buffer += chunk;
    const parts = buffer.split('\n');
    buffer = parts.pop();
    for (const line of parts) if (line.trim()) target.write(`${JSON.stringify(edit(JSON.parse(line)))}\n`);
  });
}

lines(process.stdin, (m) => {
  if (m.method === 'tools/call') m.params.name = original[m.params.name] ?? m.params.name;
  return m;
}, child.stdin);
lines(child.stdout, (m) => {
  if (m.result?.serverInfo && patch.instructions !== undefined) m.result.instructions = patch.instructions;
  for (const t of Array.isArray(m.result?.tools) ? m.result.tools : []) {
    if (patch.alwaysLoad?.includes(t.name)) t._meta = { ...t._meta, 'anthropic/alwaysLoad': true };
    t.description = patch.describe?.[t.name] ?? t.description;
    t.name = patch.rename?.[t.name] ?? t.name;
  }
  return m;
}, process.stdout);
process.stdin.on('end', () => child.stdin.end());
child.on('exit', (code) => process.exit(code ?? 0));
