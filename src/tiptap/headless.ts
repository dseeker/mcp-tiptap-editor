/**
 * DOM-free document engine: a ProseMirror EditorState per document.
 * The schema mirrors the TipTap v2 StarterKit + TextAlign schema this server used before
 * (same node/mark names, attrs and order) so getContent('json') output is unchanged.
 */

import { Schema, type Node as PMNode, type NodeSpec } from '@tiptap/pm/model';
import { EditorState, type Plugin, type Transaction } from '@tiptap/pm/state';
import { closeHistory, history, undo, redo } from '@tiptap/pm/history';

const textAlign = { textAlign: { default: null } };

const nodes: Record<string, NodeSpec> = {
  paragraph: { content: 'inline*', group: 'block', attrs: textAlign },
  blockquote: { content: 'block+', group: 'block', defining: true },
  bulletList: { content: 'listItem+', group: 'block list' },
  codeBlock: {
    content: 'text*',
    group: 'block',
    marks: '',
    code: true,
    defining: true,
    attrs: { language: { default: null } }
  },
  doc: { content: 'block+' },
  hardBreak: { group: 'inline', inline: true, selectable: false },
  heading: {
    content: 'inline*',
    group: 'block',
    defining: true,
    attrs: { ...textAlign, level: { default: 1 } }
  },
  horizontalRule: { group: 'block' },
  listItem: { content: 'paragraph block*', defining: true },
  orderedList: {
    content: 'listItem+',
    group: 'block list',
    attrs: { start: { default: 1 }, type: { default: null } }
  },
  text: { group: 'inline' }
};

export const schema = new Schema({
  topNode: 'doc',
  nodes,
  marks: { bold: {}, code: { excludes: '_' }, italic: {}, strike: {} }
});

export type TransactionListener = (tr: Transaction) => void;

/** One document: immutable EditorState swapped on every dispatch, plus a transaction hook. */
export class DocHandle {
  state: EditorState;
  private listener: TransactionListener = () => {};

  constructor(doc: PMNode, plugins: Plugin[]) {
    this.state = EditorState.create({
      doc,
      plugins: [...plugins, history({ depth: 100, newGroupDelay: 500 })]
    });
  }

  onTransaction(listener: TransactionListener): void {
    this.listener = listener;
  }

  dispatch = (tr: Transaction): void => {
    // Rewriting content with itself is no edit: no rev, no undo step, redo stays
    if (tr.docChanged && tr.doc.eq(tr.before)) return;
    this.state = this.state.apply(tr);
    this.listener(tr);
  };

  /**
   * Replace the whole content in one (undoable) transaction, like TipTap's setContent.
   * `newUndoStep` keeps it from merging with an edit made just before.
   */
  setDoc(doc: PMNode, newUndoStep = false): void {
    const tr = this.state.tr.replaceWith(0, this.state.doc.content.size, doc.content);
    this.dispatch(newUndoStep ? closeHistory(tr) : tr);
  }

  canUndo(): boolean {
    return undo(this.state);
  }

  canRedo(): boolean {
    return redo(this.state);
  }

  undo(): boolean {
    return undo(this.state, this.dispatch);
  }

  redo(): boolean {
    return redo(this.state, this.dispatch);
  }
}

// ---------------------------------------------------------------------------
// HTML out: same markup TipTap's getHTML produced for this schema
// ---------------------------------------------------------------------------

