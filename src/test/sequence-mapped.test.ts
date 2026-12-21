import { describe, test, expect, afterEach } from 'bun:test';
import { sequenceTool } from '../tools/sequence';
import { tiptapClient } from '../tiptap/client';

const id = 'seq-mapped';
const text = () => tiptapClient.getContent(id, 'text') as string;
const run = (operations: unknown[], extra: Record<string, unknown> = {}) =>
  sequenceTool.handler({ documentId: id, operations, mode: 'mapped', ...extra } as never);
const at = (line: number, column: number) => ({ line, column });
const ins = (line: number, column: number, t: string) => ({
  tool: 'edit',
  operation: 'insert_text',
  params: { position: at(line, column), text: t }
});
const del = (l1: number, c1: number, l2: number, c2: number) => ({
  tool: 'edit',
  operation: 'delete_range',
  params: { range: { from: at(l1, c1), to: at(l2, c2) } }
});

describe('execute_sequence mapped mode', () => {
  afterEach(() => tiptapClient.cleanup());

  test('inserts and delete planned on original coordinates', async () => {
    tiptapClient.createDocument(id, 'alpha beta\ngamma delta\nepsilon');
    const res = await run([ins(1, 1, 'XX '), del(1, 7, 1, 11), ins(3, 1, '>> ')]);
    expect(text()).toBe('XX alpha \ngamma delta\n>> epsilon');
    expect(res.content[0].text).toContain('1 ok\n2 ok\n3 ok');
  });

  test('earlier deletions shift later steps', async () => {
    tiptapClient.createDocument(id, 'one two three\nfour');
    await run([del(1, 1, 1, 5), ins(1, 14, '!'), ins(2, 5, '?')]);
    expect(text()).toBe('two three!\nfour?');
  });

  test('inserts at same position keep step order', async () => {
    tiptapClient.createDocument(id, 'ab');
    await run([ins(1, 2, 'X'), ins(1, 2, 'Y')]);
    expect(text()).toBe('aXYb');
  });

  test('line operations map through earlier line deletion', async () => {
    tiptapClient.createDocument(id, 'l1\nl2\nl3\nl4\nl5');
    await run([
      { tool: 'edit', operation: 'delete_lines', params: { startLine: 1, endLine: 2 } },
      { tool: 'edit', operation: 'delete_lines', params: { startLine: 4, endLine: 4 } }
    ]);
    expect(text()).toBe('l3\nl5');
  });

  test('failure rolls back everything and names step', async () => {
    tiptapClient.createDocument(id, 'abc\ndef');
    await expect(run([ins(1, 1, 'X'), ins(9, 1, 'bad')])).rejects.toThrow(/rolled back at step 2/);
    expect(text()).toBe('abc\ndef');
  });

  test('per-step expect failure rolls back', async () => {
    tiptapClient.createDocument(id, 'abc');
    const step = { ...ins(1, 1, 'X'), expect: { text: 'nope' } };
    await expect(run([ins(1, 4, '!'), step])).rejects.toThrow(
      /rolled back at step 2.*expect failed/
    );
    expect(text()).toBe('abc');
  });

  test('per-step expect passes', async () => {
    tiptapClient.createDocument(id, 'abc');
    await run([{ ...ins(1, 1, 'X'), expect: { text: 'abc' } }]);
    expect(text()).toBe('Xabc');
  });

  test('unmapped op is noted and passed through', async () => {
    tiptapClient.createDocument(id, 'Hello world');
    const res = await run([
      {
        tool: 'edit',
        operation: 'replace_all',
        params: { searchText: 'world', replaceText: 'there' }
      }
    ]);
    expect(text()).toBe('Hello there');
    expect(res.content[0].text).toContain('unmapped: edit.replace_all');
  });

  test('read steps return their output', async () => {
    tiptapClient.createDocument(id, 'a\nb\nc');
    const res = await run([
      { tool: 'edit', operation: 'delete_lines', params: { startLine: 1, endLine: 1 } },
      { tool: 'edit', operation: 'get_lines', params: { startLine: 3, endLine: 3 } }
    ]);
    expect(res.content[0].text).toContain('2 ok: c');
  });

  test('default sequential mode is unchanged', async () => {
    tiptapClient.createDocument(id, 'abc');
    const res = await sequenceTool.handler({
      documentId: id,
      operations: [ins(1, 1, 'X'), ins(1, 5, 'Y')]
    } as never);
    expect(text()).toBe('XabcY');
    expect(res.content[0].text).toContain('1. edit.insert_text');
  });

  test('step targeting text deleted by an earlier step rolls back', async () => {
    tiptapClient.createDocument(id, 'one two three');
    await expect(run([del(1, 5, 1, 9), ins(1, 6, 'X')])).rejects.toThrow(
      /step 2 targets text deleted by an earlier step/
    );
    expect(text()).toBe('one two three');
  });

  test('range with surviving ends but partly deleted middle is fine', async () => {
    tiptapClient.createDocument(id, 'abcdefgh');
    await run([del(1, 3, 1, 5), del(1, 1, 1, 9)]);
    expect(text()).toBe('');
  });

  test('rollback message mentions clipboard and rev', async () => {
    tiptapClient.createDocument(id, 'ab');
    await expect(run([ins(1, 1, 'X'), ins(9, 1, 'bad')])).rejects.toThrow(
      /clipboard not restored; rev advanced/
    );
  });

  test('section ops run inside a sequence (unmapped in mapped mode)', async () => {
    tiptapClient.createDocument(id, '# A\nx\n# B\ny');
    const res = await run([
      { tool: 'section', operation: 'swap', params: { path: 'A', with: 'B' } }
    ]);
    expect(text()).toBe('# B\ny\n\n# A\nx');
    expect(res.content[0].text).toContain('unmapped: section.swap');
  });
});
