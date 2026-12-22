/**
 * Regression tests for document I/O, path reading and logger findings
 */

import { afterEach, beforeEach, describe, expect, test } from 'bun:test';
import { spawnSync } from 'child_process';
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync, existsSync } from 'fs';
import { tmpdir } from 'os';
import { join } from 'path';
import { toolRegistry, wrapHandler } from '../tools/index';
import { tiptapClient } from '../tiptap/client';

const dir = join(process.cwd(), 'src', 'test', 'tmp-fix-io');
const at = (name: string) => join(dir, name);
type Reply = { content: Array<{ text: string }> };

async function call(tool: string, args: Record<string, unknown>): Promise<string> {
  const { handler, confirmation } = toolRegistry[tool];
  const result = (await wrapHandler(handler, confirmation)(args)) as Reply;
  return result.content[0].text;
}
const doc = (operation: string, args: Record<string, unknown> = {}) =>
  call('document', { operation, ...args });
const load = (name: string, documentId?: string) =>
  doc('load_from_file', { filePath: at(name), ...(documentId ? { documentId } : {}) });
const save = (documentId: string, name: string) =>
  doc('save_to_file', { documentId, filePath: at(name), overwrite: true });
const disk = (name: string) => readFileSync(at(name), 'utf8');
const put = (name: string, content: string | Buffer) => writeFileSync(at(name), content);

beforeEach(() => {
  mkdirSync(at('a'), { recursive: true });
  mkdirSync(at('b'), { recursive: true });
});
afterEach(() => {
  tiptapClient.listDocuments().forEach((id) => tiptapClient.deleteDocument(id));
  rmSync(dir, { recursive: true, force: true });
});

describe('file name alias', () => {
  beforeEach(async () => {
    put('handbook.md', 'one\ntwo');
    await load('handbook.md');
  });

  test('every tool accepts the file name as documentId', async () => {
    expect(await doc('get_content', { documentId: 'handbook.md' })).toBe('one\ntwo');
    await call('edit', {
      operation: 'replace_unique',
      documentId: 'handbook.md',
      find: 'two',
      with: 'TWO'
    });
    await doc('create', { documentId: 'other', content: 'one\nTWO' });
    expect(
      await doc('compute_diff', { sourceDocId: 'handbook.md', targetDocId: 'other' })
    ).toContain('no differences');
    await doc('delete', { documentId: 'handbook.md' });
    expect(tiptapClient.listDocuments()).toEqual(['other']);
  });

  test('a real document id wins over the alias; create is not redirected', async () => {
    await doc('create', { documentId: 'handbook.md', content: 'mine' });
    expect(await doc('get_content', { documentId: 'handbook.md' })).toBe('mine');
  });

  test('an ambiguous file name is not guessed', async () => {
    put('a/x.md', 'A');
    put('b/x.md', 'B');
    await load('a/x.md', 'first');
    await load('b/x.md', 'second');
    await expect(doc('get_content', { documentId: 'x.md' })).rejects.toThrow('not found');
  });
});

describe('33: same-named file does not take over a document', () => {
  beforeEach(() => {
    put('a/README.md', 'AAA\n');
    put('b/README.md', 'BBB\n');
  });

  test('defaulted id refuses another source; same path and explicit id work', async () => {
    await load('a/README.md');
    await expect(load('b/README.md')).rejects.toThrow('documentId');
    await load('a/README.md');
    await load('b/README.md', 'b-readme');
    await save('README', 'a/README.md');
    expect(disk('a/README.md')).toBe('AAA\n');
  });

  test('defaulted id refuses to replace a created document', async () => {
    await doc('create', { documentId: 'README', content: 'draft' });
    await expect(load('a/README.md')).rejects.toThrow('documentId');
    expect(await doc('get_content', { documentId: 'README' })).toBe('draft');
  });
});

describe('34: non-UTF-8 files', () => {
  test('are rejected at load', async () => {
    put('latin1.md', Buffer.from('caf\xe9\nfoo\n', 'latin1'));
    await expect(load('latin1.md')).rejects.toThrow('not valid UTF-8');
  });

  test('a BOM still round-trips', async () => {
    put('bom.md', '\uFEFFx\r\ny\r\n');
    await load('bom.md');
    await save('bom', 'bom.md');
    expect(disk('bom.md')).toBe('\uFEFFx\r\ny\r\n');
  });
});

