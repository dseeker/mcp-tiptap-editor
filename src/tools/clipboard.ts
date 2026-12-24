/**
 * Clipboard Tool Group - Cut/copy/paste operations
 * Operations: cut_text, copy_text, paste_text, cut_block, copy_block, paste_block
 */

import { z } from 'zod';
import { errorMessage } from '../utils/error-message.js';
import { UserError } from 'fastmcp';
import { onDocumentLifecycle, parseHeadings, tiptapClient } from '../tiptap/client.js';
import { assertLines } from '../tiptap/coords.js';
import { resolveAnchor } from './anchor.js';
import { cutAway, cutShort, isBlock, paste, transfer, type Selection } from './transfer.js';
import { receipt } from './changes.js';
import { bodyOf } from './section.js';
import { checkParams, type ParamTable, type RequiredParams } from './validate.js';

// Define range schema
const PositionSchema = z
  .object({
    line: z.number(),
    column: z.number()
  })
  .strict();

const RangeSchema = z
  .object({
    from: PositionSchema,
    to: PositionSchema
  })
  .strict();

/** haiku sometimes sends the value with its quotes: "\"end\"" */
const AtSchema = z.preprocess(
  (value) => (typeof value === 'string' ? value.replace(/^"|"$/g, '') : value),
  z.enum(['start', 'end'])
);

const REQUIRED: RequiredParams = {
  cut_block: ['headingText'],
  copy_block: ['headingText'],
  paste_block: ['line']
};

const SOURCE = ['range', 'startLine', 'endLine', 'find', 'through', 'within'];
const DESTINATION = ['into', 'at', 'after', 'occurrence', 'toDocumentId'];

const PARAMS: ParamTable = {
  required: REQUIRED,
  optional: {
    cut_text: [...SOURCE, ...DESTINATION],
    copy_text: [...SOURCE, ...DESTINATION],
    paste_text: ['position', ...DESTINATION, 'within'],
    cut_block: ['level'],
    copy_block: ['level']
  }
};

const inputSchema = z.object({
  documentId: z.string(),
  operation: z.enum([
    'cut_text',
    'copy_text',
    'paste_text',
    'cut_block',
    'copy_block',
    'paste_block'
  ]),

  // Operation-specific parameters (all optional)
  startLine: z.number().optional(),
  endLine: z.number().optional(),
  find: z.string().optional(),
  through: z.string().optional(),
  within: z.string().optional(),
  into: z.array(z.string()).optional().describe('heading paths'),
  at: AtSchema.optional().describe('default end'),
  after: z.string().optional(),
  occurrence: z.number().optional(),
  toDocumentId: z.string().optional(),
  range: RangeSchema.optional(),
  position: PositionSchema.optional(),
  headingText: z.string().optional(),
  level: z.number().min(1).max(6).optional(),
  line: z.number().optional()
});
type Args = Required<z.infer<typeof inputSchema>>; // required params are checked by checkParams at runtime

/** The text a cut or copy names: by lines, by its quoted start and end, or by range */
function selectionOf(args: Args): Selection {
  const { documentId, range, startLine, endLine, find, through, within } = args;
  const lines = startLine != null || endLine != null;
  if ([range != null, lines, find != null].filter(Boolean).length !== 1) {
    throw new UserError(
      `clipboard.${args.operation} requires: one source: startLine and endLine, find (and through), or range`
    );
  }
  if (find == null && (through != null || within != null)) {
    throw new UserError('through and within need find');
  }
  if (find != null) return resolveAnchor(documentId, { find, through, within });
  if (!lines) return range;
  assertLines(startLine, endLine ?? startLine, tiptapClient.getLineCount(documentId));
  const last = endLine ?? startLine;
  const { length } = tiptapClient.getLines(documentId, last, last)[0];
  return { from: { line: startLine, column: 1 }, to: { line: last, column: length + 1 } };
}

/** `at: end` alone: the end of the document */
const hasDestination = ({ into, at, after, toDocumentId }: Args): boolean =>
  Boolean(into?.length) || at === 'end' || after != null || toDocumentId != null;

function assertDestination({ into, at, after, occurrence }: Args): void {
  if (at === 'start' && !into?.length) throw new UserError('at start needs into');
  if (occurrence != null && after == null) throw new UserError('occurrence needs after');
  if (after != null && into?.length) throw new UserError('pass into or after, not both');
}

/** What was last copied as whole lines, per document: pasted as a block, not into a line */
const blocks = new Map<string, string>();
onDocumentLifecycle((_event, documentId) => blocks.delete(documentId));

function cutOrCopy(args: Args): string {
  const { documentId, operation, range } = args;
  const cut = operation === 'cut_text';
  assertDestination(args);
  const selection = selectionOf(args);
  const { from, to } = selection;
  const whole = isBlock(documentId, selection);
  const text = tiptapClient.copyText(documentId, selection);
  if (whole) blocks.set(documentId, text);
  else blocks.delete(documentId);
  if (hasDestination(args)) {
    // for a cut or copy `within` narrows the source
    return transfer(documentId, selection, { ...args, within: undefined }, cut);
  }
  const missing = cutShort(documentId, selection);
  const hint = range == null ? nextStep(documentId, text) : '';
  let left = '';
  if (cut && range != null) tiptapClient.deleteRange(documentId, range);
  else if (cut) left = `; ${cutAway(documentId, selection)}`;
  return `${cut ? 'Cut' : 'Copied'} text from ${from.line}:${from.column} to ${to.line}:${to.column} (${text.length} characters)${left}${missing}${hint}`;
}

