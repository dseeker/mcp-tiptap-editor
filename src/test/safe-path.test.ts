/**
 * Tests for path confinement, size limits and overwrite protection on document load/save
 */

import { afterEach, beforeEach, describe, expect, test } from 'bun:test';
import { execFileSync } from 'child_process';
import {
  chmodSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  realpathSync,
  rmSync,
  statSync,
  symlinkSync,
  writeFileSync
} from 'fs';
import { delimiter, join, relative } from 'path';
import { UserError } from 'fastmcp';
import { documentTool } from '../tools/document';
import { tiptapClient } from '../tiptap/client';
import {
  MAX_FILE_BYTES,
  readFileCapped,
  resolveSafePath,
  writeFileNoFollow
} from '../utils/safe-path';

const ALLOWED_ROOTS_ENV = 'TIPTAP_ALLOWED_ROOTS';
const testDocId = 'safe-path-doc';

describe('Safe path handling', () => {
  let fixtureDir: string;
  let rootDir: string;
  let outsideDir: string;
  let outsideFile: string;

  beforeEach(() => {
    fixtureDir = mkdtempSync(join(__dirname, 'safe-path-fixture-'));
    rootDir = join(fixtureDir, 'root');
    outsideDir = join(fixtureDir, 'outside');
    outsideFile = join(outsideDir, 'secret.md');
    mkdirSync(rootDir);
    mkdirSync(outsideDir);
    writeFileSync(outsideFile, 'secret');
    process.env[ALLOWED_ROOTS_ENV] = rootDir;
    tiptapClient.createDocument(testDocId, 'Hello world');
  });

  afterEach(() => {
    delete process.env[ALLOWED_ROOTS_ENV];
    tiptapClient.cleanup();
    rmSync(fixtureDir, { recursive: true, force: true });
  });

  describe('resolveSafePath', () => {
    test('accepts a path inside the allowed root', () => {
      const target = join(rootDir, 'notes.md');

      expect(resolveSafePath(target)).toBe(join(realpathSync(rootDir), 'notes.md'));
    });

    test('rejects traversal out of the working directory', () => {
      expect(() => resolveSafePath('../../etc/passwd')).toThrow(/outside the allowed roots/);
    });

    test('rejects traversal out of the allowed root', () => {
      expect(() => resolveSafePath(join(rootDir, '..', 'outside', 'secret.md'))).toThrow(
        /outside the allowed roots/
      );
    });

    test('rejects an absolute path outside the allowed root', () => {
      expect(() => resolveSafePath(outsideFile)).toThrow(/outside the allowed roots/);
    });

    test('rejects a symlink file that points outside the allowed root', () => {
      symlinkSync(outsideFile, join(rootDir, 'link.md'));

      expect(() => resolveSafePath(join(rootDir, 'link.md'))).toThrow(/outside the allowed roots/);
    });

    test('rejects a new file inside a symlinked directory that points outside', () => {
      symlinkSync(outsideDir, join(rootDir, 'linked-dir'));

      expect(() => resolveSafePath(join(rootDir, 'linked-dir', 'new.md'))).toThrow(
        /outside the allowed roots/
      );
    });

    test('refuses a filesystem-root or home allowed root', () => {
      process.env[ALLOWED_ROOTS_ENV] = '/';
      expect(() => resolveSafePath(outsideFile)).toThrow(/too broad/);
    });

    test('accepts any root listed in TIPTAP_ALLOWED_ROOTS', () => {
      process.env[ALLOWED_ROOTS_ENV] = [rootDir, outsideDir].join(delimiter);

      expect(() => resolveSafePath(outsideFile)).not.toThrow();
    });
  });

  describe('document load_from_file', () => {
    test('refuses a traversal path with a UserError', async () => {
      const load = documentTool.handler({
        documentId: testDocId,
        operation: 'load_from_file',
        filePath: '../../etc/passwd'
      });

      await expect(load).rejects.toBeInstanceOf(UserError);
      await expect(load).rejects.toThrow(/outside the allowed roots/);
    });

    test('refuses files larger than MAX_FILE_BYTES', async () => {
      const bigFile = join(rootDir, 'big.md');
      writeFileSync(bigFile, Buffer.alloc(MAX_FILE_BYTES + 1));

      await expect(
        documentTool.handler({
          documentId: testDocId,
          operation: 'load_from_file',
          filePath: bigFile
        })
      ).rejects.toThrow(/too large/);
    });

    test('loads a file inside the allowed root', async () => {
      const notes = join(rootDir, 'notes.md');
      writeFileSync(notes, 'Loaded text');

      const result = await documentTool.handler({
        documentId: testDocId,
        operation: 'load_from_file',
        filePath: notes
      });

      expect(result.content[0].text).toContain('Loaded');
      expect(tiptapClient.getContent(testDocId, 'text')).toContain('Loaded text');
    });
  });

  describe('document save_to_file', () => {
    test('refuses to overwrite an existing file without overwrite flag', async () => {
      const notes = join(rootDir, 'notes.md');
      writeFileSync(notes, 'original');

      const save = documentTool.handler({
        documentId: testDocId,
        operation: 'save_to_file',
        filePath: notes
      });

      await expect(save).rejects.toThrow('File exists; pass overwrite: true');
      expect(readFileSync(notes, 'utf-8')).toBe('original');
    });

    test('overwrites an existing file when overwrite is true', async () => {
      const notes = join(rootDir, 'notes.md');
      writeFileSync(notes, 'original');

      const result = await documentTool.handler({
        documentId: testDocId,
        operation: 'save_to_file',
        filePath: notes,
        overwrite: true
      });

      expect(result.content[0].text).toContain('Saved');
      expect(readFileSync(notes, 'utf-8')).toContain('Hello world');
    });

    test('creates a new file inside the allowed root without overwrite flag', async () => {
      const fresh = join(rootDir, 'fresh.md');

      const result = await documentTool.handler({
        documentId: testDocId,
        operation: 'save_to_file',
        filePath: fresh
      });

      expect(result.content[0].text).toContain('Saved');
      expect(readFileSync(fresh, 'utf-8')).toContain('Hello world');
    });

    test('refuses to write outside the allowed root', async () => {
      await expect(
        documentTool.handler({
          documentId: testDocId,
          operation: 'save_to_file',
          filePath: join(outsideDir, 'written.md'),
          overwrite: true
        })
      ).rejects.toThrow(/outside the allowed roots/);
    });
  });

  describe('descriptor-based I/O', () => {
    test('read rejects a symlink as the final component', () => {
      const link = join(rootDir, 'link.md');
      symlinkSync(outsideFile, link);
      expect(() => readFileCapped(link)).toThrow();
    });

    test('write rejects a symlink as the final component, with and without overwrite', () => {
      const link = join(rootDir, 'link.md');
      symlinkSync(outsideFile, link);
      expect(() => writeFileNoFollow(link, 'x', true)).toThrow();
      expect(() => writeFileNoFollow(link, 'x', false)).toThrow();
      expect(readFileSync(outsideFile, 'utf-8')).toBe('secret');
    });

    test('read enforces the byte cap', () => {
      const big = join(rootDir, 'big.md');
      writeFileSync(big, Buffer.alloc(MAX_FILE_BYTES + 1));
      expect(() => readFileCapped(big)).toThrow(/too large/);
    });

    test('read returns content at exactly the cap', () => {
      const exact = join(rootDir, 'exact.md');
      writeFileSync(exact, 'a'.repeat(MAX_FILE_BYTES));
      expect(readFileCapped(exact)).toHaveLength(MAX_FILE_BYTES);
    });

    test('write without overwrite fails with EEXIST on an existing file', () => {
      const file = join(rootDir, 'exists.md');
      writeFileSync(file, 'old');
      expect(() => writeFileNoFollow(file, 'new', false)).toThrow(/EEXIST|exists/i);
    });

    test('overwrite truncates existing content', () => {
      const file = join(rootDir, 'trunc.md');
      writeFileSync(file, 'long old content');
      writeFileNoFollow(file, 'new', true);
      expect(readFileSync(file, 'utf-8')).toBe('new');
    });
  });

  describe('write confinement', () => {
    const save = (filePath: string, overwrite = false) =>
      documentTool.handler({
        documentId: testDocId,
        operation: 'save_to_file',
        filePath,
        overwrite
      });

    afterEach(() => {
      delete process.env.TIPTAP_ALLOWED_EXTENSIONS;
    });

    test('refuses .git/, .env and scripts, allows .github/', async () => {
      mkdirSync(join(rootDir, '.git'));
      mkdirSync(join(rootDir, '.github'));
      writeFileSync(join(rootDir, '.git', 'config'), 'original');

      await expect(save(join(rootDir, '.git', 'config'), true)).rejects.toThrow(/\.git/);
      await expect(save(join(rootDir, '.git', 'a.md'))).rejects.toThrow(/\.git/);
      await expect(save(join(rootDir, '.env'))).rejects.toThrow(/allowed extensions/);
      await expect(save(join(rootDir, 'x.sh'))).rejects.toThrow(/allowed extensions/);
      await save(join(rootDir, '.github', 'a.md'));

      expect(readFileSync(join(rootDir, '.git', 'config'), 'utf-8')).toBe('original');
      expect(readdirSync(rootDir).sort()).toEqual(['.git', '.github']);
    });

    test('checks the extension of a symlink target', async () => {
      writeFileSync(join(rootDir, 'run.sh'), 'original');
      symlinkSync(join(rootDir, 'run.sh'), join(rootDir, 'a.md'));

      await expect(save(join(rootDir, 'a.md'), true)).rejects.toThrow(/allowed extensions/);
    });

    test('TIPTAP_ALLOWED_EXTENSIONS extends saving and list_files', async () => {
      process.env.TIPTAP_ALLOWED_EXTENSIONS = 'mdx, .RST';

      await save(join(rootDir, 'a.mdx'));
      await save(join(rootDir, 'b.rst'));

      const listed = await documentTool.handler({ operation: 'list_files' } as never);
      expect(listed.content[0].text).toBe(
        ['a.mdx', 'b.rst'].map((f) => relative(process.cwd(), join(rootDir, f))).join('\n')
      );
    });

    test('overwrite keeps the file mode and leaves no temp file', async () => {
      const notes = join(rootDir, 'notes.md');
      writeFileSync(notes, 'original');
      chmodSync(notes, 0o640);

      await save(notes, true);

      expect(statSync(notes).mode & 0o777).toBe(0o640);
      expect(readdirSync(rootDir)).toEqual(['notes.md']);
    });

    test('a failed save leaves no temp file', () => {
      const notes = join(rootDir, 'notes.md');
      writeFileSync(notes, 'original');

      expect(() => writeFileNoFollow(notes, 'new', false)).toThrow(/EEXIST/);

      expect(readFileSync(notes, 'utf-8')).toBe('original');
      expect(readdirSync(rootDir)).toEqual(['notes.md']);
    });

    test.skipIf(process.platform === 'win32')('refuses a FIFO without blocking', async () => {
      const fifo = join(rootDir, 'pipe.md');
      execFileSync('mkfifo', [fifo]);

      expect(() => readFileCapped(fifo)).toThrow(/not a regular file/);
      await expect(save(fifo, true)).rejects.toThrow(/not a regular file/);
    });
  });

  describe('file discovery', () => {
    const call = async (args: Record<string, unknown>) =>
      (await documentTool.handler(args as never)).content[0].text;

    test('list_files lists text files, skips node_modules', async () => {
      mkdirSync(join(rootDir, 'sub'));
      mkdirSync(join(rootDir, 'node_modules'));
      writeFileSync(join(rootDir, 'a.md'), 'a');
      writeFileSync(join(rootDir, 'sub', 'b.txt'), 'b');
      writeFileSync(join(rootDir, 'node_modules', 'c.md'), 'c');
      writeFileSync(join(rootDir, 'x.js'), 'x');

      const shown = (f: string) => relative(process.cwd(), join(rootDir, f));
      expect(await call({ operation: 'list_files' })).toBe(
        `${shown('a.md')}\n${shown(join('sub', 'b.txt'))}`
      );
    });

    test('load_from_file defaults documentId to the file name', async () => {
      writeFileSync(join(rootDir, 'handbook.md'), 'hi');

      await call({ operation: 'load_from_file', filePath: join(rootDir, 'handbook.md') });

      expect(tiptapClient.listDocuments()).toContain('handbook');
    });

    test('directory path says directory and lists files', async () => {
      writeFileSync(join(rootDir, 'a.md'), 'a');

      await expect(call({ operation: 'load_from_file', filePath: rootDir })).rejects.toThrow(
        /is a directory, not a file.*a\.md/
      );
    });

    test('missing file lists candidates', async () => {
      writeFileSync(join(rootDir, 'a.md'), 'a');

      await expect(
        call({ operation: 'load_from_file', filePath: join(rootDir, 'nope.md') })
      ).rejects.toThrow(/not found.*a\.md/);
    });
  });
});
