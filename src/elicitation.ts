/** Asks the user to confirm destructive work through MCP elicitation, when the client supports it. */
import { UserError, type FastMCP, type FastMCPSession } from 'fastmcp';

// fastmcp awaits the client's listRoots() answer before it emits `connect`.
const SESSION_WAIT_MS = 5000;
// Below the usual 60 s tool-call timeout, so the call still answers when the prompt is ignored.
const DEFAULT_PROMPT_TIMEOUT_MS = 45_000;

/** A question the user must accept before the work runs */
export interface Confirmation {
  question: string;
  /** Runs when the confirmation fails, so the refused work cannot simply be retried */
  onRefused: () => void;
}

let connected: Promise<FastMCPSession> | undefined;

/** fastmcp does not pass the session to `execute`, so remember the (single) STDIO session here. */
export function enableElicitation(server: FastMCP): void {
  connected = new Promise((resolve) => {
    server.once('connect', ({ session }) => resolve(session as FastMCPSession));
  });
}

// Read per prompt: dotenv loads after this module.
const promptTimeoutMs = () =>
  Number(process.env.TIPTAP_ELICIT_TIMEOUT_MS) || DEFAULT_PROMPT_TIMEOUT_MS;

async function waitForSession(): Promise<FastMCPSession | undefined> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  const giveUp = new Promise<undefined>((resolve) => {
    timer = setTimeout(() => resolve(undefined), SESSION_WAIT_MS);
  });
  try {
    return await Promise.race([connected, giveUp]);
  } finally {
    clearTimeout(timer);
  }
}

async function isAccepted(session: FastMCPSession, message: string): Promise<boolean> {
  const answer = await session.server.elicitInput(
    {
      message,
      requestedSchema: {
        type: 'object',
        properties: { confirm: { type: 'boolean', title: 'Confirm', default: true } },
        required: ['confirm']
      }
    },
    { timeout: promptTimeoutMs() }
  );
  return answer.action === 'accept' && answer.content?.confirm === true;
}

/**
 * Fails closed: once the client declared elicitation, anything but an explicit yes (refusal, timeout,
 * error, disconnect, malformed answer) throws. Proceeds only if the client never declared it, or if
 * no session is known after SESSION_WAIT_MS.
 */
export async function confirmWithUser({ question, onRefused }: Confirmation): Promise<void> {
  if (!connected) return;
  const session = await waitForSession();
  const elicitation = session?.server.getClientCapabilities()?.elicitation;
  // `elicitation: {}` means form mode (spec back-compat); url-only clients cannot show our form
  if (
    !elicitation ||
    (elicitation.url && !elicitation.form && Object.keys(elicitation).length === 1)
  )
    return;
  if (await isAccepted(session, question).catch(() => false)) return;
  onRefused();
  throw new UserError('commit not confirmed');
}
