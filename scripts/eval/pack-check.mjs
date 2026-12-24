// Packs the built package, checks what is in the tarball and starts it where there is no node_modules.
// Build first: the pack skips lifecycle scripts so that it takes the dist that was just tested.
import { execFileSync } from 'node:child_process';
import { existsSync, mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const EXPECTED = ['LICENSE', 'README.md', 'dist/index.js', 'package.json'];
const here = dirname(fileURLToPath(import.meta.url));

function fail(message) {
  throw new Error(`pack check: ${message}`);
}

const dir = mkdtempSync(join(tmpdir(), 'pack-check-'));
try {
  const out = execFileSync(
    'npm',
    ['pack', '--ignore-scripts', '--json', '--pack-destination', dir],
    { cwd: resolve(here, '../..'), encoding: 'utf8' }
  );
  const [{ filename, files }] = JSON.parse(out);
  const packed = files.map((f) => f.path).sort();
  if (packed.join() !== [...EXPECTED].sort().join()) {
    fail(`tarball holds ${packed.join(', ')}; expected ${EXPECTED.join(', ')}`);
  }

  execFileSync('tar', ['-xzf', join(dir, filename), '-C', dir]);
  for (let at = dir; at !== dirname(at); at = dirname(at)) {
    if (existsSync(join(at, 'node_modules'))) fail(`${at} has node_modules`);
  }
  const entry = join(dir, 'package', 'dist', 'index.js');
  if (!readFileSync(entry, 'utf8').startsWith('#!/usr/bin/env node')) fail('no node shebang');
  execFileSync(process.execPath, [join(here, 'smoke.mjs'), entry], { cwd: dir, stdio: 'inherit' });
  console.log(`pack check ok: ${filename}`);
} finally {
  rmSync(dir, { recursive: true, force: true });
}
