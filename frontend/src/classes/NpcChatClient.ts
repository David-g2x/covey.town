import assert from 'assert';

// Must match FALLBACK_MESSAGE in townService/src/llm/LLMRouter.ts
export const FALLBACK_MESSAGE = 'I lost my train of thought! Ask me again in a moment.';
// The server gives up on the LLM after 5 seconds without data and sends an error event, so this
// only fires if the server itself stops responding
export const DEFAULT_IDLE_TIMEOUT_MS = 10000;
// Must match MAX_MESSAGES and MAX_MESSAGE_LENGTH in townService/src/llm/LLMRouter.ts
export const MAX_MESSAGES = 20;
export const MAX_MESSAGE_LENGTH = 2000;

export type NpcChatMessage = {
  role: 'user' | 'assistant';
  content: string;
};

/** Who is talking to the NPC. A TownController can be passed directly. */
export type NpcChatPlayer = {
  townID: string;
  sessionToken: string;
};

export type NpcChatCallbacks = {
  /** Called with each piece of the NPC's reply as it arrives */
  onToken: (token: string) => void;
  /** Called once the whole reply has arrived */
  onDone?: () => void;
  /** Called with a message to show the player if the reply fails; onDone is not called */
  onError?: (message: string) => void;
  /**
   * Called with the guide's last message when the player has used all their turns in this
   * conversation, instead of a reply. Without it, the message is passed to onError.
   */
  onTurnLimit?: (message: string) => void;
};

export type NpcChatOptions = {
  /** Aborting this signal cancels the reply (e.g. when the player walks away from the NPC) */
  signal?: AbortSignal;
  idleTimeoutMs?: number;
  /** Defaults to NEXT_PUBLIC_TOWNS_SERVICE_URL */
  baseUrl?: string;
  /** Defaults to the browser's fetch; replaced in tests */
  fetchFn?: typeof fetch;
};

type ServerEvent = { event: string; data: unknown };

/** Parses one server-sent event (the text between blank lines) into its name and JSON data */
export function parseServerEvent(rawEvent: string): ServerEvent | undefined {
  const lines = rawEvent.split('\n');
  const eventLine = lines.find(line => line.startsWith('event:'));
  const dataLine = lines.find(line => line.startsWith('data:'));
  if (!eventLine || !dataLine) {
    return undefined;
  }
  try {
    return {
      event: eventLine.slice('event:'.length).trim(),
      data: JSON.parse(dataLine.slice('data:'.length)),
    };
  } catch {
    return undefined;
  }
}

/**
 * Fits the conversation to the server's limits: keeps the most recent MAX_MESSAGES, starting from
 * a player message, and cuts NPC replies to MAX_MESSAGE_LENGTH. Player messages are not cut, so the
 * chat window must keep them within MAX_MESSAGE_LENGTH.
 */
export function recentMessages(messages: NpcChatMessage[]): NpcChatMessage[] {
  const recent = messages
    .slice(-MAX_MESSAGES)
    .map(message =>
      message.role === 'assistant'
        ? { ...message, content: message.content.slice(0, MAX_MESSAGE_LENGTH) }
        : message,
    );
  const firstUser = recent.findIndex(message => message.role === 'user');
  return firstUser === -1 ? [] : recent.slice(firstUser);
}

/**
 * Sends the conversation so far to the NPC (POST /llm/stream) and streams its reply through the
 * callbacks. The conversation must start and end with a player ('user') message, and only what
 * recentMessages keeps is sent.
 *
 * Resolves once the reply has finished, failed or been cancelled. Failures are reported through
 * onError with a message that can be shown to the player, and cancelling through the signal calls
 * no callbacks. It only rejects if the service URL is missing or onError throws, so onError must
 * not throw.
 *
 * The townID and session token let the server check that the player is in the town. The server
 * builds the NPC's instructions from that town's NPC config and its live activities.
 */
export async function streamNpcReply(
  player: NpcChatPlayer,
  messages: NpcChatMessage[],
  { onToken, onDone, onError, onTurnLimit }: NpcChatCallbacks,
  {
    signal,
    idleTimeoutMs = DEFAULT_IDLE_TIMEOUT_MS,
    baseUrl = process.env.NEXT_PUBLIC_TOWNS_SERVICE_URL,
    fetchFn = fetch,
  }: NpcChatOptions = {},
): Promise<void> {
  assert(baseUrl, 'NEXT_PUBLIC_TOWNS_SERVICE_URL must be defined');

  // Cancels the request both when the caller aborts and when the server stops responding
  const abortController = new AbortController();
  const onCallerAbort = () => abortController.abort();
  signal?.addEventListener('abort', onCallerAbort);
  let idleTimer: ReturnType<typeof setTimeout> | undefined;
  const resetIdleTimer = () => {
    clearTimeout(idleTimer);
    idleTimer = setTimeout(() => abortController.abort(), idleTimeoutMs);
  };

  const fail = (message = FALLBACK_MESSAGE) => {
    if (!signal?.aborted) {
      onError?.(message);
    }
  };

  try {
    if (signal?.aborted) {
      return;
    }
    resetIdleTimer();
    const response = await fetchFn(`${baseUrl}/llm/stream`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'X-Session-Token': player.sessionToken },
      body: JSON.stringify({ townID: player.townID, messages: recentMessages(messages) }),
      signal: abortController.signal,
    });
    if (!response.ok || !response.body) {
      fail();
      return;
    }

    const reader = response.body.getReader();
    const decoder = new TextDecoder();
    let buffered = '';
    for (;;) {
      resetIdleTimer();
      const { done, value } = await reader.read();
      if (done) {
        break;
      }
      buffered += decoder.decode(value, { stream: true });
      const rawEvents = buffered.split('\n\n');
      buffered = rawEvents.pop() ?? '';
      for (const rawEvent of rawEvents) {
        // A chunk can hold several events; stop delivering them as soon as the caller cancels
        if (signal?.aborted) {
          return;
        }
        const parsed = parseServerEvent(rawEvent);
        const data = parsed?.data as { token?: unknown; message?: unknown } | undefined;
        if (parsed?.event === 'token' && typeof data?.token === 'string') {
          onToken(data.token);
        } else if (parsed?.event === 'done') {
          onDone?.();
          return;
        } else if (parsed?.event === 'error') {
          fail(typeof data?.message === 'string' ? data.message : FALLBACK_MESSAGE);
          return;
        } else if (parsed?.event === 'turn_limit' && typeof data?.message === 'string') {
          if (onTurnLimit) {
            onTurnLimit(data.message);
          } else {
            fail(data.message);
          }
          return;
        }
      }
    }
    // The stream ended without a done or error event
    fail();
  } catch (err) {
    // Also catches errors thrown by the callbacks, which would otherwise be hidden from developers
    if (!signal?.aborted) {
      // eslint-disable-next-line no-console
      console.error('NPC reply failed:', err);
    }
    fail();
  } finally {
    clearTimeout(idleTimer);
    signal?.removeEventListener('abort', onCallerAbort);
    abortController.abort();
  }
}
