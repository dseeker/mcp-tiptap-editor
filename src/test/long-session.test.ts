/**
 * A long session on one file: after every call the bytes on disk equal what plain line splicing says,
 * so nothing outside the target of any step changed.
 */
import { afterAll, beforeAll, describe, expect, test } from 'bun:test';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'fs';
import { join, relative } from 'path';
import { tiptapClient } from '../tiptap/client.js';
import { toolRegistry, wrapHandler } from '../tools/index.js';

let dir: string;
beforeAll(() => (dir = mkdtempSync(join(process.cwd(), 'src/test/tmp-session-'))));
afterAll(() => {
  tiptapClient.listDocuments().forEach((id) => tiptapClient.deleteDocument(id));
  rmSync(dir, { recursive: true, force: true });
});

const at = (name: string) => relative(process.cwd(), join(dir, name));
const read = (name: string) => readFileSync(join(dir, name), 'utf8');

async function call(tool: string, args: Record<string, unknown>): Promise<string> {
  const run = wrapHandler(toolRegistry[tool].handler, toolRegistry[tool].confirmation);
  const result = (await run(args)) as { content: Array<{ text: string }> };
  return result.content.map((c) => c.text).join('\n');
}

const corpus = (name: string) => readFileSync(join(import.meta.dir, 'corpus', name), 'utf8');

const SESSIONS = [
  {
    file: 'handbook.md',
    level: 3,
    title: (n: number) => `Duty ${2 + Math.floor(n / 3)}.${1 + (n % 3)}`
  },
  { file: 'logbook-crlf.md', level: 2, title: (n: number) => `Entry ${1100 + n}` }
];

