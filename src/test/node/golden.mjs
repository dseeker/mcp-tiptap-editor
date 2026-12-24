// Golden session against the built bundle, run by node (not bun): `bun run test:node` after a build.
// The tests share one server process and run in order.
import assert from 'node:assert/strict';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { after, before, test } from 'node:test';
import { fileURLToPath } from 'node:url';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { StdioClientTransport } from '@modelcontextprotocol/sdk/client/stdio.js';

const ENTRY = resolve(fileURLToPath(import.meta.url), '../../../../dist/index.js');
const GUIDE = `# Guide

## Alpha

alpha text with a tpyo

## Beta

| name | qty |
| ---- | --- |
| nut  | 2   |

## Tasks

- [ ] ship it
`;

let dir;
let client;
const used = new Set();

const bytes = (name) => readFileSync(join(dir, name), 'utf8');

async function call(tool, args) {
  used.add(tool);
  const result = await client.callTool({ name: tool, arguments: args });
  return {
    isError: Boolean(result.isError),
    text: (result.content ?? []).map((c) => c.text ?? '').join('\n')
  };
}

async function ok(tool, args) {
  const result = await call(tool, args);
  assert.equal(result.isError, false, `${tool} ${args.operation ?? ''}: ${result.text}`);
  return result.text;
}

async function fails(tool, args, message) {
  const result = await call(tool, args);
  assert.equal(result.isError, true, `${tool} ${args.operation} should fail: ${result.text}`);
  assert.match(result.text, message);
}

before(async () => {
  assert.ok(existsSync(ENTRY), 'dist/index.js is missing: run the build first');
  dir = mkdtempSync(join(tmpdir(), 'golden-'));
  writeFileSync(join(dir, 'guide.md'), GUIDE);
  writeFileSync(join(dir, 'crlf.md'), '\uFEFFone\r\ntwo\r\nthree');
  writeFileSync(join(dir, 'evil.txt'), `${'a'.repeat(40)}b\n`);
  mkdirSync(join(dir, '.git'));
  const env = Object.fromEntries(
    Object.entries(process.env).filter(([key]) => !key.startsWith('TIPTAP_'))
  );
  client = new Client({ name: 'golden', version: '0.0.0' });
  await client.connect(
    new StdioClientTransport({
      command: process.execPath,
      args: [ENTRY],
      cwd: dir,
      env,
      stderr: 'ignore'
    })
  );
});

after(async () => {
  await client?.close();
  if (dir) rmSync(dir, { recursive: true, force: true });
});

test('lists the 11 tools', async () => {
  const { tools } = await client.listTools();
  assert.equal(tools.length, 11);
});

test('opens by path and reads', async () => {
  assert.match(await ok('navigate', { operation: 'outline', documentId: 'guide.md' }), /Alpha/);
  const read = await ok('document', { operation: 'read', documentId: 'guide.md', heading: 'Beta' });
  assert.match(read, /nut/);
  assert.match(
    await ok('search', { operation: 'find_text', documentId: 'guide.md', searchText: 'tpyo' }),
    /tpyo/
  );
});

test('writes each edit through to disk, and nothing else', async () => {
  await ok('edit', {
    operation: 'replace_unique',
    documentId: 'guide.md',
    find: 'tpyo',
    with: 'typo'
  });
  let expected = GUIDE.replace('tpyo', 'typo');
  assert.equal(bytes('guide.md'), expected);

  await ok('data', {
    operation: 'set_cell',
    documentId: 'guide.md',
    row: 1,
    col: 'qty',
    value: '3'
  });
  assert.match(bytes('guide.md'), /\| nut +\| 3 +\|/);
  await ok('data', { operation: 'list_toggle_task', documentId: 'guide.md', text: 'ship it' });
  assert.match(bytes('guide.md'), /- \[x\] ship it/);

  expected = bytes('guide.md');
  await ok('format', {
    operation: 'uppercase',
    documentId: 'guide.md',
    range: { from: { line: 5, column: 1 }, to: { line: 5, column: 23 } }
  });
  assert.equal(
    bytes('guide.md'),
    expected.replace('alpha text with a typo', 'ALPHA TEXT WITH A TYPO')
  );
  await ok('history', { operation: 'undo', documentId: 'guide.md' });
  assert.equal(bytes('guide.md'), expected);
});