describe('35: changed-on-disk guard is per document', () => {
  beforeEach(() => put('f.md', 'one\ntwo\n'));
  const edit = (documentId: string, content: string) => doc('set_content', { documentId, content });

  test('refuses after another document saved', async () => {
    await load('f.md', 'd1');
    await load('f.md', 'd2');
    await edit('d2', 'TWO');
    await save('d2', 'f.md');
    await expect(save('d1', 'f.md')).rejects.toThrow('changed on disk');
    await save('d2', 'f.md');
    expect(disk('f.md')).toBe('TWO');
  });

  test('refuses after another document loaded a newer file', async () => {
    await load('f.md', 'e1');
    put('f.md', 'external');
    await load('f.md', 'e2');
    await expect(save('e1', 'f.md')).rejects.toThrow('changed on disk');
  });

  test('survives deletion of another document', async () => {
    await load('f.md', 'g1');
    await load('f.md', 'g2');
    await doc('delete', { documentId: 'g2' });
    put('f.md', 'external');
    await expect(save('g1', 'f.md')).rejects.toThrow('changed on disk');
  });

  test('guards a path the document never loaded', async () => {
    await load('f.md', 'h1');
    await doc('create', { documentId: 'h2', content: 'x' });
    put('f.md', 'external');
    await expect(save('h2', 'f.md')).rejects.toThrow('changed on disk');
  });
});

describe('36: CRLF input on CRLF documents', () => {
  beforeEach(async () => {
    put('c.md', 'one\r\ntwo\r\n');
    await load('c.md');
  });

  test('set_content does not double the CR', async () => {
    await doc('set_content', { documentId: 'c', content: 'x\r\ny\r\n' });
    await save('c', 'c.md');
    expect(disk('c.md')).toBe('x\r\ny\r\n');
  });

  test('edit and sequence text do not double the CR', async () => {
    const position = { line: 1, column: 4 };
    await call('edit', { operation: 'insert_text', documentId: 'c', position, text: '\r\nmid' });
    await call('execute_sequence', {
      documentId: 'c.md',
      operations: [
        { tool: 'edit', operation: 'replace_unique', params: { find: 'two', with: '2\r\n3' } }
      ]
    });
    await save('c', 'c.md');
    expect(disk('c.md')).toBe('one\r\nmid\r\n2\r\n3\r\n');
  });

  test('a file with \\r\\r\\n still round-trips byte-exact', async () => {
    put('rr.md', 'x\r\r\ny\r\n');
    await load('rr.md');
    await save('rr', 'rr.md');
    expect(disk('rr.md')).toBe('x\r\r\ny\r\n');
  });
});

describe('patch, diff, errors', () => {
  test('40: a bare @@ header is rejected, nothing applied', async () => {
    await doc('create', { documentId: 'p', content: 'a\nb\nc' });
    const patch = '@@ -1 +1 @@\n-a\n+A\n@@\n+after';
    await expect(doc('apply_patch', { documentId: 'p', patch })).rejects.toThrow('@@ -a,b +c,d @@');
    expect(await doc('get_content', { documentId: 'p' })).toBe('a\nb\nc');
  });

  test('41: one inserted line is one added line', async () => {
    await doc('create', { documentId: 's', content: '1\n2\n3\n4' });
    await doc('create', { documentId: 't', content: '0\n1\n2\n3\n4' });
    const diff = await doc('compute_diff', { sourceDocId: 's', targetDocId: 't' });
    expect(diff).toContain('+L1 0');
    expect(diff).not.toContain('-L');
  });

  test('42: the description states the real size limit', () => {
    expect(toolRegistry.document.description).toContain('max 5 MiB');
  });

  test('95: errors use the common prefix', async () => {
    await expect(doc('get_content', { documentId: 'nope' })).rejects.toThrow(
      'Error in document.get_content:'
    );
  });

  test('101: changes on a missing document is an error', async () => {
    await expect(doc('changes', { documentId: 'nope', sinceRev: 0 })).rejects.toThrow('not found');
  });
});

describe('93/94: logger', () => {
  const logger = join(process.cwd(), 'src', 'utils', 'logger.ts');
  const script = `const { log } = await import(${JSON.stringify(logger)});
    await new Promise((r) => setTimeout(r, 300)); log.info('hello'); await new Promise((r) => setTimeout(r, 300));`;

  function run(cwd: string, logPath?: string) {
    const env = { ...process.env, MCP_LOG_PATH: logPath ?? '', NODE_ENV: 'production' };
    return spawnSync(process.execPath, ['-e', script], { cwd, env, encoding: 'utf8' });
  }

  test('without MCP_LOG_PATH logs to stderr only', () => {
    const cwd = mkdtempSync(join(tmpdir(), 'fix-io-'));
    const { stdout, stderr } = run(cwd);
    expect(existsSync(join(cwd, 'logs'))).toBe(false);
    expect(stdout).toBe('');
    expect(stderr).toContain('hello');
    rmSync(cwd, { recursive: true, force: true });
  });

  test('with MCP_LOG_PATH appends and never truncates', () => {
    const cwd = mkdtempSync(join(tmpdir(), 'fix-io-'));
    mkdirSync(join(cwd, 'logs'));
    writeFileSync(join(cwd, 'logs', 'combined.log'), 'MARKER\n');
    run(cwd, cwd);
    const combined = readFileSync(join(cwd, 'logs', 'combined.log'), 'utf8');
    expect(combined).toStartWith('MARKER\n');
    expect(combined).toContain('"service":"tiptap-editor"');
    rmSync(cwd, { recursive: true, force: true });
  });
});
