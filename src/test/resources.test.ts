import { afterAll, beforeAll, describe, expect, test } from 'bun:test';
import { resolve } from 'node:path';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { StdioClientTransport } from '@modelcontextprotocol/sdk/client/stdio.js';

const ROOT = resolve(import.meta.dir, '../..');
const DOC = 'notes/my doc, v1.md';
const DOC_URI = `tiptap://doc/${encodeURIComponent(DOC)}`;
const LONG_BODY = 'word '.repeat(2000).trim();
const TEXT = [
  '# Guide',
  'intro',
  '## Set Up',
  'install it',
  '## Use > Run',
  'run it',
  '# Other',
  '## Set Up',
  'other setup',
  '# Long',
  LONG_BODY,
  '# and/or',
  'either',
  '# 100% done',
  'finished',
  '# Café ☕ 日本',
  'unicode body'
].join('\n');

let client: Client;

async function callText(name: string, args: Record<string, unknown>): Promise<string> {
  const result = await client.callTool({ name, arguments: args });
  const text = (result.content as Array<{ text: string }>)[0].text;
  if (result.isError) throw new Error(text);
  return text;
}

async function read(uri: string) {
  const { contents } = await client.readResource({ uri });
  expect(contents).toHaveLength(1);
  return contents[0] as { uri: string; mimeType?: string; text: string };
}

async function readError(uri: string): Promise<string> {
  const error = await client.readResource({ uri }).then(
    () => null,
    (e: Error) => e
  );
  expect(error).not.toBeNull();
  return error!.message;
}

const sectionUri = (path: string) => `${DOC_URI}/section/${encodeURIComponent(path)}`;

beforeAll(async () => {
  const env = Object.fromEntries(
    Object.entries(process.env).filter((e): e is [string, string] => e[1] !== undefined)
  );
  client = new Client({ name: 'resources-test', version: '1.0.0' });
  await client.connect(
    new StdioClientTransport({ command: 'bun', args: ['run', 'src/index.ts'], cwd: ROOT, env })
  );
  await callText('document', { operation: 'create', documentId: DOC, content: TEXT });
  await callText('document', { operation: 'create', documentId: 'other', content: 'one\ntwo' });
}, 30000);

afterAll(async () => {
  await client?.close();
});

