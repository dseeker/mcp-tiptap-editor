import { describe, test, expect } from 'bun:test';
import { spawnSync } from 'node:child_process';
import path from 'node:path';
import packageJson from '../../package.json';

const ENTRY = path.join(import.meta.dirname, '../index.ts');

// no input is closed for the child: a server started by mistake would hit the timeout
const run = (flag: string) =>
  spawnSync('bun', [ENTRY, flag], { encoding: 'utf8', timeout: 4000, stdio: 'pipe' });

describe('command-line flags', () => {
  test('--version prints the version and exits', () => {
    const { status, stdout } = run('--version');
    expect(status).toBe(0);
    expect(stdout).toBe(`${packageJson.version}\n`);
  });

  test('--help describes the server and exits', () => {
    const { status, stdout } = run('--help');
    expect(status).toBe(0);
    expect(stdout).toStartWith(`mcp-tiptap-editor ${packageJson.version}\n`);
    for (const name of ['--version', 'TIPTAP_AUTOSAVE', 'TIPTAP_ALLOWED_ROOTS']) {
      expect(stdout).toContain(name);
    }
  });
});
