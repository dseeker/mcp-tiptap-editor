/**
 * Path confinement for file I/O: resolves user-supplied paths (following symlinks)
 * and ensures they stay inside an allowed root directory.
 */

import {
  closeSync,
  constants,
  existsSync,
  fstatSync,
  lstatSync,
  openSync,
  readSync,
  realpathSync,
  writeSync
} from 'fs';
import { homedir } from 'os';
import path from 'path';

export const MAX_FILE_BYTES = 10 * 1024 * 1024;

const ALLOWED_ROOTS_ENV = 'TIPTAP_ALLOWED_ROOTS';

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

export function resolveSafePath(filePath: string): string {
  const location = resolveRealLocation(filePath);
  const roots = getAllowedRoots();
  if (roots.some((root) => isInsideRoot(location, root))) return location;

  throw new Error(
    `Path "${filePath}" is outside the allowed roots (${roots.join(', ')}). ` +
      `Set ${ALLOWED_ROOTS_ENV} to allow it.`
  );
}

const NO_FOLLOW = constants.O_NOFOLLOW ?? 0;

function tooLargeError(size: number): Error {
  return new Error(`File is too large: ${size} bytes (limit ${MAX_FILE_BYTES} bytes)`);
}

/** Reads a file through a single no-follow descriptor, rejecting anything over MAX_FILE_BYTES. */
export function readFileCapped(safePath: string): string {
  const fd = openSync(safePath, constants.O_RDONLY | NO_FOLLOW);
  try {
    const { size } = fstatSync(fd);
    if (size > MAX_FILE_BYTES) throw tooLargeError(size);

    const buffer = Buffer.alloc(MAX_FILE_BYTES + 1);
    let total = 0;
    while (total < buffer.length) {
      const read = readSync(fd, buffer, total, buffer.length - total, null);
      if (read === 0) break;
      total += read;
    }
    if (total > MAX_FILE_BYTES) throw tooLargeError(total);
    return buffer.subarray(0, total).toString('utf-8');
  } finally {
    closeSync(fd);
  }
}

/** Writes through a single no-follow descriptor; without overwrite, fails with EEXIST if the file exists. */
export function writeFileNoFollow(safePath: string, content: string, overwrite: boolean): void {
  const mode = overwrite ? constants.O_TRUNC : constants.O_EXCL;
  const fd = openSync(safePath, constants.O_WRONLY | constants.O_CREAT | mode | NO_FOLLOW, 0o644);
  try {
    const data = Buffer.from(content, 'utf-8');
    let written = 0;
    while (written < data.length) {
      written += writeSync(fd, data, written, data.length - written);
    }
  } finally {
    closeSync(fd);
  }
}