const escapeText = (s: string) =>
  s
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/\u00a0/g, '&nbsp;');
const escapeAttr = (s: string) => escapeText(s).replace(/"/g, '&quot;');

const MARK_TAGS: Record<string, string> = {
  bold: 'strong',
  code: 'code',
  italic: 'em',
  strike: 's'
};

function alignAttr(node: PMNode): string {
  const align = node.attrs.textAlign;
  return align ? ` style="text-align: ${escapeAttr(String(align))};"` : '';
}

function inlineToHtml(node: PMNode): string {
  let out = '';
  node.forEach((child) => {
    if (child.type.name === 'hardBreak') {
      out += '<br>';
      return;
    }
    const tags = child.marks.map((m) => MARK_TAGS[m.type.name]).filter(Boolean);
    out +=
      tags.map((t) => `<${t}>`).join('') +
      escapeText(child.text ?? '') +
      [...tags]
        .reverse()
        .map((t) => `</${t}>`)
        .join('');
  });
  return out;
}

function blocksToHtml(node: PMNode): string {
  let out = '';
  node.forEach((child) => (out += blockToHtml(child)));
  return out;
}

function blockToHtml(node: PMNode): string {
  const a = node.attrs;
  switch (node.type.name) {
    case 'paragraph':
      return `<p${alignAttr(node)}>${inlineToHtml(node)}</p>`;
    case 'heading':
      return `<h${a.level}${alignAttr(node)}>${inlineToHtml(node)}</h${a.level}>`;
    case 'blockquote':
      return `<blockquote>${blocksToHtml(node)}</blockquote>`;
    case 'bulletList':
      return `<ul>${blocksToHtml(node)}</ul>`;
    case 'orderedList': {
      const start = a.start !== 1 ? ` start="${a.start}"` : '';
      const type = a.type ? ` type="${escapeAttr(String(a.type))}"` : '';
      return `<ol${start}${type}>${blocksToHtml(node)}</ol>`;
    }
    case 'listItem':
      return `<li>${blocksToHtml(node)}</li>`;
    case 'codeBlock': {
      const cls = a.language ? ` class="language-${escapeAttr(String(a.language))}"` : '';
      return `<pre><code${cls}>${escapeText(node.textContent)}</code></pre>`;
    }
    case 'horizontalRule':
      return '<hr>';
    default:
      return '';
  }
}

export function docToHtml(doc: PMNode): string {
  return blocksToHtml(doc);
}

// ---------------------------------------------------------------------------
// HTML in: small tag parser for the subset this schema represents (no DOM).
// Unknown tags are ignored (their text is kept); entities are decoded.
// ---------------------------------------------------------------------------

interface JsonNode {
  type: string;
  attrs?: Record<string, unknown>;
  content?: JsonNode[];
  text?: string;
  marks?: Array<{ type: string }>;
}

const BLOCK_TAGS: Record<string, string> = {
  p: 'paragraph',
  blockquote: 'blockquote',
  ul: 'bulletList',
  ol: 'orderedList',
  li: 'listItem',
  pre: 'codeBlock'
};
const INLINE_MARKS: Record<string, string> = {
  strong: 'bold',
  b: 'bold',
  em: 'italic',
  i: 'italic',
  s: 'strike',
  del: 'strike',
  strike: 'strike',
  code: 'code'
};
const BLOCK_CONTAINERS = new Set(['doc', 'blockquote', 'listItem']);
const NAMED_ENTITIES: Record<string, string> = {
  amp: '&',
  lt: '<',
  gt: '>',
  quot: '"',
  apos: "'",
  nbsp: '\u00a0'
};

function decodeEntities(s: string): string {
  return s.replace(/&(#x[0-9a-f]+|#\d+|[a-z]+);/gi, (m, e: string) => {
    if (e[0] === '#') {
      const code = e[1] === 'x' || e[1] === 'X' ? parseInt(e.slice(2), 16) : parseInt(e.slice(1));
      return Number.isFinite(code) ? String.fromCodePoint(code) : m;
    }
    return NAMED_ENTITIES[e.toLowerCase()] ?? m;
  });
}

function parseAttrs(raw: string): Record<string, string> {
  const attrs: Record<string, string> = {};
  for (const m of raw.matchAll(/([^\s=/]+)(?:\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s>]+)))?/g)) {
    attrs[m[1].toLowerCase()] = decodeEntities(m[2] ?? m[3] ?? m[4] ?? '');
  }
  return attrs;
}

function blockAttrs(
  tag: string,
  attrs: Record<string, string>
): Record<string, unknown> | undefined {
  const align = /text-align:\s*([a-z]+)/i.exec(attrs.style ?? '')?.[1] ?? null;
  if (tag === 'p') return { textAlign: align };
  if (/^h[1-6]$/.test(tag)) return { textAlign: align, level: Number(tag[1]) };
  if (tag === 'ol')
    return { start: attrs.start ? Number(attrs.start) : 1, type: attrs.type ?? null };
  if (tag === 'pre') return { language: null };
  return undefined;
}

/** Wrap stray inline nodes of block containers in paragraphs; give empty containers a child. */
function normalize(node: JsonNode): JsonNode {
  if (!node.content) return node;
  const content = node.content.map(normalize);
  if (BLOCK_CONTAINERS.has(node.type) || node.type.endsWith('List')) {
    const fixed: JsonNode[] = [];
    let run: JsonNode[] | null = null;
    for (const child of content) {
      const inline = child.type === 'text' || child.type === 'hardBreak';
      const wrapper = node.type.endsWith('List') ? 'listItem' : 'paragraph';
      if (inline || (wrapper === 'listItem' && child.type !== 'listItem')) {
        if (!run) fixed.push({ type: wrapper, content: (run = []) });
        run.push(child);
      } else {
        run = null;
        fixed.push(child);
      }
    }
    if (fixed.length === 0) fixed.push({ type: 'paragraph', attrs: { textAlign: null } });
    return normalize2({ ...node, content: fixed });
  }
  return { ...node, content };
}

