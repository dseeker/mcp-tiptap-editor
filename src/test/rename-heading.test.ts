/**
 * Tests for section.rename (heading rename + anchor link fixing)
 */

import { describe, test, expect, afterEach } from 'bun:test';
import { sectionTool } from '../tools/section';
import { historyTool } from '../tools/history';
import { tiptapClient } from '../tiptap/client';

const A = 'ren-a';
const run = async (args: Record<string, unknown>) =>
  (
    (await sectionTool.handler({ documentId: A, operation: 'rename', ...args } as never)) as {
      content: { text: string }[];
    }
  ).content[0].text;
const text = () => tiptapClient.getContent(A, 'text').replace(/\n+$/, '');

describe('section.rename', () => {
  afterEach(() => tiptapClient.cleanup());

  test('renames h2 keeping level and fixes links and TOC lines', async () => {
    tiptapClient.createDocument(
      A,
      '# Doc\n- [Setup Guide](#setup-guide)\n## Setup Guide\nsee [here](#setup-guide)\n## Other'
    );
    const out = await run({ path: 'setup guide', newTitle: 'Install Steps' });
    expect(out).toBe("renamed 'Setup Guide' -> 'Install Steps' (2 links updated)");
    expect(text()).toBe(
      '# Doc\n- [Setup Guide](#install-steps)\n## Install Steps\nsee [here](#install-steps)\n## Other'
    );
  });

  test('fixLinks false leaves links alone', async () => {
    tiptapClient.createDocument(A, '# Doc\n[a](#doc)\n## X');
    await run({ path: 'doc', newTitle: 'Renamed', fixLinks: false });
    expect(text()).toBe('# Renamed\n[a](#doc)\n## X');
  });

  test('duplicate-heading suffixed anchors are fixed', async () => {
    tiptapClient.createDocument(A, '# A\n## Dup\n# B\n## Dup\n[x](#dup) [y](#dup-1)');
    const out = await run({ path: 'A > Dup', newTitle: 'Other' });
    expect(out).toContain('(2 links updated)');
    expect(text()).toBe('# A\n## Other\n# B\n## Dup\n[x](#other) [y](#dup)');
  });

  test('links inside code fences untouched', async () => {
    tiptapClient.createDocument(A, '# Doc\n## Old\n```\n[x](#old)\n```\n[y](#old)');
    const out = await run({ path: 'old', newTitle: 'New' });
    expect(out).toContain('(1 links updated)');
    expect(text()).toBe('# Doc\n## New\n```\n[x](#old)\n```\n[y](#new)');
  });

  test('unknown path errors', async () => {
    tiptapClient.createDocument(A, '# Doc\n## X');
    await expect(run({ path: 'nope', newTitle: 'Y' })).rejects.toThrow(/heading not found/);
  });

  test('requires newTitle', async () => {
    tiptapClient.createDocument(A, '# Doc');
    await expect(run({ path: 'doc' })).rejects.toThrow(/newTitle/);
  });

  test('undo reverts in one step', async () => {
    tiptapClient.createDocument(A, '# Doc\n## Old\n[y](#old)');
    const before = text();
    await run({ path: 'old', newTitle: 'New' });
    await historyTool.handler({ documentId: A, operation: 'undo' } as never);
    expect(text()).toBe(before);
  });

  test('slug strips inline links and html like GitHub', async () => {
    tiptapClient.createDocument(
      A,
      '# Doc\n## Old\n[x](#old)\n## See [docs](http://u.io) <b>now</b>'
    );
    await run({ path: 'old', newTitle: 'See [docs](http://u.io) <b>now</b>' });
    expect(text()).toContain('[x](#see-docs-now)');
  });

  test('duplicate suffix skips other headings own slugs', async () => {
    tiptapClient.createDocument(A, '# Doc\n## Foo\n## Foo 1\n## Bar\n[l](#bar)');
    await run({ path: 'bar', newTitle: 'Foo' });
    expect(text()).toContain('[l](#foo-2)');
  });

  test('code spans untouched; reference definitions updated', async () => {
    tiptapClient.createDocument(A, '# Doc\n## Old\n`[a](#old)` [b](#old)\n[ref]: #old');
    await run({ path: 'old', newTitle: 'New' });
    expect(text()).toContain('`[a](#old)` [b](#new)\n[ref]: #new');
  });

  test('newTitle with newline rejected', async () => {
    tiptapClient.createDocument(A, '# Doc\n## Old');
    await expect(run({ path: 'old', newTitle: 'a\nb' })).rejects.toThrow('single line');
  });
});