/** How to go on in one call, said where the choice is made */
function nextStep(documentId: string, copied: string): string {
  const others = tiptapClient.listDocuments().length > 1;
  if (others && copied.trim() === tiptapClient.getContent(documentId, 'text').trim()) {
    return '\nTo append whole files, section concat (documentId: target, fromDocumentIds: [...]) needs one call for all.';
  }
  const elsewhere = others ? `; into another file: documentId '${documentId}' + toDocumentId` : '';
  return `\nNext: paste_text with into (all headings at once) or after${elsewhere}`;
}

/** A section to another place in one call is what the section tool does */
function assertNotSectionCopy({ operation, headingText, into, toDocumentId }: Args): void {
  if (!/^(cut|copy)_block$/.test(operation) || (into == null && toDocumentId == null)) return;
  const verb = operation === 'cut_block' ? 'move' : 'duplicate';
  const target = toDocumentId ? `, toDocumentId '${toDocumentId}', atEnd true` : '';
  throw new UserError(
    `clipboard.${operation} does not use: into, toDocumentId; nothing applied. In one call: section ${verb}, path '${headingText}'${target} (or before/after a heading)`
  );
}

function clipboardHint(documentId: string): string {
  const holder = tiptapClient.listDocuments().find((id) => tiptapClient.getClipboard(id));
  return holder && holder !== documentId
    ? `; each document has its own, and '${holder}' has a copy`
    : '';
}

function pasteText(args: Args): string {
  const { documentId, position, into, at, after, toDocumentId } = args;
  assertDestination(args);
  const byPosition = position != null;
  if (byPosition ? Boolean(into?.length) || at != null || after != null : !hasDestination(args)) {
    throw new UserError(
      'clipboard.paste_text requires: one of position, into, after, or toDocumentId alone'
    );
  }
  const text = tiptapClient.getClipboard(documentId);
  if (!text) {
    const hint = clipboardHint(documentId);
    const next = hint && `: call this with its documentId, and toDocumentId '${documentId}'`;
    throw new UserError(`Clipboard is empty${hint}${next}`);
  }
  if (!byPosition) {
    const whole = text.includes('\n') || blocks.get(documentId) === text;
    return paste(documentId, text, whole, args);
  }
  if (toDocumentId) tiptapClient.insertText(toDocumentId, position, text);
  else tiptapClient.pasteText(documentId, position);
  const where = toDocumentId ? ` in '${toDocumentId}'` : '';
  return `Pasted text at ${position.line}:${position.column}${where}`;
}

export const clipboardTool = {
  name: 'clipboard',
  description: `Copy or cut existing text and place it elsewhere in one call, instead of typing it again.
copy_text/cut_text: source is startLine+endLine, find (quoted start) + through (quoted end), or range. Destination is into (one or several headings, at their start or end) or after (quoted text); in another file with toDocumentId (new file ok; alone: at its end). Blank lines and spaces around it are handled. Without destination: kept for paste_text, same destinations or position.
A whole section: use the section tool; *_block needs several calls.`,

  inputSchema,
  params: PARAMS,

  handler: async (args: Args) => {
    assertNotSectionCopy(args);
    checkParams('clipboard', args, PARAMS);
    if (args.at != null) args = { ...args, at: AtSchema.parse(args.at) };
    try {
      const { documentId, operation } = args;

      switch (operation) {
        case 'cut_text':
        case 'copy_text':
          return { content: [{ type: 'text', text: cutOrCopy(args) }] };

        case 'paste_text':
          return { content: [{ type: 'text', text: pasteText(args) }] };

        case 'cut_block': {
          const { headingText, level } = args;
          if (!headingText) throw new Error('headingText is required for cut_block');

          const before = bodyOf(documentId).lines;
          const block = tiptapClient.cutBlock(documentId, headingText, level);
          const proof = receipt('cut', block, { before, after: bodyOf(documentId).lines });

          return {
            content: [
              {
                type: 'text',
                text: `Cut block "${parseHeadings(block)[0].text}" (${block.length} lines) to clipboard${proof}`
              }
            ]
          };
        }

        case 'copy_block': {
          const { headingText, level } = args;
          if (!headingText) throw new Error('headingText is required for copy_block');

          const block = tiptapClient.copyBlock(documentId, headingText, level);

          return {
            content: [
              {
                type: 'text',
                text: `Copied block "${parseHeadings(block)[0].text}" (${block.length} lines) to clipboard`
              }
            ]
          };
        }

        case 'paste_block': {
          const { line } = args;
          if (!tiptapClient.getClipboard(documentId)) {
            const hint = clipboardHint(documentId);
            const next =
              hint && `: use section duplicate or move with toDocumentId '${documentId}'`;
            throw new UserError(`Clipboard is empty${hint}${next}`);
          }

          const before = bodyOf(documentId).lines;
          const block = tiptapClient.getClipboard(documentId)!.split('\n');
          tiptapClient.pasteBlock(documentId, line);
          const proof = receipt('paste', block, { before, after: bodyOf(documentId).lines });

          return {
            content: [
              {
                type: 'text',
                text: `Pasted block at line ${line}${proof}`
              }
            ]
          };
        }

        default:
          throw new Error(`Unknown operation: ${operation}`);
      }
    } catch (error) {
      throw new UserError(`Error in clipboard.${args.operation}: ${errorMessage(error)}`);
    }
  }
};
