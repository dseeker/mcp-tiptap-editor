/**
 * Scale gate driver, bundled and run on node by scale.test.ts: every mutating operation over the
 * whole range of a fixture of argv[2] lines. One JSON line per operation on stdout.
 */
import { tiptapClient } from '../../tiptap/client.js';
import { documentTool } from '../../tools/document.js';
import { editTool } from '../../tools/edit.js';
import { clipboardTool } from '../../tools/clipboard.js';
import { searchTool } from '../../tools/search.js';
import { navigateTool } from '../../tools/navigate.js';
import { structureTool } from '../../tools/structure.js';
import { formatTool } from '../../tools/format.js';
import { sectionTool } from '../../tools/section.js';
import { dataTool } from '../../tools/data.js';
import { historyTool } from '../../tools/history.js';
import { sequenceTool } from '../../tools/sequence.js';

const TOTAL = Number(process.argv[2]);
const ID = 'scale';

/** Half the file is one table and one task list, the rest is small sections with prose and code */
function fixture(): string[] {
  const quarter = Math.floor(TOTAL / 4);
  const lines = ['# Root', '', '## Table', '', '| name | n |', '| --- | --- |'];
  for (let i = 0; i < quarter; i++) lines.push(`| row ${(i * 7919) % quarter} | ${i} |`);
  lines.push('', '## List', '');
  for (let i = 0; i < quarter; i++) lines.push(`- [ ] task ${(i * 7919) % quarter}`);
  lines.push('');
  for (let s = 0; lines.length < TOTAL - 12; s++) {
    lines.push(`## Section ${s}`, '', `Some alpha prose in section ${s}.  `, 'More words here.');
    lines.push('', '', '```', `const x${s} = ${s};`, '```', '');
  }
  while (lines.length < TOTAL - 1) lines.push('tail alpha line');
  lines.push('unique anchor line');
  return lines;
}

const LINES = fixture();
const TEXT = LINES.join('\n');
const LAST = LINES.length;
const all = { startLine: 1, endLine: LAST };
const range = {
  from: { line: 1, column: 1 },
  to: { line: LAST, column: LINES[LAST - 1].length + 1 }
};
const half = Math.floor(LAST / 2);

type Tool = { handler: (args: never) => unknown };
const call = (tool: Tool, operation: string, args: object = {}) =>
  tool.handler({ documentId: ID, operation, ...args } as never);

type Case = { run: () => unknown; content?: string; setup?: () => unknown };
const cases: Record<string, Case> = {};
function add(tool: Tool, name: string, operation: string, args: object, extra: Partial<Case> = {}) {
  cases[name] = { run: () => call(tool, operation, args), ...extra };
}

const patchHunks = () => {
  const body = LINES.map((l) => `-${l}\n+${l}!`).join('\n');
  return `@@ -1,${LAST} +1,${LAST} @@\n${body}\n`;
};

add(documentTool, 'document.set_content', 'set_content', { content: TEXT.toUpperCase() });
add(documentTool, 'document.apply_patch diff', 'apply_patch', { patch: patchHunks() });
add(documentTool, 'document.apply_patch operations', 'apply_patch', {
  patch: {
    operations: LINES.map((l, i) => ({ type: 'replace', line: i + 1, content: `${l}!` }))
  }
});

add(editTool, 'edit.insert_text', 'insert_text', { position: { line: 1, column: 1 }, text: TEXT });
add(editTool, 'edit.delete_range', 'delete_range', { range });
add(editTool, 'edit.replace_range', 'replace_range', { range, text: TEXT.toUpperCase() });
add(editTool, 'edit.replace_all', 'replace_all', { searchText: 'a', replaceText: 'aa' });
add(editTool, 'edit.replace_unique', 'replace_unique', { find: 'unique anchor', with: 'anchor' });
add(editTool, 'edit.insert_before', 'insert_before', { find: 'unique anchor', text: 'x\n' });
add(editTool, 'edit.insert_after', 'insert_after', { find: 'unique anchor', text: '\nx' });
add(editTool, 'edit.insert_lines', 'insert_lines', { line: 1, lines: LINES });
add(editTool, 'edit.delete_lines', 'delete_lines', all);
add(editTool, 'edit.move_lines', 'move_lines', {
  startLine: 1,
  endLine: half,
  targetLine: LAST + 1
});
add(editTool, 'edit.bulk', 'bulk', { pattern: 'row', replacement: 'item', dryRun: false });
let token = '';
cases['edit.bulk_commit'] = {
  setup: async () => {
    const preview = (await call(editTool, 'bulk', { pattern: 'row', replacement: 'item' })) as {
      content: Array<{ text: string }>;
    };
    token = /token: (\S+)/.exec(preview.content[0].text)?.[1] ?? '';
  },
  run: () => call(editTool, 'bulk_commit', { token })
};

add(clipboardTool, 'clipboard.cut_text', 'cut_text', { range });
add(
  clipboardTool,
  'clipboard.paste_text',
  'paste_text',
  { position: { line: 1, column: 1 } },
  {
    setup: () => call(clipboardTool, 'copy_text', { range })
  }
);
add(clipboardTool, 'clipboard.cut_block', 'cut_block', { headingText: 'Root' });
add(
  clipboardTool,
  'clipboard.paste_block',
  'paste_block',
  { line: 1 },
  {
    setup: () => call(clipboardTool, 'copy_block', { headingText: 'Root' })
  }
);

