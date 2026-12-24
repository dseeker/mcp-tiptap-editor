/** Round trip over our own corpus: opening, reading, saving and undoing never change a byte. */
import { afterAll, beforeAll, describe, expect, test } from 'bun:test';
import { copyFileSync, mkdtempSync, readdirSync, readFileSync, rmSync } from 'fs';
import { join, relative } from 'path';
import { tiptapClient } from '../tiptap/client.js';
import { toolRegistry, wrapHandler } from '../tools/index.js';

const CORPUS = join(import.meta.dir, 'corpus');
const FILES = readdirSync(CORPUS).filter((name) => !name.startsWith('.'));

let dir: string;
beforeAll(() => (dir = mkdtempSync(join(process.cwd(), 'src/test/tmp-corpus-'))));
afterAll(() => {
  tiptapClient.listDocuments().forEach((id) => tiptapClient.deleteDocument(id));
  rmSync(dir, { recursive: true, force: true });
});

async function call(name: string, args: Record<string, unknown>): Promise<string> {
  const tool = toolRegistry[name];
  const run = wrapHandler(tool.handler, tool.confirmation);
  const result = (await run(args)) as { content: Array<{ text: string }> };
  return result.content.map((c) => c.text).join('\n');
}
const at = (name: string) => relative(process.cwd(), join(dir, name));

const RANGE = { from: { line: 1, column: 1 }, to: { line: 2, column: 1 } };
/** Every operation that only reads; some have nothing to find in a given file */
const READS: Array<[string, Record<string, unknown>]> = [
  ['document', { operation: 'get_content' }],
  ['document', { operation: 'get_info' }],
  ['document', { operation: 'read' }],
  ['document', { operation: 'list' }],
  ['document', { operation: 'changes', sinceRev: 0 }],
  ['edit', { operation: 'get_lines', startLine: 1, endLine: 2 }],
  ['edit', { operation: 'get_text_range', range: RANGE }],
  ['search', { operation: 'find_text', searchText: 'the' }],
  ['search', { operation: 'find_heading', text: 'Usage' }],
  ['search', { operation: 'get_changes' }],
  ['navigate', { operation: 'outline', hashes: true }],
  ['navigate', { operation: 'select', selector: 'heading' }],
  ['navigate', { operation: 'get_next', fromLine: 1 }],
  ['navigate', { operation: 'get_previous', fromLine: 2 }],
  ['navigate', { operation: 'get_parent', fromLine: 2 }],
  ['navigate', { operation: 'get_siblings', fromLine: 1 }],
  ['navigate', { operation: 'get_boundaries', startLine: 1 }],
  ['navigate', { operation: 'get_block', headingText: 'Usage' }],
  ['navigate', { operation: 'select_paragraph', line: 1 }],
  ['navigate', { operation: 'select_word', position: { line: 1, column: 1 } }],
  ['navigate', { operation: 'expand_selection', range: RANGE }],
  ['structure', { operation: 'get_toc' }],
  ['structure', { operation: 'get_hierarchy' }],
  ['structure', { operation: 'extract_code' }],
  ['structure', { operation: 'extract_links' }],
  ['structure', { operation: 'extract_images' }],
  ['structure', { operation: 'validate' }],
  ['structure', { operation: 'get_statistics' }],
  ['section', { operation: 'get', path: 'Usage' }],
  ['data', { operation: 'table_get' }],
  ['clipboard', { operation: 'copy_text', range: RANGE }],
  ['history', { operation: 'get_history' }],
  ['history', { operation: 'checkpoint', name: 'c' }],
  ['history', { operation: 'list_checkpoints' }],
  ['history', { operation: 'diff', name: 'c' }]
];

test('the corpus has its files, and no two are copies of each other', () => {
  expect(FILES.length).toBeGreaterThanOrEqual(10);
  const bare = (name: string) => readFileSync(join(CORPUS, name), 'utf8').replace(/\s|\uFEFF/g, '');
  expect(new Set(FILES.map(bare)).size).toBe(FILES.length);
});

describe.each(FILES)('corpus %s', (name) => {
  const original = readFileSync(join(CORPUS, name));
  const bytes = (file: string) => readFileSync(join(dir, file));

  test('open, every read and save keep the bytes', async () => {
    copyFileSync(join(CORPUS, name), join(dir, name));
    const documentId = at(name);
    let answered = 0;
    for (const [tool, args] of READS) {
      try {
        await call(tool, { ...args, documentId });
        answered++;
      } catch (error) {
        // no such heading or table in this file
        expect((error as Error).message).toMatch(/not found|not a heading|no |No |splits/);
      }
      expect(bytes(name).equals(original), `${tool} ${args.operation}`).toBe(true);
    }
    expect(answered).toBeGreaterThan(25);
    const copy = `copy-${name}`;
    await call('document', { operation: 'save_to_file', documentId, filePath: at(copy) });
    expect(bytes(copy).equals(original)).toBe(true);
  });

  test('an edit changes only its line and undo restores the bytes', async () => {
    const edited = `edit-${name}`;
    copyFileSync(join(CORPUS, name), join(dir, edited));
    const documentId = at(edited);
    await call('edit', { operation: 'insert_lines', documentId, line: 2, lines: ['inserted'] });
    const now = bytes(edited).toString('utf8').split('\n');
    expect(now.splice(1, 1)[0].replace(/\r$/, '')).toBe('inserted');
    expect(now.join('\n')).toBe(original.toString('utf8'));
    await call('history', { operation: 'undo', documentId });
    expect(bytes(edited).equals(original)).toBe(true);
  });
});
