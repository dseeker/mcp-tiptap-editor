/**
 * Path confinement for file I/O: resolves user-supplied paths (following symlinks)
 * and ensures they stay inside an allowed root directory.
 */

import { randomBytes } from 'crypto';
import {
  accessSync,
  closeSync,
  constants,
  existsSync,
  fchmodSync,
  fstatSync,
  fsyncSync,
  linkSync,
  lstatSync,
  openSync,
  readdirSync,
  readSync,
  realpathSync,
  renameSync,
  rmSync,
  type Stats,
  writeSync
} from 'fs';
import { homedir } from 'os';
import path from 'path';

export const MAX_FILE_BYTES = 10 * 1024 * 1024;

const ALLOWED_ROOTS_ENV = 'TIPTAP_ALLOWED_ROOTS';
const ALLOWED_EXTENSIONS_ENV = 'TIPTAP_ALLOWED_EXTENSIONS';
/** The formats save_to_file produces: text/markdown, html and json */
const DEFAULT_EXTENSIONS = ['.md', '.mdx', '.markdown', '.txt', '.html', '.htm', '.json'];

function canonicalize(target: string): string {
  return existsSync(target) ? realpathSync(target) : path.resolve(target);
}

function pathExists(target: string): boolean {
  try {
    lstatSync(target);
    return true;
  } catch {
    return false;
  }
}

export function getAllowedRoots(): string[] {
  const configured = (process.env[ALLOWED_ROOTS_ENV] ?? '').split(path.delimiter).filter(Boolean);
  const roots = (configured.length > 0 ? configured : [process.cwd()]).map(canonicalize);
  const tooBroad = roots.find((root) => root === path.parse(root).root || root === homedir());
  if (tooBroad) {
    throw new Error(
      `Allowed root "${tooBroad}" is too broad (filesystem root or home). Set ${ALLOWED_ROOTS_ENV} to a project directory.`
    );
  }
  return roots;
}

function isInsideRoot(target: string, root: string): boolean {
  const relative = path.relative(root, target);
  const [firstSegment] = relative.split(path.sep);
  return relative !== '' && firstSegment !== '..' && !path.isAbsolute(relative);
}

/**
 * Resolves the real location of a path: its parent is canonicalized, and an existing final component (including a symlink) is followed.
 * A missing parent cannot contain symlinks, so the lexical path is used and the file operation reports the missing directory.
 */
function resolveRealLocation(filePath: string): string {
  const absolute = path.resolve(filePath);
  const parent = path.dirname(absolute);
  if (!existsSync(parent)) return absolute;

  const candidate = path.join(realpathSync(parent), path.basename(absolute));
  return pathExists(candidate) ? realpathSync(candidate) : candidate;
}

const SKIPPED_DIRS = new Set(['node_modules', '.git', 'dist']);
const LIST_MAX_FILES = 50;
const LIST_MAX_DEPTH = 3;

/** The defaults plus TIPTAP_ALLOWED_EXTENSIONS (comma or space separated, dot optional). */
function allowedExtensions(): string[] {
  const extra = (process.env[ALLOWED_EXTENSIONS_ENV] ?? '')
    .split(/[\s,]+/)
    .filter(Boolean)
    .map((ext) => `.${ext.replace(/^\.+/, '').toLowerCase()}`);
  return [...DEFAULT_EXTENSIONS, ...extra];
}

export function hasAllowedExtension(name: string): boolean {
  const lower = name.toLowerCase();
  return allowedExtensions().some((ext) => lower.endsWith(ext));
}

/** The path as load_from_file resolves it: relative to the cwd when inside it, else absolute. */
function reusablePath(full: string): string {
  return isInsideRoot(full, process.cwd()) ? path.relative(process.cwd(), full) : full;
}

function collectTextFiles(dir: string, depth: number, out: Set<string>): void {
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    if (out.size >= LIST_MAX_FILES) return;
    const full = path.join(dir, entry.name);
    if (entry.isFile() && hasAllowedExtension(entry.name)) out.add(reusablePath(full));
    else if (entry.isDirectory() && depth < LIST_MAX_DEPTH && !SKIPPED_DIRS.has(entry.name)) {
      collectTextFiles(full, depth + 1, out);
    }
  }
}

/** Files with an allowed extension under the allowed roots, as paths that open as they are, capped. */
export function listTextFiles(): string[] {
  const files = new Set<string>(); // roots may overlap: a file counts once against the cap
  for (const root of getAllowedRoots()) collectTextFiles(root, 0, files);
  return [...files].sort();
}

/** Appended to path errors so the caller sees valid file names instead of guessing. */
export function fileHint(): string {
  const files = listTextFiles();
  return files.length > 0
    ? ` Files here: ${files.slice(0, 10).join(', ')}`
    : ' No files with an allowed extension found.';
}

function statIfExists(target: string): Stats | undefined {
  try {
    return lstatSync(target);
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === 'ENOENT') return undefined;
    throw error;
  }
}

/** Case-insensitive: on macOS and Windows `.GIT` is the same directory. */
function assertOutsideGit(location: string, filePath: string): void {
  if (location.split(path.sep).some((segment) => segment.toLowerCase() === '.git')) {
    throw new Error(`Path "${filePath}" is inside .git/, which is never read or written`);
  }
}

function notRegularError(target: string): Error {
  return new Error(`Path "${target}" is not a regular file`);
}

/**
 * Refuses write targets under .git/, without an allowed extension, or that exist but are not regular files.
 * Returns the existing file's stats, if any.
 */
