import { useCallback, useEffect, useRef, useState } from 'react';
import { FALLBACK_MESSAGE } from '../../../classes/NpcChatClient';
import TownController from '../../../classes/TownController';
import { RecommendationRequest } from '../../../types/CoveyTownSocket';
import { MAX_INTERESTS_LENGTH } from './FindActivityView';
import { NpcChatStream } from './useNpcChatStream';

export type NpcRecommendation = {
  /** Whether a recommendation request is in flight; only one can be at a time */
  pending: boolean;
  /**
   * The guide's last reply was a 'follow_up' question, so the player's next typed message is
   * their answer to it and goes to `answerFollowUp` instead of free chat
   */
  awaitingFollowUp: boolean;
  /** The guide ended the conversation at the turn cap; cleared when the chat closes or reopens */
  turnLimitReached: boolean;
  /**
   * Asks the guide for an activity and adds the exchange to the chat feed once it replies.
   * Ignored while another request is in flight.
   *
   * @param playerText the player's message to show for this request
   */
  requestRecommendation: (request: RecommendationRequest, playerText: string) => Promise<void>;
  /** Sends the player's typed answer to the guide's follow-up question */
  answerFollowUp: (text: string) => Promise<void>;
  /** Forgets the follow-up question, so the next typed message goes to free chat */
  dismissFollowUp: () => void;
};

/**
 * Asks the town guide for an activity through POST /towns/{townID}/npcs/{npcID}/recommendation.
 *
 * Replies are added to the feed as chat history, so free chat afterwards knows what was
 * recommended. A failed request shows the fallback message, which is kept out of the history.
 * Closing or reopening the chat cancels any request in flight, so a late reply never appears in
 * a new conversation.
 */
export default function useNpcRecommendation(
  town: TownController,
  npcID: string | undefined,
  chat: Pick<NpcChatStream, 'addExchange' | 'addLocalExchange'>,
): NpcRecommendation {
  const [pending, setPending] = useState(false);
  const [awaitingFollowUp, setAwaitingFollowUp] = useState(false);
  const [turnLimitReached, setTurnLimitReached] = useState(false);
  // Bumped whenever the conversation ends, so replies to older requests are dropped
  const generation = useRef(0);
  const inFlight = useRef<{ cancel: () => void }>();
  const mountedRef = useRef(true);

  useEffect(() => {
    mountedRef.current = true;
    const invalidate = () => {
      generation.current += 1;
      inFlight.current?.cancel();
      inFlight.current = undefined;
      if (mountedRef.current) {
        setPending(false);
        setAwaitingFollowUp(false);
        setTurnLimitReached(false);
      }
    };
    // A close and reopen may be batched into one render, so listen for both rather than isOpen
    town.addListener('npcChatChanged', invalidate);
    return () => {
      mountedRef.current = false;
      town.removeListener('npcChatChanged', invalidate);
      invalidate();
    };
  }, [town, npcID]);

  const requestRecommendation = useCallback(
    async (request: RecommendationRequest, playerText: string) => {
      if (!npcID || !town.npcChatOpen || inFlight.current) {
        return;
      }
      const current = generation.current;
      const call = town.recommendActivity(npcID, request);
      inFlight.current = call;
      setPending(true);
      setAwaitingFollowUp(false);
      try {
        const response = await call;
        if (generation.current !== current) {
          return;
        }
        if (response.status === 'llm_unavailable' || response.status === 'turn_limit') {
          // Not answered, so kept out of the chat history
          chat.addLocalExchange(playerText, response.text);
        } else {
          chat.addExchange(playerText, response.text);
        }
        // The guide asks only one follow-up question, so an answer never waits for another
        setAwaitingFollowUp(response.status === 'follow_up' && !request.isFollowUp);
        if (response.status === 'turn_limit') {
          setTurnLimitReached(true);
        }
      } catch {
        if (generation.current === current) {
          chat.addLocalExchange(playerText, FALLBACK_MESSAGE);
        }
      } finally {
        if (generation.current === current) {
          inFlight.current = undefined;
          if (mountedRef.current) {
            setPending(false);
          }
        }
      }
    },
    [town, npcID, chat],
  );

  const answerFollowUp = useCallback(
    (text: string) =>
      requestRecommendation(
        { interests: text.trim().slice(0, MAX_INTERESTS_LENGTH), isFollowUp: true },
        text.trim(),
      ),
    [requestRecommendation],
  );

  const dismissFollowUp = useCallback(() => setAwaitingFollowUp(false), []);

  return {
    pending,
    awaitingFollowUp,
    turnLimitReached,
    requestRecommendation,
    answerFollowUp,
    dismissFollowUp,
  };
}
