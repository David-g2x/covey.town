import Express from 'express';
import Player from '../lib/Player';
import TownsStore from '../lib/TownsStore';
import buildActivitySnapshot from '../town/npc/ActivitySnapshot';
import { TURN_LIMIT_MESSAGE } from '../town/npc/NpcTurnLimiter';
import Town from '../town/Town';
import { ChatMessage, ClaudeError, StreamReply, streamClaudeReply } from './ClaudeClient';
import { buildSystemPrompt } from './PromptBuilder';

export const MAX_MESSAGES = 20;
export const MAX_MESSAGE_LENGTH = 2000;
export const FALLBACK_MESSAGE = 'I lost my train of thought! Ask me again in a moment.';

/**
 * Validates the conversation sent by the client, returning the messages or an error message.
 * Clients may only send user and assistant turns: the system prompt is always set by the server,
 * so players cannot override the NPC's instructions.
 */
export function parseMessages(body: unknown): ChatMessage[] | string {
  const messages = (body as { messages?: unknown } | undefined)?.messages;
  if (!Array.isArray(messages) || messages.length === 0) {
    return 'messages must be a non-empty array';
  }
  if (messages.length > MAX_MESSAGES) {
    return `messages may contain at most ${MAX_MESSAGES} entries`;
  }
  for (const message of messages) {
    if (message?.role !== 'user' && message?.role !== 'assistant') {
      return 'each message role must be "user" or "assistant"';
    }
    if (typeof message.content !== 'string' || message.content.trim().length === 0) {
      return 'each message content must be a non-empty string';
    }
    if (message.content.length > MAX_MESSAGE_LENGTH) {
      return `each message content may be at most ${MAX_MESSAGE_LENGTH} characters`;
    }
  }
  if (messages[0].role !== 'user' || messages[messages.length - 1].role !== 'user') {
    return 'the first and last messages must be from the user';
  }
  return messages.map(({ role, content }) => ({ role, content }));
}

/**
 * The town the request names and the player sending it, if that player is in the town, so only
 * they can use the LLM; undefined otherwise
 */
function playerInTown(req: Express.Request): { town: Town; player: Player } | undefined {
  const townID = (req.body as { townID?: unknown } | undefined)?.townID;
  const sessionToken = req.header('X-Session-Token');
  if (typeof townID !== 'string' || !sessionToken) {
    return undefined;
  }
  const town = TownsStore.getInstance().getTownByID(townID);
  const player = town?.getPlayerBySessionToken(sessionToken);
  return town && player ? { town, player } : undefined;
}

/**
 * The system prompt for a chat in this town: the owner's NPC config, plus a snapshot of what is
 * happening in the town right now. Built for every request, so the guide always sees the
 * activities as they are when the player asks.
 */
export function systemPromptFor(town: Town): string {
  return buildSystemPrompt(town.npcConfig, buildActivitySnapshot(town));
}

function sendEvent(res: Express.Response, event: string, data: unknown) {
  res.write(`event: ${event}\ndata: ${JSON.stringify(data)}\n\n`);
}

/**
 * Routes for talking to the NPC's LLM, independent of any frontend.
 *
 * POST /stream  body: { townID: string, messages: [{ role: 'user' | 'assistant', content: string }] }
 * Requires the X-Session-Token header of a player in that town. The NPC's system prompt is built
 * from that town's NPC config (name and personality) and its live activities.
 * Responds with a text/event-stream of `token` events ({ token }), ending with either a `done`
 * event or an `error` event ({ message }) carrying a fallback message to show the player.
 *
 * Each message the guide answers is one of the player's MAX_NPC_TURNS turns in this conversation
 * (see NpcTurnLimiter). Once they are used up, the stream is a single `turn_limit` event
 * ({ message }) and the LLM is not called. A reply that fails or comes back empty gives its turn
 * back.
 */
export default function createLLMRouter(
  streamReply: StreamReply = streamClaudeReply,
): Express.Router {
  const router = Express.Router();

  router.post('/stream', async (req, res) => {
    const sender = playerInTown(req);
    if (!sender) {
      res.status(400).json({ message: 'Invalid values specified' });
      return;
    }

    const messages = parseMessages(req.body);
    if (typeof messages === 'string') {
      res.status(400).json({ message: messages });
      return;
    }

    const { town, player } = sender;

    res.status(200).set({
      'Content-Type': 'text/event-stream',
      'Cache-Control': 'no-cache',
      'Connection': 'keep-alive',
      'X-Accel-Buffering': 'no', // stops nginx on the deployed instance from buffering the stream
    });
    res.flushHeaders();

    const refundTurn = town.takeNpcTurn(player.id);
    if (!refundTurn) {
      sendEvent(res, 'turn_limit', { message: TURN_LIMIT_MESSAGE });
      res.end();
      return;
    }

    // Stop paying for tokens nobody will read if the client disconnects mid-reply
    const abortController = new AbortController();
    res.on('close', () => abortController.abort());

    let answered = false;
    try {
      for await (const token of streamReply(systemPromptFor(town), messages, {
        signal: abortController.signal,
      })) {
        sendEvent(res, 'token', { token });
        answered = answered || token.length > 0;
      }
      sendEvent(res, 'done', {});
      if (!answered) {
        refundTurn();
      }
    } catch (err) {
      // The player never got a full reply, so the message does not use up a turn
      refundTurn();
      if (!abortController.signal.aborted) {
        // eslint-disable-next-line no-console
        console.error('LLM stream failed:', (err as Error).message);
        sendEvent(res, 'error', {
          message: FALLBACK_MESSAGE,
          timedOut: err instanceof ClaudeError && err.timedOut,
        });
      }
    } finally {
      res.end();
    }
  });

  return router;
}