add(searchTool, 'search.format_matches', 'format_matches', { searchText: 'row', format: 'bold' });
add(searchTool, 'search.delete_matches', 'delete_matches', { searchText: 'a' });

add(formatTool, 'format.apply_style', 'apply_style', {
  range: {
    from: { line: LAST, column: 1 },
    to: { line: LAST, column: LINES[LAST - 1].length + 1 }
  },
  format: 'bold'
});
add(formatTool, 'format.apply_heading', 'apply_heading', { line: LAST, format: 'h2' });
add(formatTool, 'format.convert_levels', 'convert_levels', { fromLevel: 2, toLevel: 3 });
add(formatTool, 'format.indent', 'indent', all);
add(formatTool, 'format.dedent', 'dedent', all, { content: LINES.map((l) => `  ${l}`).join('\n') });
add(formatTool, 'format.to_list', 'to_list', { ...all, listType: 'numbered' });
add(formatTool, 'format.toggle_list_type', 'toggle_list_type', all, {
  content: LINES.map((l) => `- ${l}`).join('\n')
});
add(formatTool, 'format.wrap_quote', 'wrap_quote', all);
add(formatTool, 'format.extract_quote', 'extract_quote', all, {
  content: LINES.map((l) => `> ${l}`).join('\n')
});
for (const op of ['uppercase', 'lowercase', 'titlecase', 'camelcase']) {
  add(formatTool, `format.${op}`, op, { range });
}
for (const op of ['snakecase', 'kebabcase', 'slugify', 'reverse']) {
  add(formatTool, `format.${op}`, op, { range });
}
add(formatTool, 'format.sort_lines', 'sort_lines', all);
add(formatTool, 'format.deduplicate_lines', 'deduplicate_lines', all);
add(formatTool, 'format.normalize_whitespace', 'normalize_whitespace', {});
add(formatTool, 'format.trim_trailing', 'trim_trailing', {});
add(formatTool, 'format.ensure_newline', 'ensure_newline', {});
add(formatTool, 'format.toggle_comment', 'toggle_comment', all);

add(navigateTool, 'navigate.move_block', 'move_block', { headingText: 'Table', targetLine: LAST });

add(structureTool, 'structure.validate autofix', 'validate', { autofix: true });
add(structureTool, 'structure.auto_format_code', 'auto_format_code', {});
add(structureTool, 'structure.update_toc', 'update_toc', { insertLine: 2 });

add(sectionTool, 'section.replace_body', 'replace_body', { path: 'Root', text: TEXT });
add(sectionTool, 'section.delete', 'delete', { path: 'Root' });
add(sectionTool, 'section.move', 'move', { path: 'Table', atEnd: true });
add(sectionTool, 'section.duplicate', 'duplicate', { path: 'Root', newTitle: 'Copy' });
add(sectionTool, 'section.swap', 'swap', { path: 'Table', with: 'List' });
add(sectionTool, 'section.rename', 'rename', { path: 'Table', newTitle: 'Grid' });
add(
  sectionTool,
  'section.concat',
  'concat',
  { fromDocumentIds: ['other'] },
  {
    setup: () => tiptapClient.createDocument('other', TEXT)
  }
);
add(sectionTool, 'section.split_by_heading', 'split_by_heading', { level: 1, idPrefix: 'part' });

add(dataTool, 'data.set_cell', 'set_cell', { row: 1, col: 'name', value: 'z' });
add(dataTool, 'data.add_row', 'add_row', { values: ['z', '1'] });
add(dataTool, 'data.delete_row', 'delete_row', { row: 1 });
add(dataTool, 'data.sort_by', 'sort_by', { col: 'name' });
add(dataTool, 'data.list_add_item', 'list_add_item', { text: 'z', within: 'List' });
add(dataTool, 'data.list_toggle_task', 'list_toggle_task', { within: 'List', item: 1 });
add(dataTool, 'data.list_sort', 'list_sort', { within: 'List' });

const edited = () => call(formatTool, 'indent', all);
add(historyTool, 'history.undo', 'undo', {}, { setup: edited });
add(
  historyTool,
  'history.redo',
  'redo',
  {},
  {
    setup: async () => {
      await edited();
      await call(historyTool, 'undo');
    }
  }
);
add(
  historyTool,
  'history.revert',
  'revert',
  { name: 'c' },
  {
    setup: async () => {
      await call(historyTool, 'checkpoint', { name: 'c' });
      await edited();
    }
  }
);

cases['execute_sequence mapped bulk'] = {
  run: () =>
    sequenceTool.handler({
      documentId: ID,
      mode: 'mapped',
      operations: [
        {
          tool: 'edit',
          operation: 'bulk',
          params: { pattern: 'row', replacement: 'item', dryRun: false }
        }
      ]
    })
};

for (const [name, { run, setup, content = TEXT }] of Object.entries(cases)) {
  tiptapClient.listDocuments().forEach((id) => tiptapClient.deleteDocument(id));
  process.stdout.write(`${JSON.stringify({ start: name })}\n`);
  let error: string | undefined;
  let ms = 0;
  try {
    tiptapClient.createDocument(ID, content);
    await setup?.();
    const started = performance.now();
    await run();
    ms = Math.round(performance.now() - started);
  } catch (e) {
    error = e instanceof Error ? e.message.slice(0, 300) : String(e);
  }
  process.stdout.write(`${JSON.stringify({ name, ms, error })}\n`);
}