describe('resources over stdio', () => {
  test('initialize adds only the resources capability, without subscribe', () => {
    expect(client.getServerCapabilities()).toEqual({
      tools: {},
      prompts: {},
      resources: {},
      logging: {},
      completions: {}
    });
  });

  test('lists the static resource and the templates', async () => {
    const { resources } = await client.listResources();
    expect(resources.map((r) => r.uri)).toEqual(['tiptap://documents']);
    const { resourceTemplates } = await client.listResourceTemplates();
    expect(resourceTemplates.map((t) => t.uriTemplate).sort()).toEqual([
      'tiptap://doc/{documentId}',
      'tiptap://doc/{documentId}/outline',
      'tiptap://doc/{documentId}/section/{path}'
    ]);
  });

  test('documents lists open ids with line counts', async () => {
    const { text } = await read('tiptap://documents');
    expect(text.split('\n').sort()).toEqual([`${DOC}: 17 lines`, 'other: 2 lines']);
  });

  test('doc returns the full text', async () => {
    const doc = await read(DOC_URI);
    expect(doc.mimeType).toBe('text/markdown');
    expect(doc.uri).toBe(DOC_URI);
    expect(doc.text).toBe(TEXT);
  });

  test('doc accepts an unencoded comma in the id', async () => {
    expect((await read('tiptap://doc/notes/my doc, v1.md')).text).toBe(TEXT);
  });

  test('outline equals navigate.outline', async () => {
    const tool = await callText('navigate', { operation: 'outline', documentId: DOC });
    expect((await read(`${DOC_URI}/outline`)).text).toBe(tool);
  });

  test.each([
    'Guide',
    'Guide > Set Up',
    'Other > Set Up',
    'Use > Run',
    'and/or',
    '100% done',
    'Café ☕ 日本'
  ])('section %p equals section.get bodyOnly', async (path) => {
    const tool = await callText('section', {
      operation: 'get',
      documentId: DOC,
      path,
      bodyOnly: true
    });
    expect((await read(sectionUri(path))).text).toBe(tool);
  });

  test('section path may hold an encoded slash, percent or unicode', async () => {
    expect((await read(`${DOC_URI}/section/and%2For`)).text).toBe('either');
    expect((await read(`${DOC_URI}/section/100%25%20done`)).text).toBe('finished');
    expect((await read(sectionUri('Café ☕ 日本'))).text).toBe('unicode body');
  });

  test('a raw percent sign in the URI is an error', async () => {
    expect(await readError(`${DOC_URI}/section/100% done`)).not.toBe('');
  });

  test('doc and section are capped at 20000 chars, the outline is not', async () => {
    const documentId = 'big';
    const uri = `tiptap://doc/${documentId}`;
    const note =
      '\n[truncated at 20000 chars; use document.read {heading|maxTokens|cursor} for the rest]';
    const headings = Array.from({ length: 1000 }, (_, i) => `## Heading number ${i}`).join('\n');
    const exact = 'x'.repeat(20_000);
    const text = `# Exact\n${exact}\n# Over\n${exact}y\n# Many\n${headings}`;
    await callText('document', { operation: 'create', documentId, content: text });
    try {
      expect((await read(uri)).text).toBe(text.slice(0, 20_000) + note);
      expect((await read(`${uri}/section/Exact`)).text).toBe(exact);
      expect((await read(`${uri}/section/Over`)).text).toBe(exact + note);
      const outline = (await read(`${uri}/outline`)).text;
      expect(outline.length).toBeGreaterThan(20_000);
      expect(outline).toContain('Heading number 999');
    } finally {
      await callText('document', { operation: 'delete', documentId });
    }
  });

  test('section returns the right body', async () => {
    expect((await read(sectionUri('Other > Set Up'))).text).toBe('other setup');
    expect((await read(sectionUri('Long'))).text).toBe(LONG_BODY);
  });

  test.each(['', '/outline', '/section/Guide'])(
    'unknown id gives a clean error (%p)',
    async (s) => {
      const message = await readError(`tiptap://doc/nope${s}`);
      expect(message).toContain('Document nope not found');
      expect(message).not.toMatch(/\n\s+at /);
    }
  );

  test('unknown and ambiguous sections explain themselves', async () => {
    expect(await readError(sectionUri('Missing'))).toContain('heading not found: "Missing"');
    expect(await readError(sectionUri('Set Up'))).toContain('2 headings match');
  });

  test('completes documentId on every template', async () => {
    const { resourceTemplates } = await client.listResourceTemplates();
    for (const { uriTemplate } of resourceTemplates) {
      const complete = async (value: string) =>
        (
          await client.complete({
            ref: { type: 'ref/resource', uri: uriTemplate },
            argument: { name: 'documentId', value }
          })
        ).completion.values;
      expect(await complete('no')).toEqual([DOC]);
      expect((await complete('')).sort()).toEqual([DOC, 'other']);
      expect(await complete('zzz')).toEqual([]);
    }
  });

  test('reads do not change the revision', async () => {
    const edited = await callText('edit', {
      operation: 'replace_unique',
      documentId: DOC,
      find: 'intro',
      with: 'Intro'
    });
    const rev = Number(edited.match(/\[rev (\d+)/)![1]);
    await read('tiptap://documents');
    await read(DOC_URI);
    await read(`${DOC_URI}/outline`);
    await read(sectionUri('Guide'));
    await callText('edit', {
      operation: 'get_lines',
      documentId: DOC,
      startLine: 1,
      endLine: 1,
      expect: { rev }
    });
  });
});