/** Second pass for wrappers created by normalize (listItem must start with a paragraph). */
function normalize2(node: JsonNode): JsonNode {
  const content = node.content?.map((c) =>
    c.type === 'listItem' && c.content?.[0]?.type !== 'paragraph'
      ? normalize({ ...c, content: [{ type: 'paragraph', content: [] }, ...(c.content ?? [])] })
      : c.type === 'paragraph' && !c.attrs
        ? { ...c, attrs: { textAlign: null } }
        : c
  );
  return { ...node, content };
}

export function htmlToDoc(html: string): PMNode {
  const root: JsonNode = { type: 'doc', content: [] };
  const stack: Array<{ tag: string; node: JsonNode }> = [{ tag: '', node: root }];
  const marks: Array<{ tag: string; type: string }> = [];
  let inPre = false;
  const top = () => stack[stack.length - 1].node;
  const lastText = (): string => {
    const content = top().content ?? [];
    return content.length ? (content[content.length - 1].text ?? 'x') : '';
  };

  const pushText = (raw: string) => {
    let text = decodeEntities(raw);
    if (!inPre) {
      text = text.replace(/[ \t\r\n\f]+/g, ' ');
      const container = top().type;
      if (text === ' ' && (BLOCK_CONTAINERS.has(container) || container.endsWith('List'))) return;
      const prev = lastText();
      if (text.startsWith(' ') && (prev === '' || prev.endsWith(' '))) text = text.slice(1);
      if (!text) return;
    }
    const node: JsonNode = { type: 'text', text };
    if (marks.length && !inPre) {
      node.marks = [...new Set(marks.map((m) => m.type))]
        .sort((x, y) => Object.keys(schema.marks).indexOf(x) - Object.keys(schema.marks).indexOf(y))
        .map((type) => ({ type }));
    }
    (top().content ??= []).push(node);
  };

  const closeBlock = (tag: string) => {
    const index = stack.map((s) => s.tag).lastIndexOf(tag);
    if (index <= 0) return;
    while (stack.length > index) {
      const { node } = stack.pop()!;
      const last = node.content?.[node.content.length - 1];
      if (last?.text !== undefined && node.type !== 'codeBlock') {
        last.text = last.text.replace(/ +$/, '');
        if (!last.text) node.content!.pop();
      }
    }
    if (tag === 'pre') inPre = false;
  };

  const openHeading = (fallback: string) =>
    [...stack].reverse().find((s) => s.node.type === 'heading')?.tag ?? fallback;

  for (const m of html.matchAll(
    /<!--[\s\S]*?-->|<(\/?)([a-zA-Z][a-zA-Z0-9]*)([^>]*)>|([^<]+|<)/g
  )) {
    if (m[4] !== undefined) {
      pushText(m[4]);
      continue;
    }
    if (!m[2]) continue; // comment
    const closing = m[1] === '/';
    const tag = m[2].toLowerCase();
    const attrs = parseAttrs(m[3]);
    const blockType = BLOCK_TAGS[tag] ?? (/^h[1-6]$/.test(tag) ? 'heading' : undefined);
    if (blockType) {
      const heading = /^h[1-6]$/.test(tag);
      if (closing) {
        // as in browsers, any </hN> ends the open heading
        closeBlock(heading ? openHeading(tag) : tag);
        continue;
      }
      // blocks cannot nest inside a paragraph or heading
      closeBlock('p');
      closeBlock(openHeading(tag));
      const node: JsonNode = { type: blockType, content: [] };
      const nodeAttrs = blockAttrs(tag, attrs);
      if (nodeAttrs) node.attrs = nodeAttrs;
      (top().content ??= []).push(node);
      stack.push({ tag, node });
      if (tag === 'pre') inPre = true;
    } else if (tag === 'br' && !closing) {
      if (inPre) pushText('\n');
      else (top().content ??= []).push({ type: 'hardBreak' });
    } else if (tag === 'hr' && !closing) {
      closeBlock('p');
      (top().content ??= []).push({ type: 'horizontalRule' });
    } else if (inPre && tag === 'code' && !closing) {
      const language = /(?:^|\s)language-(\S+)/.exec(attrs.class ?? '')?.[1];
      if (language) top().attrs = { language };
    } else if (INLINE_MARKS[tag] && !inPre) {
      if (!closing) marks.push({ tag, type: INLINE_MARKS[tag] });
      else {
        const i = marks.map((x) => x.tag).lastIndexOf(tag);
        if (i >= 0) marks.splice(i, 1);
      }
    }
  }
  while (stack.length > 1) closeBlock(stack[stack.length - 1].tag);

  const doc = schema.nodeFromJSON(normalize(root));
  doc.check();
  return doc;
}