describe.each(SESSIONS)('long session on $file', ({ file, level, title }) => {
  test('every step changes only its target; undo restores every byte', async () => {
    // BOM and line endings belong to the file, not to any line
    const original = `\uFEFF${corpus(file)}`;
    const eol = original.includes('\r\n') ? '\r\n' : '\n';
    const hashes = '#'.repeat(level);
    const t = Array.from({ length: 9 }, (_, n) => title(n));
    writeFileSync(join(dir, file), original);
    const documentId = at(file);
    const otherName = `other-${file}`;
    const other = at(otherName);

    // The reference model: the file as lines without endings; the final newline is kept apart
    const split = (text: string) =>
      text
        .replace(/^\uFEFF/, '')
        .replace(/\r?\n$/, '')
        .split(/\r?\n/);
    const lines = split(original);
    const bytes = () => `\uFEFF${lines.join(eol)}${eol}`;
    const history: string[] = [];

    /** [first, past the last] 0-based line of a section */
    const span = (name: string): [number, number] => {
      const from = lines.findIndex((l) => l === `${hashes} ${name}`);
      expect(from, name).toBeGreaterThan(-1);
      const next = lines.findIndex(
        (l, i) => i > from && (/^(#+) /.exec(l)?.[1].length ?? 9) <= level
      );
      return [from, next < 0 ? lines.length : next];
    };
    const headingIndex = (name: string) => span(name)[0];
    const take = (name: string) => {
      const [from, to] = span(name);
      return lines.splice(from, to - from);
    };
    const put = (index: number, block: string[]) => lines.splice(index, 0, ...block);
    /** 1-based number of the first line of a section's text, after heading and blank */
    const firstText = (name: string) => headingIndex(name) + 3;

    let steps = 0;
    const step = async (
      tool: string,
      args: Record<string, unknown>,
      change: () => void
    ): Promise<string> => {
      history.push(bytes());
      change();
      const said = await call(tool, { documentId, ...args });
      steps++;
      expect(read(file), `step ${steps} ${tool} ${args.operation}`).toBe(bytes());
      return said;
    };

    await step('section', { operation: 'move', path: t[1], before: t[5] }, () => {
      const block = take(t[1]);
      put(headingIndex(t[5]), block);
    });
    await step('section', { operation: 'duplicate', path: t[2], newTitle: 'Copy A' }, () => {
      const [from, to] = span(t[2]);
      put(to, [`${hashes} Copy A`, ...lines.slice(from + 1, to)]);
    });
    await step('section', { operation: 'swap', path: t[3], with: t[6] }, () => {
      const [a, b] = [span(t[3]), span(t[6])];
      const [first, second] = a[0] < b[0] ? [a, b] : [b, a];
      const x = lines.slice(...first);
      const y = lines.slice(...second);
      lines.splice(second[0], second[1] - second[0], ...x);
      lines.splice(first[0], first[1] - first[0], ...y);
    });
    await step('section', { operation: 'rename', path: t[0], newTitle: 'Renamed' }, () => {
      lines[headingIndex(t[0])] = `${hashes} Renamed`;
    });
    await step('section', { operation: 'replace_body', path: t[4], text: 'New body.' }, () => {
      const [from, to] = span(t[4]);
      lines.splice(from + 1, to - from - 1, '', 'New body.', '');
    });
    await step('section', { operation: 'delete', path: t[7] }, () => void take(t[7]));
    await step(
      'edit',
      { operation: 'replace_unique', find: 'New body.', with: 'Newer body.', within: t[4] },
      () => (lines[firstText(t[4]) - 1] = 'Newer body.')
    );
    await step(
      'edit',
      { operation: 'insert_before', find: `${hashes} ${t[8]}`, text: 'Lead-in.\n\n' },
      () => put(headingIndex(t[8]), ['Lead-in.', ''])
    );
    const inserted = () => firstText(t[5]);
    await step('edit', { operation: 'insert_lines', line: 1, lines: ['top one', 'top two'] }, () =>
      put(0, ['top one', 'top two'])
    );
    await step('edit', { operation: 'delete_lines', startLine: 1, endLine: 2 }, () =>
      lines.splice(0, 2)
    );
    const moved = inserted();
    await step(
      'edit',
      { operation: 'move_lines', startLine: moved, endLine: moved, targetLine: 3 },
      () => put(2, lines.splice(moved - 1, 1))
    );
    await step(
      'edit',
      {
        operation: 'replace_range',
        range: { from: { line: 3, column: 1 }, to: { line: 3, column: 4 } },
        text: 'XYZ'
      },
      () => (lines[2] = `XYZ${lines[2].slice(3)}`)
    );
    await step(
      'edit',
      { operation: 'bulk', pattern: 'the', replacement: 'thé', within: t[8], dryRun: false },
      () => {
        const [from, to] = span(t[8]);
        for (let i = from + 1; i < to; i++) lines[i] = lines[i].replaceAll('the', 'thé');
      }
    );
    await step(
      'clipboard',
      { operation: 'copy_text', find: `XYZ`, after: 'Newer body.' },
      () => (lines[firstText(t[4]) - 1] = 'Newer body. XYZ')
    );
    await step(
      'clipboard',
      { operation: 'cut_text', startLine: 3, endLine: 3, into: [t[8]] },
      () => {
        const [line] = lines.splice(2, 1);
        const [, to] = span(t[8]);
        put(to, [line, '']);
      }
    );
    let held: string[] = [];
    await step('clipboard', { operation: 'cut_block', headingText: t[5] }, () => {
      held = take(t[5]);
    });
    const paste = headingIndex(t[2]) + 1;
    await step('clipboard', { operation: 'paste_block', line: paste }, () => put(paste - 1, held));
    await step('format', { operation: 'uppercase', startLine: 1, endLine: 1 }, () => {
      lines[0] = lines[0].toUpperCase();
    });

    // undo and redo of the last step
    const last = history[history.length - 1];
    await call('history', { operation: 'undo', documentId });
    expect(read(file)).toBe(last);
    await call('history', { operation: 'redo', documentId });
    expect(read(file)).toBe(bytes());
    steps += 2;

    // across documents: a copy and a move out, then the whole other file back in
    let away: string[] = [];
    await step(
      'edit',
      {
        operation: 'move_lines',
        startLine: 1,
        endLine: 1,
        targetLine: 1,
        toDocumentId: other,
        copy: true
      },
      () => (away = [lines[0]])
    );
    history.pop(); // the copy changed only the other file, so this one got no undo step
    await step(
      'section',
      { operation: 'move', path: t[2], toDocumentId: other, atEnd: true },
      () => {
        away = [...away, '', ...take(t[2])];
      }
    );
    const elsewhere = read(otherName);
    await step('section', { operation: 'concat', fromDocumentIds: [other] }, () => {
      const added = split(elsewhere);
      if (lines[lines.length - 1] !== '') lines.push('');
      lines.push(...added);
    });
    expect(read(otherName)).toBe(elsewhere);
    // splitting the other file writes new files and leaves both sources alone
    const toFiles = at(`piece-{n}-${file}`);
    await call('section', { operation: 'split_by_heading', documentId: other, level, toFiles });
    steps++;
    expect(read(otherName)).toBe(elsewhere);
    expect(read(file)).toBe(bytes());
    const piece = read(`piece-1-${file}`);
    expect(piece.length).toBeGreaterThan(20);
    expect(elsewhere).toContain(piece.replace(/^\uFEFF/, '').trimEnd());
    expect(steps).toBeGreaterThanOrEqual(24);

    while (history.length) {
      await call('history', { operation: 'undo', documentId });
      expect(read(file)).toBe(history.pop()!);
    }
    expect(read(file)).toBe(original);
  });
});
