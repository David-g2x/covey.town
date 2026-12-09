import {
  Box,
  Button,
  Flex,
  Heading,
  IconButton,
  Input,
  ListItem,
  Stack,
  Text,
  UnorderedList,
} from '@chakra-ui/react';
import React, { useCallback, useEffect, useRef, useState } from 'react';
import { MAX_MESSAGE_LENGTH, NpcChatOptions } from '../../../classes/NpcChatClient';
import { useNpcChatInfo, useNpcChatOpen } from '../../../hooks/useNpc';
import useTownController from '../../../hooks/useTownController';
import { CatchUpBullet, NpcModel, RecommendationRequest } from '../../../types/CoveyTownSocket';
import CatchUpView from './CatchUpView';
import useNpcCatchUp from './useNpcCatchUp';
import FindActivityView from './FindActivityView';
import { NpcModelSprite, personalityLabels } from './npcDisplay';
import useNpcChatStream, { NpcChatFeedMessage } from './useNpcChatStream';
import useNpcRecommendation from './useNpcRecommendation';

/**
 * What the bottom of the chat window shows: the message box, or one of the pickers that the
 * greeting's quick actions open. The conversation above stays the same in every view.
 */
export type NpcChatView = 'chat' | 'activity' | 'catch-up';

const pickerTitles: Record<Exclude<NpcChatView, 'chat'>, string> = {
  'activity': 'Find an Activity',
  'catch-up': 'Catch Up on a Conversation',
};

export function greetingFor(npc: Pick<NpcModel, 'name'>, townName: string): string {
  return (
    `Hey! Welcome to ${townName}! I'm ${npc.name}, your town guide. I can help you find ` +
    'activities or catch up on conversations. What would you like to do?'
  );
}

/** The player message shown in the chat for a request from the Find an Activity picker */
export function recommendationPrompt({ interests }: RecommendationRequest): string {
  return interests
    ? `Can you recommend an activity for me? I'm interested in: ${interests}`
    : 'Can you recommend an activity for me?';
}

/** Whether an element takes typed text, so the game must not react to keys while it has focus */
function isTextField(element: EventTarget | null): boolean {
  return (
    element instanceof HTMLInputElement ||
    element instanceof HTMLTextAreaElement ||
    element instanceof HTMLSelectElement
  );
}

const bulletLabels: Record<CatchUpBullet['kind'], string> = {
  point: 'Point',
  decision: 'Decision',
  question: 'Question',
};

