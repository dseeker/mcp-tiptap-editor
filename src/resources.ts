/** Read-only MCP resources over the open documents. */
import type { FastMCP } from 'fastmcp';
import { tiptapClient } from './tiptap/client.js';
import { buildOutline } from './tools/navigate.js';
import { sectionText } from './tools/section.js';

const DOC_URI = 'tiptap://doc/{documentId}';
const MAX_CHARS = 20_000;
const MAX_COMPLETIONS = 100; // MCP limit per response

type TemplateArgs = Record<string, unknown>;

// A raw (unencoded) comma in the URI makes the template parser return an array.
const asText = (value: unknown): string => String(value);

const capped = (text: string): string =>
  text.length <= MAX_CHARS
    ? text
    : `${text.slice(0, MAX_CHARS)}\n[truncated at ${MAX_CHARS} chars; use document.read {heading|maxTokens|cursor} for the rest]`;

function listDocuments(): string {
  const ids = tiptapClient.listDocuments();
  if (ids.length === 0) return 'No open documents';
  return ids.map((id) => `${id}: ${tiptapClient.getLineCount(id)} lines`).join('\n');
}

async function completeDocumentId(value: string) {
  const ids = tiptapClient.listDocuments().filter((id) => id.startsWith(value));
  return { values: ids.slice(0, MAX_COMPLETIONS), total: ids.length };
}

const documentIdArg = {
  name: 'documentId',
  description: 'Open document id, URL-encoded',
  required: true,
  complete: completeDocumentId
};

const pathArg = {
  name: 'path',
  description: "URL-encoded heading path, 'Parent > Child'",
  required: true
};

export function registerResources(server: FastMCP): void {
  server.addResource({
    uri: 'tiptap://documents',
    name: 'Open documents',
    description: 'Ids and line counts of the open documents',
    mimeType: 'text/plain',
    load: async () => ({ text: listDocuments() })
  });

  // The first matching template wins and {documentId} also matches '/': most specific first.
  server.addResourceTemplate({
    uriTemplate: `${DOC_URI}/section/{path}`,
    name: 'Document section',
    description: 'Body of one section, without its heading line',
    mimeType: 'text/markdown',
    arguments: [documentIdArg, pathArg],
    load: async (args: TemplateArgs) => ({
      text: capped(sectionText(asText(args.documentId), asText(args.path), true))
    })
  });
  server.addResourceTemplate({
    uriTemplate: `${DOC_URI}/outline`,
    name: 'Document outline',
    description: 'Heading map with line numbers, word counts and hashes',
    mimeType: 'text/plain',
    arguments: [documentIdArg],
    load: async (args: TemplateArgs) => ({ text: buildOutline(asText(args.documentId)) })
  });
  server.addResourceTemplate({
    uriTemplate: DOC_URI,
    name: 'Document',
    description: 'Full text of an open document',
    mimeType: 'text/markdown',
    arguments: [documentIdArg],
    load: async (args: TemplateArgs) => ({
      text: capped(tiptapClient.getContent(asText(args.documentId), 'text'))
    })
  });
}
