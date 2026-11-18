import { useCallback, useEffect, useRef, useState } from 'react';
import TownController from '../../../classes/TownController';
import {
  ActiveConversationAreaInfo,
  CatchUpRequest,
  CatchUpResponse,
} from '../../../types/CoveyTownSocket';
import { CatchUpOption } from './CatchUpView';
import { NpcChatStream } from './useNpcChatStream';

export const CONVERSATION_REFRESH_INTERVAL_MS = 3000;
const MILLISECONDS_PER_SECOND = 1000;

/** Use server retry metadata without duplicating the backend cooldown policy. */
export function catchUpRetryText(
  retryAfterSec: number | undefined,
  action = 'requesting another catch-up',
): string {
  if (retryAfterSec !== undefined && retryAfterSec <= 0)
    return 'You can request another catch-up now.';
  const duration =
    retryAfterSec === undefined ? '' : `${retryAfterSec} second${retryAfterSec === 1 ? '' : 's'} `;
  return `Please wait ${duration}before ${action}.`;
}

/** topicSetAt identifies the server session; matching topic text alone can reuse an old summary. */
function sameSession(
  area: ActiveConversationAreaInfo,
  selected: ActiveConversationAreaInfo,
): boolean {
  return (
    area.interactableID === selected.interactableID &&
    area.topic === selected.topic &&
    area.topicSetAt === selected.topicSetAt
  );
}

/** The summary paragraph or status message shown in the existing NPC chat feed. */
export function catchUpResponseText(response: CatchUpResponse): string {
  switch (response.status) {
    case 'ok':
      return (
        response.summary ||
        `The guide returned an empty summary. ${catchUpRetryText(
          response.retryAfterSec,
          'trying again',
        )}`
      );
    case 'nothing_missed':
      return `You haven't missed any recorded messages. ${catchUpRetryText(
        response.retryAfterSec,
      )}`;
    case 'no_active_area':
      return `That conversation is no longer active. ${catchUpRetryText(
        response.retryAfterSec,
        'choosing another conversation',
      )}`;
    case 'rate_limited':
      return catchUpRetryText(response.retryAfterSec);
    case 'llm_unavailable':
      return `The summary service is unavailable. ${catchUpRetryText(
        response.retryAfterSec,
        'trying again',
      )}`;
    default:
      return `The guide returned an unexpected response. ${catchUpRetryText(
        response.retryAfterSec,
        'trying again',
      )}`;
  }
}

