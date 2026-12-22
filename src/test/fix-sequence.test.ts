import { describe, test, expect, afterEach } from 'bun:test';
import { sequenceTool } from '../tools/sequence';
import { wrapHandler } from '../tools/index';
import { historyTool } from '../tools/history';
import { PROMPTS } from '../prompts';
import { tiptapClient } from '../tiptap/client';

const id = 'fix-seq';
const make = (content: string, doc = id) => tiptapClient.createDocument(doc, content);
const text = (doc = id) => tiptapClient.getContent(doc, 'text');
const wrapped = wrapHandler(sequenceTool.handler);
const run = (operations: unknown[], extra: Record<string, unknown> = {}) =>
  wrapped({ documentId: id, operations, ...extra });
const step = (tool: string, operation: string, params: Record<string, unknown> = {}) => ({
  tool,
  operation,
  params
});
const insert = (line: number, column: number, t: string) =>
  step('edit', 'insert_text', { position: { line, column }, text: t });
const delLines = (startLine: unknown, endLine: unknown) =>
  step('edit', 'delete_lines', { startLine, endLine });
const FAIL = insert(99, 1, 'x');
const atomic = { atomic: true };
const undo = () => wrapHandler(historyTool.handler)({ documentId: id, operation: 'undo' });

describe('execute_sequence fixes', () => {
  afterEach(() => tiptapClient.cleanup());

  test('46: rollback works above the JSON byte cap and keeps the step error', async () => {
    const content = Array.from({ length: 60000 }, (_, i) => `line ${i} of text`).join('\n');
    make(content);
    await expect(run([delLines(1, 2), insert(99999, 1, 'x')], atomic)).rejects.toThrow(
      /rolled back at step 2: .*99999/
    );
    expect(text()).toBe(content);
  });

  test('47/79: rollback restores cross-document targets', async () => {
    make('# A\nbody');
    make('# Z\nz', 'target');
    for (const operation of ['move', 'duplicate']) {
      const cross = step('section', operation, { path: 'A', toDocumentId: 'target', atEnd: true });
      await expect(run([cross, FAIL], atomic)).rejects.toThrow(/rolled back at step 2/);
      expect(text()).toBe('# A\nbody');
      expect(text('target')).toBe('# Z\nz');
    }
  });

  test('47: rollback removes documents created by steps', async () => {
    make('# A\na\n# B\nb');
    await expect(run([step('section', 'split_by_heading'), FAIL], atomic)).rejects.toThrow(
      /rolled back/
    );
    expect(tiptapClient.listDocuments()).toEqual([id]);
  });

  test('50: mapped move_block and update_toc use original line numbers', async () => {
    const doc = '# A\na\n# B\nb\n# C\nc';
    make(doc);
    const top = step('edit', 'insert_lines', { line: 1, lines: ['n1', 'n2'] });
    const move = step('navigate', 'move_block', { headingText: 'C', targetLine: 3 });
    await run([top, move], { mode: 'mapped' });
    expect(text()).toBe('n1\nn2\n# A\na\n# C\nc\n# B\nb');
    tiptapClient.setContent(id, doc);
    await run([top, step('structure', 'update_toc', { insertLine: 3 })], { mode: 'mapped' });
    expect(text().startsWith('n1\nn2\n# A\na\n## Table of Contents')).toBe(true);
  });

  test('50: mapped mode rejects line params it cannot map', async () => {
    make('a\nb');
    const read = step('document', 'read', { startLine: 1 });
    await expect(run([insert(1, 1, 'X'), read], { mode: 'mapped' })).rejects.toThrow(
      /step 2.*cannot map/
    );
    expect(text()).toBe('a\nb');
  });

  test('51: undo after a rolled-back sequence undoes the previous edit', async () => {
    make('base');
    await run([insert(1, 1, 'A')]);
    await expect(run([insert(1, 1, 'B'), FAIL], atomic)).rejects.toThrow(/rolled back/);
    expect(text()).toBe('Abase');
    await undo();
    expect(text()).toBe('base');
  });

  test('78: atomic sequence refuses document.delete before running anything', async () => {
    make('keep');
    const steps = [insert(1, 1, 'X'), step('document', 'delete'), FAIL];
    for (const extra of [atomic, { mode: 'mapped' }]) {
      await expect(run(steps, extra)).rejects.toThrow(/step 2.*delete/);
      expect(text()).toBe('keep');
    }
  });

  test('80/82/83: step params are validated before any step runs', async () => {
    const doc = 'abc a.c\nAbc';
    make(doc);
    const bad = [
      step('edit', 'bulk', { pattern: 'a.c', replacement: 'X', regex: 'false', dryRun: false }),
      step('edit', 'replace_all', { searchText: 'a', replaceText: 'z', caseSensitive: 'false' }),
      delLines('abc', 'abc'),
      delLines(1.5, 2),
      step('edit', 'insert_lines', { line: 1, lines: 'abc' }),
      step('edit', 'insert_text', { position: { line: 1, column: 1 }, text: 5 })
    ];
    for (const b of bad) {
      await expect(run([insert(1, 1, 'X'), b])).rejects.toThrow(/step 2 .*nothing applied/);
      expect(text()).toBe(doc);
    }
    await expect(run([delLines('1', '1')], { mode: 'mapped' })).rejects.toThrow(/number/);
  });

  test('81: expect inside params is rejected, not dropped', async () => {
    make('one\ntwo');
    const bad = step('edit', 'delete_lines', { startLine: 1, endLine: 1, expect: { rev: 99 } });
    await expect(run([bad])).rejects.toThrow(/expect on the step/);
    expect(text()).toBe('one\ntwo');
  });

  test('data tool runs in a sequence, mapped and atomic', async () => {
    make('| a |\n|---|\n| 1 |');
    const set = step('data', 'set_cell', { line: 1, row: 1, col: 'a', value: '2' });
    const top = step('edit', 'insert_lines', { line: 1, lines: ['t', ''] });
    await run([top, set], { mode: 'mapped' });
    expect(text()).toBe('t\n\n| a |\n|---|\n| 2 |');
  });

  test('84: bulk-rename prompt escapes from and to', () => {
    const prompt = PROMPTS.find((p) => p.name === 'bulk-rename')!;
    const out = prompt.render({ documentId: 'd', from: 'say "hi"\\n', to: 'b' });
    expect(out).toContain(`pattern:${JSON.stringify('say "hi"\\n')}`);
  });
});
