import type { FastMCP } from 'fastmcp';

type PromptArg = { name: string; description: string; required: true };
type PromptDef = {
  name: string;
  description: string;
  arguments: PromptArg[];
  render: (args: Record<string, string>) => string;
};

const arg = (name: string, description: string): PromptArg => ({
  name,
  description,
  required: true
});

const EDIT_SURGICALLY = (a: Record<string, string>) =>
  `Goal on document "${a.documentId}": ${a.goal}

Edit cheaply, never re-type text you do not change:
1. navigate {operation:"outline"} to see headings.
2. document {operation:"read", heading, maxTokens} for one section, or search {operation:"find_text"} to locate text.
3. edit {operation:"replace_unique", find, with} or "insert_after" with expect {rev} from your last read.
4. Trust the result footer (new rev, changed lines). Do not re-read to verify.
On a rev mismatch, re-read only the affected lines.`;

const RESTRUCTURE = (a: Record<string, string>) =>
  `Goal on document "${a.documentId}": ${a.goal}

Restructure by section, never by re-typing text:
1. navigate {operation:"outline"} to get heading paths.
2. section {operation:"move" | "duplicate" | "swap" | "delete" | "concat" | "split_by_heading"} addresses sections by heading.
3. section {operation:"replace_body"} changes only a section body; "get" reads one.
4. Pass expect {rev}; trust the result footer instead of re-reading.`;

const BULK_RENAME = (a: Record<string, string>) =>
  `Rename ${JSON.stringify(a.from)} to ${JSON.stringify(a.to)} in document "${a.documentId}":
1. edit {operation:"bulk", pattern:${JSON.stringify(a.from)}, replacement:${JSON.stringify(a.to)}, dryRun:true} returns a preview with match count and snippets. It matches case exactly; add caseSensitive:false only if other casings must change too.
2. Check the preview: narrow the pattern or scope if matches look wrong.
3. edit {operation:"bulk_commit", token} applies it, passing the token from the dry run.
Never edit each occurrence by hand.`;

export const PROMPTS: PromptDef[] = [
  {
    name: 'edit-surgically',
    description: 'Cheap workflow: outline, read a section, anchored edit, trust the footer',
    arguments: [arg('documentId', 'Document to edit'), arg('goal', 'What to change')],
    render: EDIT_SURGICALLY
  },
  {
    name: 'restructure-document',
    description: 'Move, duplicate, swap or replace whole sections without re-typing',
    arguments: [arg('documentId', 'Document to restructure'), arg('goal', 'Desired structure')],
    render: RESTRUCTURE
  },
  {
    name: 'bulk-rename',
    description: 'Preview then commit a document-wide replace',
    arguments: [
      arg('documentId', 'Document to edit'),
      arg('from', 'Text to find'),
      arg('to', 'Replacement text')
    ],
    render: BULK_RENAME
  }
];

export function registerPrompts(server: FastMCP): void {
  for (const p of PROMPTS) {
    server.addPrompt({
      name: p.name,
      description: p.description,
      arguments: p.arguments,
      load: async (args) => p.render(args as Record<string, string>)
    });
  }
}
