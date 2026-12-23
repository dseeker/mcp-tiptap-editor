import { describe, test, expect, beforeEach, afterEach } from 'bun:test';
import { UserError } from 'fastmcp';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { searchTool } from '../tools/search';
import { tiptapClient } from '../tiptap/client';

type ToolResult = { content: Array<{ text: string }> };
const run = async (args: Record<string, unknown>) =>
  (await searchTool.handler({ operation: 'find_text', ...args } as never)) as ToolResult;
const textOf = (r: ToolResult) => r.content[0].text;

describe('find_text snippets', () => {
  beforeEach(() => {
    tiptapClient.createDocument(
      'a',
      '# Intro\n\n## Setup\n\nInstall the Widget now\n\n## Usage\n\nwidget v1.2 and v3.4'
    );
    tiptapClient.createDocument('b', 'Another widget here');
  });
  afterEach(() => tiptapClient.cleanup());

  test('snippet marks match and shows section path', async () => {
    const text = textOf(await run({ documentId: 'a', searchText: 'Widget', caseSensitive: true }));
    expect(text).toContain('1 match');
    expect(text).toContain('[Intro > Setup]');
    expect(text).toContain('«Widget»');
  });

  test('sibling heading replaces path', async () => {
    const text = textOf(await run({ documentId: 'a', searchText: 'v1.2' }));
    expect(text).toContain('[Intro > Usage]');
  });

  test('case-insensitive by default', async () => {
    const text = textOf(await run({ documentId: 'a', searchText: 'widget' }));
    expect(text).toContain('2 matches');
  });

  test('allDocuments searches all and prefixes ids', async () => {
    const text = textOf(await run({ allDocuments: true, searchText: 'widget' }));
    expect(text).toContain('3 matches');
    expect(text).toMatch(/^b L1:C9/m);
  });

  test('documentId required without allDocuments', async () => {
    await expect(run({ searchText: 'x' })).rejects.toBeInstanceOf(UserError);
  });

  test('maxResults truncates with footer', async () => {
    const text = textOf(await run({ allDocuments: true, searchText: 'widget', maxResults: 1 }));
    expect(text).toContain('3 matches');
    expect(text).toContain('[+2 more]');
  });

  test('regex finds pattern matches', async () => {
    const text = textOf(await run({ documentId: 'a', searchText: 'v\\d\\.\\d', regex: true }));
    expect(text).toContain('2 matches');
    expect(text).toContain('«v3.4»');
  });

  test('invalid regex rejected', async () => {
    await expect(run({ documentId: 'a', searchText: '(', regex: true })).rejects.toBeInstanceOf(
      UserError
    );
  });

  test('nested quantifier and long pattern rejected', async () => {
    await expect(run({ documentId: 'a', searchText: '(a+)+', regex: true })).rejects.toThrow(
      /nested quantifiers/
    );
    await expect(
      run({ documentId: 'a', searchText: 'a'.repeat(201), regex: true })
    ).rejects.toThrow(/too long/);
  });

  // The vm timeout guard is only reliable on node, the runtime that ships; bun's is not.
  test('ReDoS patterns time out fast on node', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'redos-'));
    const built = await Bun.build({
      entrypoints: [join(import.meta.dir, 'fixtures/redos.ts')],
      outdir: dir,
      target: 'node',
      external: ['sury', 'effect', '@valibot/to-json-schema']
    });
    expect(built.success).toBe(true);
    const child = Bun.spawnSync(['node', built.outputs[0].path], { timeout: 20_000 });
    rmSync(dir, { recursive: true, force: true });
    const lastLine = child.stdout.toString().trim().split('\n').pop();
    expect(lastLine).toBe(JSON.stringify(Array(4).fill('timed out')));
  }, 30_000);

  test('single line over char budget reports scan limit', async () => {
    tiptapClient.createDocument('big', 'x'.repeat(2_000_001));
    const text = textOf(await run({ documentId: 'big', searchText: 'zzz' }));
    expect(text).toContain('[scan limit reached]');
  });
});