export function assertWritableTarget(safePath: string): Stats | undefined {
  assertOutsideGit(safePath, safePath);
  if (!hasAllowedExtension(path.basename(safePath))) {
    throw new Error(
      `Cannot write "${safePath}": allowed extensions are ${allowedExtensions().join(', ')}. ` +
        `Set ${ALLOWED_EXTENSIONS_ENV} to add more.`
    );
  }
  const stat = statIfExists(safePath);
  if (stat && !stat.isFile()) throw notRegularError(safePath);
  return stat;
}

export function resolveSafePath(filePath: string): string {
  const location = resolveRealLocation(filePath);
  const roots = getAllowedRoots();
  if (roots.some((root) => isInsideRoot(location, root))) {
    assertOutsideGit(location, filePath);
    return location;
  }
  if (roots.includes(location)) {
    throw new Error(`Path "${filePath}" is a directory, not a file.${fileHint()}`);
  }

  throw new Error(
    `Path "${filePath}" is outside the allowed roots (${roots.join(', ')}). ` +
      `Set ${ALLOWED_ROOTS_ENV} to allow it.`
  );
}

const NO_FOLLOW = constants.O_NOFOLLOW ?? 0;
const NON_BLOCK = constants.O_NONBLOCK ?? 0;

function tooLargeError(size: number): Error {
  return new Error(`File is too large: ${size} bytes (limit ${MAX_FILE_BYTES} bytes)`);
}

/** Strict decoding: a lossy one would rewrite bytes on save. The BOM is kept for the caller. */
function decodeUtf8(bytes: Buffer, filePath: string): string {
  try {
    return new TextDecoder('utf-8', { fatal: true, ignoreBOM: true }).decode(bytes);
  } catch {
    throw new Error(`File "${filePath}" is not valid UTF-8; convert it before loading`);
  }
}

/** Reads to EOF, sizing the buffer by the file and growing it only if the file grew meanwhile. */
function readToEnd(fd: number, size: number): Buffer {
  let buffer = Buffer.alloc(size + 1);
  let total = 0;
  for (;;) {
    const read = readSync(fd, buffer, total, buffer.length - total, null);
    if (read === 0) return buffer.subarray(0, total);
    total += read;
    if (total > MAX_FILE_BYTES) throw tooLargeError(total);
    if (total === buffer.length) {
      const grown = Buffer.alloc(Math.min(total * 2, MAX_FILE_BYTES + 1));
      buffer.copy(grown);
      buffer = grown;
    }
  }
}

/** Reads a regular file through a single no-follow descriptor, rejecting anything over MAX_FILE_BYTES. */
export function readFileCapped(safePath: string): string {
  if (statIfExists(safePath)?.isDirectory())
    throw new Error(`Path "${safePath}" is a directory, not a file.${fileHint()}`);
  // Non-blocking: opening a FIFO without a writer would otherwise hang the server
  const fd = openSync(safePath, constants.O_RDONLY | NO_FOLLOW | NON_BLOCK);
  try {
    const stat = fstatSync(fd);
    if (!stat.isFile()) throw notRegularError(safePath);
    if (stat.size > MAX_FILE_BYTES) throw tooLargeError(stat.size);
    return decodeUtf8(readToEnd(fd, stat.size), safePath);
  } finally {
    closeSync(fd);
  }
}

/** Creates the temp file; an existing target's mode is copied, a new file gets 0644 minus the umask. */
function writeTempFile(tempPath: string, content: string, mode: number | undefined): void {
  const flags = constants.O_WRONLY | constants.O_CREAT | constants.O_EXCL | NO_FOLLOW;
  const fd = openSync(tempPath, flags, mode === undefined ? 0o644 : 0o600);
  try {
    const data = Buffer.from(content, 'utf-8');
    let written = 0;
    while (written < data.length) {
      written += writeSync(fd, data, written, data.length - written);
    }
    if (mode !== undefined) fchmodSync(fd, mode);
    fsyncSync(fd);
  } finally {
    closeSync(fd);
  }
}

const NO_HARD_LINKS = new Set(['EPERM', 'ENOTSUP', 'EOPNOTSUPP', 'ENOSYS']);

/** Moves the temp file into place only if the target does not exist (EEXIST otherwise). */
function publishNewFile(tempPath: string, target: string): void {
  try {
    linkSync(tempPath, target);
  } catch (error) {
    const { code = '' } = error as NodeJS.ErrnoException;
    // Filesystems without hard links: fall back to check-then-rename
    if (!NO_HARD_LINKS.has(code) || statIfExists(target)) throw error;
    renameSync(tempPath, target);
  }
}

/**
 * Atomic save: writes a temp file next to the target, then renames it into place, so a failure leaves
 * the old content intact. Without overwrite, fails with EEXIST if the file exists.
 */
export function writeFileNoFollow(safePath: string, content: string, overwrite: boolean): void {
  const existing = assertWritableTarget(safePath);
  // rename would replace a read-only file, so ask for the permission a plain write needs
  if (existing && overwrite) accessSync(safePath, constants.W_OK);
  const tempPath = path.join(
    path.dirname(safePath),
    `.tiptap-${randomBytes(8).toString('hex')}.tmp`
  );
  try {
    writeTempFile(tempPath, content, existing && existing.mode & 0o7777);
    if (overwrite) renameSync(tempPath, safePath);
    else publishNewFile(tempPath, safePath);
  } finally {
    rmSync(tempPath, { force: true });
  }
}