/** Recognizes explicit catch-up commands without sending them to free-form NPC chat. */
function catchUpTopic(text: string): string | undefined {
  const match = /^(?:please\s+)?catch\s+(?:me\s+)?up(?:\s+on\s+(.+?))?[.!?]?$/i.exec(text.trim());
  if (!match) return undefined;
  return (match[1] ?? '').trim().replace(/^["“'](.*)["”']$/, '$1');
}

function ChatBubble({ message }: { message: NpcChatFeedMessage }): JSX.Element {
  const fromPlayer = message.role === 'user';
  return (
    <Box
      data-testid={fromPlayer ? 'npc-chat-player-message' : 'npc-chat-npc-message'}
      alignSelf={fromPlayer ? 'flex-end' : 'flex-start'}
      maxW='85%'
      px={3}
      py={2}
      borderRadius='lg'
      bg={fromPlayer ? 'blue.500' : 'gray.100'}
      color={fromPlayer ? 'white' : 'gray.800'}
      whiteSpace='pre-wrap'
      overflowWrap='anywhere'
      aria-busy={message.streaming || undefined}>
      {message.catchUp ? (
        <Stack spacing={3} data-testid='npc-catch-up-summary'>
          <Heading as='h3' size='sm'>
            {message.catchUp.topic}
          </Heading>
          <Text as='p'>{message.catchUp.summary}</Text>
          {message.catchUp.bullets.length > 0 && (
            <UnorderedList
              spacing={3}
              pl={1}
              marginInlineStart={4}
              aria-label='Conversation highlights'>
              {message.catchUp.bullets.map(bullet => (
                <ListItem key={`${bullet.kind}:${bullet.text}`}>
                  <Text as='span' fontWeight='semibold'>
                    {bulletLabels[bullet.kind]}:{' '}
                  </Text>
                  <Text as='span'>{bullet.text}</Text>
                  <Text fontSize='xs' color='gray.600' mt={1}>
                    Raised by: {bullet.raisedBy.join(', ')}
                  </Text>
                </ListItem>
              ))}
            </UnorderedList>
          )}
        </Stack>
      ) : (
        message.content
      )}
      {message.streaming && (
        <Box
          as='span'
          data-testid='npc-chat-typing-cursor'
          display='inline-block'
          w='0.5em'
          ml='1px'
          sx={{ animation: 'npcChatBlink 1s steps(1) infinite' }}>
          ▍
        </Box>
      )}
    </Box>
  );
}

export type NPCChatModalProps = {
  /** Passed to the streaming client; replaced in tests */
  streamOptions?: Omit<NpcChatOptions, 'signal'>;
  /** Distance from the right edge of the window, so the panel clears the social sidebar */
  rightOffsetPx?: number;
};

/** Gap between the panel and the edges it is anchored to, matching the conversation-area chats */
export const NPC_CHAT_PANEL_MARGIN_PX = 16;

/**
 * Chat window with the town's AI guide: a panel fixed to the bottom-right of the browser window
 * (like the conversation-area chats on the left), so it is always fully visible however the page
 * is scrolled. It does not block the game, so the player can keep walking
 * around while it is open; the game is only paused while one of the panel's text fields has
 * focus, so typing does not move the player.
 *
 * It opens when the controller's npcChatChanged says so (the player pressed E or clicked the
 * prompt near the NPC) and closes from its Close button, Escape, or when the controller ends the
 * chat. Closing cancels any reply in flight and resets the conversation.
 */
export default function NPCChatModal({
  streamOptions,
  rightOffsetPx = NPC_CHAT_PANEL_MARGIN_PX,
}: NPCChatModalProps): JSX.Element {
  const townController = useTownController();
  const npc = useNpcChatInfo();
  const isOpen = useNpcChatOpen() && npc !== undefined;
  const {
    messages,
    isStreaming,
    turnLimitReached: streamTurnLimitReached,
    send,
    addLocalExchange,
    addExchange,
    reset,
  } = useNpcChatStream(townController, streamOptions);
  const [view, setView] = useState<NpcChatView>('chat');
  const [draft, setDraft] = useState('');
  const catchUp = useNpcCatchUp(townController, npc?.id, isOpen, addLocalExchange);
  const recommendation = useNpcRecommendation(townController, npc?.id, {
    addExchange,
    addLocalExchange,
  });
  const busy = isStreaming || catchUp.pending || recommendation.pending;
  // The player used all their turns: the guide only offers to start a new conversation
  const turnLimitReached = streamTurnLimitReached || recommendation.turnLimitReached;
  // The panel's own scroll area; scrolled directly so the page around the map never moves
  const feedScrollRef = useRef<HTMLDivElement>(null);
  const panelRef = useRef<HTMLDivElement>(null);
  // Whether this panel paused the game, so it only ever undoes its own pause
  const pausedByUs = useRef(false);

  const setTyping = useCallback(
    (typing: boolean) => {
      if (typing && !pausedByUs.current) {
        pausedByUs.current = true;
        townController.pause();
      } else if (!typing && pausedByUs.current) {
        pausedByUs.current = false;
        townController.unPause();
      }
    },
    [townController],
  );

  // Every new chat starts fresh, however the last one ended. A field that disappears with the
  // panel never fires blur, so give the game its keys back here too.
  useEffect(() => {
    if (!isOpen) {
      setTyping(false);
      reset();
      setView('chat');
      setDraft('');
    }
  }, [isOpen, reset, setTyping]);

  useEffect(() => () => setTyping(false), [setTyping]);

  useEffect(() => {
    const feed = feedScrollRef.current;
    if (feed) {
      feed.scrollTop = feed.scrollHeight;
    }
  }, [messages, view]);

  const close = useCallback(() => townController.closeNpcChat(), [townController]);

  /**
   * Starts a new conversation after the turn cap. Ending and restarting the chat is also what
   * gives the player their turns back on the server. The close and reopen can be batched into one
   * render, so the window is reset here rather than by the effect that resets it on close.
   */
  const startOver = () => {
    townController.closeNpcChat();
    townController.openNpcChat();
    reset();
    setView('chat');
    setDraft('');
  };

  // Escape closes the chat wherever focus is, since opening it with E leaves focus on the game.
  // The exception is typing in a text field outside the panel (e.g. a conversation-area chat),
  // which may use Escape for itself.
  useEffect(() => {
    if (!isOpen) {
      return;
    }
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key !== 'Escape') {
        return;
      }
      const focused = document.activeElement;
      const typingElsewhere = isTextField(focused) && !panelRef.current?.contains(focused);
      if (!typingElsewhere) {
        close();
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [isOpen, close]);

  const sendDraft = (event: React.FormEvent) => {
    event.preventDefault();
    if (draft.trim() && !busy && !turnLimitReached) {
      const topic = catchUpTopic(draft);
      if (topic !== undefined) {
        recommendation.dismissFollowUp();
        const matches = catchUp.conversations.filter(
          area => area.topic.trim().toLowerCase() === topic.toLowerCase(),
        );
        if (matches.length === 1 && !catchUp.loadingList && !catchUp.listError) {
          const area = matches[0];
          setView('chat');
          void catchUp.requestCatchUp({ interactableID: area.interactableID }, area);
        } else {
          setView('catch-up');
          addLocalExchange(
            draft.trim(),
            catchUp.loadingList
              ? 'Loading conversations. Choose one below when the list is ready.'
              : 'Choose an active conversation below so I can catch you up.',
          );
        }
      } else if (recommendation.awaitingFollowUp) {
        // The player is answering the guide's question about which activity they want
        void recommendation.answerFollowUp(draft);
      } else {
        send(draft);
      }
      setDraft('');
    }
  };

  const requestRecommendation = (request: RecommendationRequest) => {
    setView('chat');
    void recommendation.requestRecommendation(request, recommendationPrompt(request));
  };

  if (!npc || !isOpen) {
    return <></>;
  }

  return (
    <Flex
      ref={panelRef}
      role='dialog'
      aria-label={`Chat with ${npc.name}`}
      data-testid='npc-chat-panel'
      position='fixed'
      right={`${rightOffsetPx}px`}
      bottom={`${NPC_CHAT_PANEL_MARGIN_PX}px`}
      zIndex={1000}
      width='340px'
      maxWidth={`calc(100vw - ${rightOffsetPx + NPC_CHAT_PANEL_MARGIN_PX}px)`}
      height='480px'
      maxHeight={`calc(100vh - ${2 * NPC_CHAT_PANEL_MARGIN_PX}px)`}
      direction='column'
      bg='white'
      borderWidth='1px'
      borderRadius='md'
      boxShadow='lg'
      overflow='hidden'
      fontSize='sm'
      onFocus={event => setTyping(isTextField(event.target))}
      onBlur={() => setTyping(false)}
      sx={{ '@keyframes npcChatBlink': { '50%': { opacity: 0 } } }}>
      <Flex align='center' gap={3} px={3} py={2} borderBottomWidth='1px'>
        <NpcModelSprite appearance={npc.appearance} />
        <Box flex='1' minW={0}>
          <Text fontSize='md' fontWeight='bold' isTruncated>
            {npc.name}{' '}
            <Text as='span' color='purple.500' fontSize='xs'>
              AI
            </Text>
          </Text>
          <Text fontSize='xs' color='gray.500'>
            ● Online · {personalityLabels[npc.personality] ?? npc.personality}
          </Text>
        </Box>
        <Button size='sm' variant='outline' onClick={close}>
          Close
        </Button>
      </Flex>

      <Box bg='cyan.50' color='cyan.800' px={3} py={1} fontSize='xs' borderBottomWidth='1px'>
        ✧ {npc.name} knows about this town and the people in it
      </Box>

      <Box ref={feedScrollRef} flex='1' overflowY='auto' p={3}>
        <Stack spacing={3} data-testid='npc-chat-feed' aria-live='polite'>
          <Box alignSelf='flex-start' maxW='85%' px={3} py={2} borderRadius='lg' bg='gray.100'>
            {greetingFor(npc, townController.friendlyName)}
          </Box>
          <Stack pl={6} spacing={2}>
            <Button
              size='sm'
              fontWeight='normal'
              variant={view === 'activity' ? 'solid' : 'outline'}
              colorScheme='cyan'
              justifyContent='flex-start'
              aria-pressed={view === 'activity'}
              isDisabled={turnLimitReached}
              onClick={() => setView('activity')}>
              Find an Activity
            </Button>
            <Button
              size='sm'
              fontWeight='normal'
              variant={view === 'catch-up' ? 'solid' : 'outline'}
              colorScheme='cyan'
              justifyContent='flex-start'
              aria-pressed={view === 'catch-up'}
              isDisabled={turnLimitReached}
              onClick={() => setView('catch-up')}>
              Catch Up on a Conversation
            </Button>
          </Stack>
          {messages.map(message => (
            <ChatBubble key={message.id} message={message} />
          ))}
          {catchUp.pending && <Text role='status'>Summarizing conversation...</Text>}
          {recommendation.pending && <Text role='status'>Finding an activity...</Text>}
        </Stack>
      </Box>

      <Flex direction='column' align='center' borderTopWidth='1px' px={3} pt={2} pb={1}>
        {turnLimitReached ? (
          <Flex width='100%' direction='column' align='center' gap={1}>
            <Text fontSize='xs' color='gray.600'>
              This conversation has reached its limit.
            </Text>
            <Button size='sm' colorScheme='blue' onClick={startOver}>
              Start over
            </Button>
          </Flex>
        ) : view === 'chat' ? (
          <form onSubmit={sendDraft} style={{ width: '100%' }} aria-label='Message the guide'>
            <Flex gap={2}>
              <Input
                size='sm'
                placeholder='Ask anything...'
                aria-label={`Message ${npc.name}`}
                value={draft}
                maxLength={MAX_MESSAGE_LENGTH}
                onChange={event => setDraft(event.target.value)}
                borderRadius='full'
              />
              <IconButton
                size='sm'
                type='submit'
                aria-label='Send'
                icon={<span>➤</span>}
                colorScheme='blue'
                isDisabled={busy || !draft.trim()}
              />
            </Flex>
          </form>
        ) : (
          <Box width='100%' role='region' aria-label={pickerTitles[view]}>
            <Flex align='center' justify='space-between' mb={2}>
              <Text fontWeight='bold'>{pickerTitles[view]}</Text>
              <Button size='xs' variant='link' onClick={() => setView('chat')}>
                ← Back to chat
              </Button>
            </Flex>
            {view === 'activity' ? (
              <FindActivityView onSubmit={requestRecommendation} disabled={busy} />
            ) : (
              <>
                {catchUp.listError && <Text role='alert'>{catchUp.listError}</Text>}
                {catchUp.loadingList && catchUp.conversations.length === 0 ? (
                  <Text role='status'>Loading conversations...</Text>
                ) : (
                  <CatchUpView
                    conversations={catchUp.conversations}
                    onSubmit={(request, option) => {
                      setView('chat');
                      void catchUp.requestCatchUp(request, option);
                    }}
                    disabled={busy}
                  />
                )}
              </>
            )}
          </Box>
        )}
        <Text fontSize='xs' color='gray.500' mt={1}>
          AI can make mistakes. Check important information.
        </Text>
      </Flex>
    </Flex>
  );
}
