import { afterAll, beforeAll, describe, expect, test } from 'bun:test';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'fs';
import { join } from 'path';
import { toolRegistry, wrapHandler } from '../tools/index.js';

const ORIGINAL = '# Intro\nteh cat\n\n# Outro\nbye\n';
let dir: string;
let file: string;

type Result = { content: Array<{ text: string }> };
async function call(name: string, args: Record<string, unknown>): Promise<string> {
  const tool = toolRegistry[name];
  const run = wrapHandler(tool.handler, tool.confirmation);
  return ((await run({ documentId: 'strict', ...args })) as Result).content[0].text;
}
const bytes = () => readFileSync(file, 'utf8');

beforeAll(async () => {
  dir = mkdtempSync(join(process.cwd(), 'src/test/tmp-strict-'));
  file = join(dir, 'a.md');
  writeFileSync(file, ORIGINAL);
  await call('document', { operation: 'load_from_file', filePath: file });
});
afterAll(async () => {
  await call('document', { operation: 'delete' });
  rmSync(dir, { recursive: true, force: true });
});

const move = { startLine: 4, endLine: 5, targetLine: 1, toDocumentId: 'b.md' };
const misspelt = { find: 'teh', with: 'the', witin: 'Outro' };

describe('params an operation does not use', () => {
  test('are rejected with the accepted names, leaving the file as it was', async () => {
    await expect(call('edit', { operation: 'move_lines', ...move })).rejects.toThrow(
      /edit\.move_lines does not use: toDocumentId \(accepts: startLine, endLine, targetLine/
    );
    await expect(call('edit', { operation: 'replace_unique', ...misspelt })).rejects.toThrow(
      /does not use: witin \(accepts: find, with, occurrence, within/
    );
    expect(bytes()).toBe(ORIGINAL);
  });

  test.each([
    ['move_lines', move, 'toDocumentId'],
    ['replace_unique', misspelt, 'witin']
  ])(
    'are rejected inside sequence params (%s), nothing applied',
    async (operation, params, bad) => {
      const first = { tool: 'edit', operation: 'replace_all' };
      const operations = [
        { ...first, params: { searchText: 'bye', replaceText: 'ciao' } },
        { tool: 'edit', operation, params }
      ];
      await expect(call('execute_sequence', { operations })).rejects.toThrow(
        new RegExp(`step 2 .*nothing applied.*does not use: ${bad} \\(accepts:`)
      );
      expect(bytes()).toBe(ORIGINAL);
    }
  );

  test('are rejected next to params on a step and on the sequence itself', async () => {
    const step = { tool: 'edit', operation: 'delete_lines', params: { startLine: 1, endLine: 1 } };
    await expect(
      call('execute_sequence', { operations: [{ ...step, endLine: 5 }] })
    ).rejects.toThrow('a step does not use: endLine');
    await expect(call('execute_sequence', { operations: [step], dryRun: true })).rejects.toThrow(
      'execute_sequence does not use: dryRun (accepts: operations, mode, atomic'
    );
    expect(bytes()).toBe(ORIGINAL);
  });

  test('harmless habits of models stay accepted', async () => {
    const heading = await call('search', { operation: 'find_heading', searchText: 'Outro' });
    expect(heading).toContain('line 4');
    expect(await call('document', { operation: 'read', filePath: file })).toContain('L1: # Intro');
    expect(await call('navigate', { operation: 'outline', maxResults: 5 })).toContain('Outro');
  });
});
