import { afterAll, beforeAll, describe, expect, test } from 'bun:test';
import { resolve } from 'node:path';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { StdioClientTransport } from '@modelcontextprotocol/sdk/client/stdio.js';
import { PROMPTS } from '../prompts.js';
import { documentTool } from '../tools/document.js';
import { editTool } from '../tools/edit.js';
import { navigateTool } from '../tools/navigate.js';
import { searchTool } from '../tools/search.js';
import { sectionTool } from '../tools/section.js';

type Shape = { shape: Record<string, { options?: string[] }> };
const TOOLS: Record<string, Shape> = {
  document: documentTool.inputSchema as unknown as Shape,
  edit: editTool.inputSchema as unknown as Shape,
  navigate: navigateTool.inputSchema as unknown as Shape,
  search: searchTool.inputSchema as unknown as Shape,
  section: sectionTool.inputSchema as unknown as Shape
};

const ROOT = resolve(import.meta.dir, '../..');
const NAMES = ['edit-surgically', 'restructure-document', 'bulk-rename'];
const SAMPLE_VALUES: Record<string, string> = { foo: '', bar: '' };
const SAMPLE = { documentId: 'doc-42', goal: 'fix typo', from: 'foo', to: 'bar' };

describe('prompt definitions', () => {
  test('names and required arguments', () => {
    expect(PROMPTS.map((p) => p.name)).toEqual(NAMES);
    expect(PROMPTS.every((p) => p.arguments.every((a) => a.required))).toBe(true);
    expect(PROMPTS[2].arguments.map((a) => a.name)).toEqual(['documentId', 'from', 'to']);
  });

  test('render is short and mentions the document', () => {
    for (const p of PROMPTS) {
      const text = p.render(SAMPLE);
      expect(text.length).toBeLessThan(900);
      expect(text).toContain('doc-42');
    }
  });
});

describe('prompts reference real tools', () => {
  test('every tool {operation, params} mentioned exists in the tool schema', () => {
    let checked = 0;
    for (const p of PROMPTS) {
      const text = p.render(SAMPLE);
      for (const [, tool, body] of text.matchAll(/\b(\w+) \{([^}]*)\}/g)) {
        if (tool === 'expect') continue;
        const schema = TOOLS[tool];
        expect(schema, `${p.name}: unknown tool ${tool}`).toBeDefined();
        const bare = body.replace(/"[^"]*"/g, '');
        const ops = [...body.matchAll(/"(\w+)"/g)].map((m) => m[1]);
        const params = [...bare.matchAll(/[A-Za-z]\w*/g)]
          .map((m) => m[0])
          .filter((n) => n !== 'true' && n !== 'false');
        for (const param of params) {
          expect(schema.shape[param], `${p.name}: ${tool}.${param}`).toBeDefined();
        }
        const options = schema.shape.operation.options ?? [];
        const named = ops.filter((o) => !Object.hasOwn(SAMPLE_VALUES, o));
        for (const op of named) expect(options, `${p.name}: ${tool}.${op}`).toContain(op);
        checked++;
      }
    }
    expect(checked).toBeGreaterThan(5);
  });
});

describe('prompts over stdio', () => {
  let client: Client;
  beforeAll(async () => {
    const env = Object.fromEntries(
      Object.entries(process.env).filter((e): e is [string, string] => e[1] !== undefined)
    );
    client = new Client({ name: 'prompts-test', version: '1.0.0' });
    await client.connect(
      new StdioClientTransport({ command: 'bun', args: ['run', 'src/index.ts'], cwd: ROOT, env })
    );
  }, 30000);
  afterAll(async () => {
    await client?.close();
  });

  test('advertises prompts capability and lists 3 prompts', async () => {
    expect(client.getServerCapabilities()?.prompts).toBeDefined();
    expect(client.getServerCapabilities()?.tools).toBeDefined();
    const { prompts } = await client.listPrompts();
    expect(prompts.map((p) => p.name).sort()).toEqual([...NAMES].sort());
  });

  test('prompts/get renders documentId', async () => {
    const res = await client.getPrompt({ name: 'edit-surgically', arguments: SAMPLE });
    const first = res.messages[0].content as { text: string };
    expect(first.text).toContain('doc-42');
    expect(first.text).toContain('replace_unique');
  });
});