/** Cancellation plus a generation guard: a late response cannot enter a reopened chat. */
export default function useNpcCatchUp(
  town: TownController,
  npcID: string | undefined,
  isOpen: boolean,
  addExchange: NpcChatStream['addLocalExchange'],
) {
  const [conversations, setConversations] = useState<ActiveConversationAreaInfo[]>([]);
  const [listError, setListError] = useState('');
  const [loadingList, setLoadingList] = useState(false);
  const [pending, setPending] = useState(false);
  const [chatVersion, setChatVersion] = useState(0);
  const generation = useRef(0);
  const busy = useRef(false);
  const requests = useRef(new Set<{ cancel: () => void }>());
  const pendingArea = useRef<ActiveConversationAreaInfo>();

  useEffect(() => {
    const invalidate = (updateState = true) => {
      generation.current += 1;
      requests.current.forEach(request => request.cancel());
      requests.current.clear();
      busy.current = false;
      pendingArea.current = undefined;
      if (updateState) setPending(false);
    };
    const onChatChanged = (open: boolean) => {
      if (!open) invalidate();
      // A close/reopen may be batched into one render; it still starts a new request lifetime.
      else setChatVersion(previous => previous + 1);
    };
    town.addListener('npcChatChanged', onChatChanged);
    setConversations([]);
    setListError('');
    setPending(false);
    if (!isOpen || !npcID) {
      setLoadingList(false);
      return () => {
        invalidate(false);
        town.removeListener('npcChatChanged', onChatChanged);
      };
    }
    const current = generation.current;
    let refreshing = false;
    const refresh = async () => {
      if (refreshing || generation.current !== current || !town.npcChatOpen) return;
      refreshing = true;
      setLoadingList(true);
      const request = town.listNpcConversations(npcID);
      requests.current.add(request);
      try {
        const areas = await request;
        if (generation.current === current && town.npcChatOpen) {
          const selected = pendingArea.current;
          if (selected && !areas.some(area => sameSession(area, selected))) {
            invalidate();
            setChatVersion(previous => previous + 1);
            return;
          }
          setConversations(areas);
          setListError('');
        }
      } catch {
        if (generation.current === current && town.npcChatOpen) {
          setListError('Could not load conversations. Retrying shortly.');
        }
      } finally {
        refreshing = false;
        requests.current.delete(request);
        if (generation.current === current) setLoadingList(false);
      }
    };
    const onSessionChanged = (areaID: string) => {
      if (pendingArea.current?.interactableID === areaID) {
        invalidate();
        setChatVersion(previous => previous + 1);
      } else void refresh();
    };
    const unsubscribeAreas = town.conversationAreas.map(area => {
      const onTopicChange = () => onSessionChanged(area.id);
      const onOccupantsChange = (occupants: typeof area.occupants) => {
        if (occupants.length === 0) onSessionChanged(area.id);
      };
      area.addListener('topicChange', onTopicChange);
      area.addListener('occupantsChange', onOccupantsChange);
      return () => {
        area.removeListener('topicChange', onTopicChange);
        area.removeListener('occupantsChange', onOccupantsChange);
      };
    });
    town.addListener('conversationAreaChatCleared', onSessionChanged);
    void refresh();
    const timer = setInterval(() => void refresh(), CONVERSATION_REFRESH_INTERVAL_MS);
    return () => {
      clearInterval(timer);
      invalidate(false);
      town.removeListener('npcChatChanged', onChatChanged);
      town.removeListener('conversationAreaChatCleared', onSessionChanged);
      unsubscribeAreas.forEach(unsubscribe => unsubscribe());
    };
  }, [town, npcID, isOpen, chatVersion]);

  const requestCatchUp = useCallback(
    async (body: CatchUpRequest, option: CatchUpOption) => {
      if (!npcID || !isOpen || !town.npcChatOpen || busy.current) return;
      const selected = conversations.find(area => area.interactableID === body.interactableID);
      if (!selected) return;
      busy.current = true;
      pendingArea.current = selected;
      setPending(true);
      const current = generation.current;
      const question = `Catch me up on "${option.topic}"`;
      const request = town.catchUpWithNpc(npcID, body);
      requests.current.add(request);
      let retryAfterSec: number | undefined;
      let receivedAt = 0;
      const remainingRetry = () =>
        retryAfterSec === undefined
          ? undefined
          : Math.max(
              0,
              Math.ceil(retryAfterSec - (performance.now() - receivedAt) / MILLISECONDS_PER_SECOND),
            );
      try {
        const response = await request;
        retryAfterSec = response.retryAfterSec;
        receivedAt = performance.now();
        if (generation.current !== current || !town.npcChatOpen) return;
        if (response.status === 'ok' || response.status === 'nothing_missed') {
          // Recheck the server session after the POST, including changes while it was in transit.
          const confirmation = town.listNpcConversations(npcID);
          requests.current.add(confirmation);
          let areas: ActiveConversationAreaInfo[];
          try {
            areas = await confirmation;
          } finally {
            requests.current.delete(confirmation);
          }
          if (generation.current !== current || !town.npcChatOpen) return;
          setConversations(areas);
          const stillCurrent =
            response.interactableID === selected.interactableID &&
            response.topic === selected.topic &&
            response.windowStart === selected.topicSetAt &&
            areas.some(area => sameSession(area, selected));
          if (!stillCurrent) {
            addExchange(
              question,
              `That conversation changed while the summary was loading. ${catchUpRetryText(
                remainingRetry(),
                'requesting a fresh summary',
              )}`,
            );
            return;
          }
        }
        if (generation.current === current && town.npcChatOpen) {
          const reply =
            response.status === 'ok' && response.topic && response.summary
              ? { topic: response.topic, summary: response.summary, bullets: response.bullets }
              : catchUpResponseText({ ...response, retryAfterSec: remainingRetry() });
          addExchange(question, reply);
          if (response.status === 'no_active_area') {
            setConversations(previous =>
              previous.filter(area => area.interactableID !== body.interactableID),
            );
          }
        }
      } catch {
        if (generation.current === current && town.npcChatOpen) {
          addExchange(
            question,
            `Could not request a summary. ${catchUpRetryText(remainingRetry(), 'trying again')}`,
          );
        }
      } finally {
        requests.current.delete(request);
        if (generation.current === current) {
          busy.current = false;
          pendingArea.current = undefined;
          setPending(false);
        }
      }
    },
    [town, npcID, isOpen, addExchange, conversations],
  );
  return { conversations, listError, loadingList, pending, requestCatchUp };
}
