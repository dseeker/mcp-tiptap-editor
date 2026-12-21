import { describe, test, expect, beforeAll, afterAll, afterEach } from 'bun:test';
import { mkdirSync, readFileSync, rmSync, writeFileSync } from 'fs';
import path from 'path';
import { documentTool } from '../tools/document';
import { tiptapClient } from '../tiptap/client';

const TMP_DIR = path.join('src', 'test', 'tmp-roundtrip');
const tmp = (name: string) => path.join(TMP_DIR, name);
const text = (id: string) => tiptapClient.getContent(id, 'text') as string;

const FIXTURE = [
  '# Title',
  '',
  '- item',
  '  - nested',
  '    - deeper',
  '- [ ] task',
  '',
  '```py',
  'def f():',
  '    if x:',
  '\treturn  1',
  '```',
  '',
  '| Name  | Qty |',
  '| ----- | --- |',
  '| apple |   3 |',
  '',
  'hard break  ',
  'next line',
  '   ',
  'tab\there',
  ''
].join('\n');

async function loadSave(name: string, content: string): Promise<string> {
  writeFileSync(tmp(name), content);
  await documentTool.handler({
    documentId: name,
    operation: 'load_from_file',
    filePath: tmp(name)
  });
  await documentTool.handler({
    documentId: name,
    operation: 'save_to_file',
    filePath: tmp(name),
    overwrite: true
  });
  return readFileSync(tmp(name), 'utf-8');
}

describe('whitespace round-trip', () => {
  beforeAll(() => {
    rmSync(TMP_DIR, { recursive: true, force: true });
    mkdirSync(TMP_DIR, { recursive: true });
  });
  afterAll(() => rmSync(TMP_DIR, { recursive: true, force: true }));
  afterEach(() => tiptapClient.cleanup());

  test('createDocument keeps indentation, space runs, tabs, trailing spaces, blank lines', () => {
    const src =
      '# T\n- a\n  - nested\n```py\ndef f():\n    return  1\n```\n\n two  spaces \ntrail  \n\t';
    tiptapClient.createDocument('rt', src);
    expect(text('rt')).toBe(src);
  });

  test('setContent keeps whitespace; html is still parsed as html', () => {
    tiptapClient.createDocument('rt', '');
    tiptapClient.setContent('rt', '  a  <b>\n\n');
    expect(text('rt')).toBe('  a  <b>\n\n');
    tiptapClient.setContent('rt', '<p>x</p><p>y</p>', 'html');
    expect(text('rt')).toBe('x\ny');
  });

  test('edits keep whitespace', () => {
    tiptapClient.createDocument('rt', 'a\nb');
    tiptapClient.insertText('rt', { line: 1, column: 2 }, '   x  ');
    tiptapClient.replaceRange(
      'rt',
      { from: { line: 2, column: 1 }, to: { line: 2, column: 2 } },
      '\t  y\n  z '
    );
    tiptapClient.insertLines('rt', 1, ['    code', '']);
    expect(text('rt')).toBe('    code\n\na   x  \n\t  y\n  z ');
  });

  test('load -> save is byte-exact for realistic markdown', async () => {
    expect(await loadSave('lf.md', FIXTURE)).toBe(FIXTURE);
  });

  test('no final newline stays absent', async () => {
    const src = FIXTURE.replace(/\n$/, '');
    expect(await loadSave('nofinal.md', src)).toBe(src);
  });

  test('CRLF is normalized in memory and restored on save', async () => {
    const src = FIXTURE.replace(/\n/g, '\r\n');
    writeFileSync(tmp('crlf.md'), src);
    await documentTool.handler({
      documentId: 'c',
      operation: 'load_from_file',
      filePath: tmp('crlf.md')
    });
    expect(text('c')).toBe(FIXTURE);
    expect(await loadSave('crlf.md', src)).toBe(src);
  });

  test('mixed EOLs and BOM round-trip byte-exact', async () => {
    const mixed = 'a\r\nb\nc\r\n';
    expect(await loadSave('mixed.md', mixed)).toBe(mixed);
    const bom = '\uFEFF# Title\r\nbody\r\n';
    writeFileSync(tmp('bom.md'), bom);
    await documentTool.handler({
      documentId: 'b',
      operation: 'load_from_file',
      filePath: tmp('bom.md')
    });
    expect(text('b')).toBe('# Title\nbody\n');
    expect(await loadSave('bom.md', bom)).toBe(bom);
  });
});