test('moves, copies and builds a table of contents', async () => {
  await ok('section', {
    operation: 'move',
    documentId: 'guide.md',
    path: 'Tasks',
    before: 'Alpha'
  });
  assert.ok(bytes('guide.md').indexOf('## Tasks') < bytes('guide.md').indexOf('## Alpha'));

  const before = bytes('guide.md');
  await ok('section', {
    operation: 'duplicate',
    documentId: 'guide.md',
    path: 'Alpha',
    toDocumentId: 'copy.md',
    atEnd: true
  });
  assert.equal(bytes('guide.md'), before);
  assert.match(bytes('copy.md'), /## Alpha\n\nalpha text with a typo/);

  await ok('clipboard', {
    operation: 'copy_block',
    documentId: 'guide.md',
    headingText: 'Alpha'
  });
  await ok('clipboard', {
    operation: 'paste_text',
    documentId: 'guide.md',
    position: { line: 1, column: 1 }
  });
  await ok('history', { operation: 'undo', documentId: 'guide.md' });
  assert.equal(bytes('guide.md'), before);

  await ok('structure', { operation: 'update_toc', documentId: 'guide.md', insertLine: 2 });
  assert.match(bytes('guide.md'), /\(#alpha\)/);
});

test('runs a sequence, and rolls a failing one back', async () => {
  await ok('execute_sequence', {
    documentId: 'guide.md',
    operations: [
      { tool: 'edit', operation: 'replace_unique', params: { find: 'ship it', with: 'shipped' } },
      { tool: 'edit', operation: 'replace_unique', params: { find: 'nut', with: 'bolt' } }
    ]
  });
  assert.match(bytes('guide.md'), /shipped[\s\S]*bolt/);

  const before = bytes('guide.md');
  await fails(
    'execute_sequence',
    {
      documentId: 'guide.md',
      operations: [
        { tool: 'edit', operation: 'replace_unique', params: { find: 'bolt', with: 'nut' } },
        { tool: 'edit', operation: 'replace_unique', params: { find: 'absent', with: 'x' } }
      ]
    },
    /absent|not found/i
  );
  assert.equal(bytes('guide.md'), before);
});

test('keeps BOM, CRLF and a missing final newline', async () => {
  await ok('edit', { operation: 'replace_unique', documentId: 'crlf.md', find: 'two', with: '2' });
  assert.equal(bytes('crlf.md'), '\uFEFFone\r\n2\r\nthree');
});

test('reports errors without touching the file', async () => {
  const before = bytes('guide.md');
  await fails(
    'edit',
    { operation: 'get_lines', documentId: 'nope', startLine: 1, endLine: 1 },
    /nope/
  );
  await fails(
    'edit',
    { operation: 'move_lines', documentId: 'guide.md', startLine: 1, targetLine: 3, witin: 'x' },
    /witin/
  );
  await fails(
    'edit',
    { operation: 'delete_lines', documentId: 'guide.md', startLine: 999, endLine: 999 },
    /999/
  );
  await fails(
    'edit',
    {
      operation: 'replace_unique',
      documentId: 'guide.md',
      find: 'Guide',
      with: 'x',
      expect: { rev: 0 }
    },
    /rev/
  );
  assert.equal(bytes('guide.md'), before);
});

test('refuses paths outside the root, under .git and with other extensions', async () => {
  const load = { operation: 'load_from_file', documentId: 'out', filePath: '../../etc/passwd' };
  await fails('document', load, /outside the allowed roots/);
  const save = { operation: 'save_to_file', documentId: 'guide.md' };
  await fails('document', { ...save, filePath: '../escape.md' }, /outside the allowed roots/);
  await fails('document', { ...save, filePath: '.git/config.md' }, /\.git/);
  await fails('document', { ...save, filePath: 'run.sh' }, /allowed extensions/);
  assert.equal(existsSync(join(dir, '..', 'escape.md')), false);
  assert.equal(existsSync(join(dir, '.git', 'config.md')), false);
  assert.equal(existsSync(join(dir, 'run.sh')), false);
});

test('times out a catastrophic regex and keeps answering', async () => {
  await ok('document', { operation: 'load_from_file', documentId: 'evil', filePath: 'evil.txt' });
  const started = performance.now();
  await fails(
    'search',
    { operation: 'find_text', documentId: 'evil', searchText: '((a+))+$', regex: true },
    /timed out/
  );
  // the guard is 300 ms; the margin is for slow CI runners
  assert.ok(performance.now() - started < 3000);
  assert.match(await ok('document', { operation: 'list' }), /guide\.md/);
});

test('the session called every tool', async () => {
  const { tools } = await client.listTools();
  assert.deepEqual([...used].sort(), tools.map((t) => t.name).sort());
});
