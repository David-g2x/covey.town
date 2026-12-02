import { useCallback, useEffect, useRef, useState } from 'react';
import { CatchUpResponse } from '../../../types/CoveyTownSocket';
import {
  FALLBACK_MESSAGE,
  MAX_MESSAGE_LENGTH,
  NpcChatMessage,
  NpcChatPlayer,
  NpcChatOptions,
  streamNpcReply,
} from '../../../classes/NpcChatClient';

/** Successful catch-up fields displayed together without flattening the bullets into prose. */
export type NpcCatchUpSummary = Required<Pick<CatchUpResponse, 'topic' | 'summary' | 'bullets'>>;

/** One bubble in the NPC chat feed */
export type NpcChatFeedMessage = NpcChatMessage & {
  id: number;
  /** The NPC is still writing this reply */
  streaming?: boolean;
  /** This reply failed, and content holds the fallback message shown instead */
  error?: boolean;
  /** Structured catch-up content, displayed only for a successful summary. */
  catchUp?: NpcCatchUpSummary;
  /**
   * Not sent back to the LLM as conversation history: failed or empty replies, and bubbles the
   * chat window made up locally rather than getting from the LLM
   */
  local?: boolean;
};

export type NpcChatStream = {
  messages: NpcChatFeedMessage[];
  /** Whether a reply is being streamed; only one can be in flight at a time */
  isStreaming: boolean;
  /** The server ended the conversation at the turn cap; cleared by reset */
  turnLimitReached: boolean;
  /** Sends a player message and streams the NPC's reply into the feed. Ignored while streaming */
  send: (text: string) => void;
  /** Adds text or a structured catch-up reply without sending it back as LLM chat history. */
  addLocalExchange: (playerText: string, reply: string | NpcCatchUpSummary) => void;
  /**
   * Adds a player message and the NPC's reply that came from somewhere other than the stream
   * (such as a recommendation), sent back to the LLM as chat history so later messages can
   * refer to it. Both are cut to MAX_MESSAGE_LENGTH, which the server enforces on history.
   */
  addExchange: (playerText: string, reply: string) => void;
  /** Cancels any reply in flight, empties the feed and clears turnLimitReached */
  reset: () => void;
};

/** The messages to send the server as the conversation so far */
export function chatHistory(messages: NpcChatFeedMessage[]): NpcChatMessage[] {
  return messages
    .filter(message => !message.local && !message.streaming && message.content.length > 0)
    .map(({ role, content }) => ({ role, content }));
}

/**
 * Keeps the chat feed with the NPC and streams its replies from POST /llm/stream token by token,
 * so each reply is rendered progressively as it is written.
 */
export default function useNpcChatStream(
  player: NpcChatPlayer,
  options: Omit<NpcChatOptions, 'signal'> = {},
): NpcChatStream {
  const [messages, setMessages] = useState<NpcChatFeedMessage[]>([]);
  const [isStreaming, setIsStreaming] = useState(false);
  const [turnLimitReached, setTurnLimitReached] = useState(false);
  // Mirrors of the state above, so callbacks always see the latest values
  const messagesRef = useRef<NpcChatFeedMessage[]>([]);
  const abortRef = useRef<AbortController | undefined>();
  const nextID = useRef(0);
  const mountedRef = useRef(true);
  const optionsRef = useRef(options);
  optionsRef.current = options;

  const update = useCallback((updater: (prev: NpcChatFeedMessage[]) => NpcChatFeedMessage[]) => {
    messagesRef.current = updater(messagesRef.current);
    if (mountedRef.current) {
      setMessages(messagesRef.current);
    }
  }, []);

  const updateMessage = useCallback(
    (id: number, change: (message: NpcChatFeedMessage) => NpcChatFeedMessage) =>
      update(prev => prev.map(message => (message.id === id ? change(message) : message))),
    [update],
  );

  const send = useCallback(
    (text: string) => {
      const content = text.trim().slice(0, MAX_MESSAGE_LENGTH);
      if (!content || abortRef.current) {
        return;
      }
      const userMessage: NpcChatFeedMessage = { id: nextID.current++, role: 'user', content };
      const replyID = nextID.current++;
      const history = chatHistory([...messagesRef.current, userMessage]);
      update(prev => [
        ...prev,
        userMessage,
        { id: replyID, role: 'assistant', content: '', streaming: true },
      ]);

      const abortController = new AbortController();
      abortRef.current = abortController;
      setIsStreaming(true);

      streamNpcReply(
        player,
        history,
        {
          onToken: token =>
            updateMessage(replyID, message => ({ ...message, content: message.content + token })),
          onDone: () =>
            updateMessage(replyID, message => ({
              ...message,
              streaming: false,
              local: message.content.length === 0,
            })),
          onTurnLimit: lastMessage => {
            // The message was not answered, so neither bubble is sent back as history
            update(prev =>
              prev.map(message =>
                message.id === userMessage.id || message.id === replyID
                  ? {
                      ...message,
                      content: message.id === replyID ? lastMessage : message.content,
                      streaming: false,
                      local: true,
                    }
                  : message,
              ),
            );
            if (mountedRef.current) {
              setTurnLimitReached(true);
            }
          },
          onError: errorMessage =>
            updateMessage(replyID, message => ({
              ...message,
              content: errorMessage,
              streaming: false,
              error: true,
              local: true,
            })),
        },
        { ...optionsRef.current, signal: abortController.signal },
      )
        // Only rejects when the service URL is missing
        .catch(() =>
          updateMessage(replyID, message => ({
            ...message,
            content: FALLBACK_MESSAGE,
            streaming: false,
            error: true,
            local: true,
          })),
        )
        .finally(() => {
          // A reset may already have started a fresh conversation
          if (abortRef.current === abortController) {
            abortRef.current = undefined;
            if (mountedRef.current) {
              setIsStreaming(false);
            }
          }
        });
    },
    [player, update, updateMessage],
  );

  const addLocalExchange = useCallback(
    (playerText: string, reply: string | NpcCatchUpSummary) => {
      update(prev => [
        ...prev,
        { id: nextID.current++, role: 'user', content: playerText, local: true },
        {
          id: nextID.current++,
          role: 'assistant',
          local: true,
          content: typeof reply === 'string' ? reply : reply.summary,
          catchUp: typeof reply === 'string' ? undefined : reply,
        },
      ]);
    },
    [update],
  );

  const addExchange = useCallback(
    (playerText: string, reply: string) => {
      update(prev => [
        ...prev,
        { id: nextID.current++, role: 'user', content: playerText.slice(0, MAX_MESSAGE_LENGTH) },
        { id: nextID.current++, role: 'assistant', content: reply.slice(0, MAX_MESSAGE_LENGTH) },
      ]);
    },
    [update],
  );

  const reset = useCallback(() => {
    abortRef.current?.abort();
    abortRef.current = undefined;
    setIsStreaming(false);
    setTurnLimitReached(false);
    update(() => []);
  }, [update]);

  // Stop paying for a reply nobody will read
  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
      abortRef.current?.abort();
    };
  }, []);

  return { messages, isStreaming, turnLimitReached, send, addLocalExchange, addExchange, reset };
}
