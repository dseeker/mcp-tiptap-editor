import { z } from 'zod';
import { tiptapGroupedTools } from './tiptap-grouped.js';
import { FastMCP, UserError } from 'fastmcp';
import log from '../utils/logger.js';
import { tiptapClient, onDocumentLifecycle } from '../tiptap/client.js';
import { recordSnapshot, clearRevHistory, getCachedText, cacheText } from './rev-history.js';

onDocumentLifecycle((_event, documentId) => clearRevHistory(documentId));

/** Plain text at the current rev, serialised at most once per (document, rev). */
function textAtCurrentRev(documentId: string): string {
  const rev = tiptapClient.getRevision(documentId);
  const cached = getCachedText(documentId, rev);
  if (cached !== undefined) return cached;
  const text = tiptapClient.getContent(documentId, 'text');
  cacheText(documentId, rev, text);
  return text;
}

type ExecuteHandler = Parameters<FastMCP['addTool']>[0]['execute'];

export interface ToolDefinition {
  name: string;
  description: string;
  inputSchema: z.ZodTypeAny;
  annotations?: Record<string, unknown>;
  handler: (args: never) => Promise<unknown>;
}

const expectSchema = z
  .object({
    rev: z.number().int().optional(),
    text: z.string().optional()
  })
  .optional()
  .describe('Precondition (needs documentId): fail unless doc is at rev, and contains text');

type Expect = { rev?: number; text?: string };
type ToolResult = { content?: Array<{ type: string; text?: string }> };

function withExpectSchema(schema: z.ZodTypeAny): z.ZodTypeAny {
  return schema instanceof z.ZodObject ? schema.extend({ expect: expectSchema }) : schema;
}

function documentExists(documentId: unknown): documentId is string {
  return typeof documentId === 'string' && tiptapClient.listDocuments().includes(documentId);
}

function checkExpectations(documentId: string, expect: Expect): void {
  const current = tiptapClient.getRevision(documentId);
  if (expect.rev !== undefined && expect.rev !== current) {
    throw new UserError(`expect failed: document is at rev ${current}, expected ${expect.rev}`);
  }
  if (
    expect.text !== undefined &&
    !tiptapClient.getContent(documentId, 'text').includes(expect.text)
  ) {
    throw new UserError('expect failed: text not found');
  }
}

interface Span {
  fromLine: number;
  toLine: number;
}

function revisionFooter(documentId: string, span: Span | null, linesDelta: number): string {
  const range = span ? `${span.fromLine}-${span.toLine}` : '?';
  const delta = `${linesDelta >= 0 ? '+' : ''}${linesDelta}`;
  const rev = tiptapClient.getRevision(documentId);
  return `[rev ${rev} | lines ${range} | Δlines ${delta} | hash ${tiptapClient.getContentHash(documentId)}]`;
}

function appendFooter(result: unknown, footer: string): unknown {
  const first = (result as ToolResult)?.content?.find((c) => c.type === 'text');
  if (first && typeof first.text === 'string') {
    first.text += `\n${footer}`;
  }
  return result;
}

/** Adds `expect` preconditions and a revision footer around a tool handler */
export function wrapHandler(handler: (args: never) => Promise<unknown>) {
  return async (rawArgs: Record<string, unknown>, ...rest: unknown[]): Promise<unknown> => {
    const { expect, ...args } = rawArgs ?? {};
    const documentId = args.documentId;
    const tracked = documentExists(documentId);
    if (expect && !tracked) throw new UserError('expect requires an existing documentId');
    if (tracked && expect) checkExpectations(documentId, expect as Expect);
    const before = tracked ? tiptapClient.getRevision(documentId) : 0;
    const linesBefore = tracked ? tiptapClient.getLineCount(documentId) : 0;
    const textBefore = tracked ? textAtCurrentRev(documentId) : '';
    if (tracked) tiptapClient.beginChangeTracking(documentId);
    const footerFor = (id: string, span: Span | null) =>
      revisionFooter(id, span, tiptapClient.getLineCount(id) - linesBefore);
    const finish = (): string | null => {
      if (!tracked) return null;
      const span = tiptapClient.endChangeTracking(documentId);
      const changed = documentExists(documentId) && tiptapClient.getRevision(documentId) !== before;
      if (!changed) return null;
      recordSnapshot(documentId, before, textBefore);
      textAtCurrentRev(documentId);
      return footerFor(documentId, span);
    };
    let result: unknown;
    try {
      result = await (handler as (...a: unknown[]) => Promise<unknown>)(args, ...rest);
    } catch (error) {
      const footer = finish();
      if (!footer) throw error;
      const message = error instanceof Error ? error.message : String(error);
      throw new UserError(`${message}\n${footer}`);
    }
    const footer = finish();
    return footer ? appendFooter(result, footer) : result;
  };
}

// Central tool registry - grouped tools for better AI discoverability
export const toolRegistry: Record<string, ToolDefinition> = Object.fromEntries(
  tiptapGroupedTools.map((tool) => [tool.name, tool])
);

// Helper to register tools with MCP server
export function registerTools(server: FastMCP): void {
  Object.entries(toolRegistry).forEach(([name, tool]) => {
    server.addTool({
      name,
      description: tool.description,
      parameters: withExpectSchema(tool.inputSchema),
      // Conservative hints: every group contains at least one mutating operation.
      annotations: {
        title: `TipTap ${name}`,
        readOnlyHint: false,
        destructiveHint: true,
        idempotentHint: false,
        openWorldHint: false,
        ...tool.annotations
      },
      execute: wrapHandler(tool.handler) as unknown as ExecuteHandler
    });
  });

  log.info(`Registered ${Object.keys(toolRegistry).length} grouped tools`);
}
