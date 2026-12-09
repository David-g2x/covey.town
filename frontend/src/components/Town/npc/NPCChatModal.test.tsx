import { ChakraProvider } from '@chakra-ui/react';
import { act, configure, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import EventEmitter from 'events';
import React from 'react';
import { TextDecoder as NodeTextDecoder, TextEncoder as NodeTextEncoder } from 'util';
import ConversationAreaController from '../../../classes/interactable/ConversationAreaController';
import { FALLBACK_MESSAGE } from '../../../classes/NpcChatClient';
import TownController from '../../../classes/TownController';
import TownControllerContext from '../../../contexts/TownControllerContext';
import {
  ActiveConversationAreaInfo,
  CatchUpResponse,
  NpcModel,
  RecommendationResponse,
} from '../../../types/CoveyTownSocket';
import { CancelablePromise } from '../../../generated/client/core/CancelablePromise';
import { NO_CONVERSATIONS_MESSAGE } from './CatchUpView';
import NPCChatModal, { greetingFor } from './NPCChatModal';

// jsdom does not provide TextDecoder, which browsers do
Object.assign(global, { TextDecoder: NodeTextDecoder });
const encoder = new NodeTextEncoder();

// Chakra's modal animates in and out, which is slow when the whole suite runs at once
jest.setTimeout(30000);
configure({ asyncUtilTimeout: 10000 });

function sse(event: string, data: unknown) {
  return `event: ${event}\ndata: ${JSON.stringify(data)}\n\n`;
}

/**
 * A fetch whose response body hands out chunks only when the test pushes them, so tests can
 * check what is shown part-way through a reply.
 */
function controllableFetch() {
  const pending: string[] = [];
  let wake: (() => void) | undefined;
  let ended = false;
  const requests: { url: string; body: unknown }[] = [];
  const fetchFn = jest.fn((url: RequestInfo | URL, init?: RequestInit) => {
    requests.push({ url: String(url), body: JSON.parse(String(init?.body)) });
    // Resolves once the test pushes a chunk or the request is aborted
    const nextWake = () =>
      new Promise<void>(resolve => {
        wake = resolve;
        init?.signal?.addEventListener('abort', () => resolve());
      });
    const read = async (): Promise<{ done: boolean; value?: Uint8Array }> => {
      for (;;) {
        if (init?.signal?.aborted) {
          throw new Error('aborted');
        }
        const chunk = pending.shift();
        if (chunk !== undefined) {
          return { done: false, value: encoder.encode(chunk) };
        }
        if (ended) {
          return { done: true };
        }
        await nextWake();
      }
    };
    return Promise.resolve({
      ok: true,
      status: 200,
      body: { getReader: () => ({ read }) },
    } as unknown as Response);
  });
  const push = async (chunk: string) => {
    pending.push(chunk);
    await act(async () => {
      wake?.();
      await new Promise(resolve => setTimeout(resolve, 0));
    });
  };
  const reset = () => {
    pending.length = 0;
    ended = false;
  };
  return { fetchFn: fetchFn as unknown as typeof fetch, push, requests, reset, mock: fetchFn };
}

/** Just enough of a TownController for the chat window, with real events */
class FakeTownController extends EventEmitter {
  npc?: NpcModel;

  npcChatOpen = false;

  isNearNpc = true;

  friendlyName = 'aa';

  townID = 'town-1';

  sessionToken = 'token-1';

  conversationAreas: ConversationAreaController[] = [];

  listNpcConversations = jest.fn(
    () => new CancelablePromise<ActiveConversationAreaInfo[]>(resolve => resolve([])),
  );

  catchUpWithNpc = jest.fn(
    () =>
      new CancelablePromise<CatchUpResponse>(resolve =>
        resolve({
          status: 'ok',
          interactableID: 'Foyer Table 1',
          summary: 'Taylor and Morgan discussed their project.',
          topic: 'Software Engineering Project',
          windowStart: 1000,
          bullets: [],
        }),
      ),
  );

  recommendActivity = jest.fn(
    () =>
      new CancelablePromise<RecommendationResponse>(resolve =>
        resolve({ status: 'ok', text: 'Connect Four 1 in the Basement has an open seat!' }),
      ),
  );

  pause = jest.fn();

  unPause = jest.fn();

  openNpcChat() {
    this.npcChatOpen = true;
    this.emit('npcChatChanged', true);
    return true;
  }

  closeNpcChat = jest.fn(() => {
    if (this.npcChatOpen) {
      this.npcChatOpen = false;
      this.emit('npcChatChanged', false);
    }
  });
}

describe('NPCChatModal', () => {
  const npc: NpcModel = {
    id: 'town-guide',
    name: 'Jane Doe',
    appearance: 'sky-explorer-female',
    personality: 'friendly-helper',
    location: { x: 0, y: 0, rotation: 'front', moving: false },
    state: 'facing-player',
  };
  let townController: FakeTownController;
  let stream: ReturnType<typeof controllableFetch>;

  const renderModal = () =>
    render(
      <ChakraProvider>
        <TownControllerContext.Provider value={townController as unknown as TownController}>
          <NPCChatModal streamOptions={{ fetchFn: stream.fetchFn, baseUrl: 'http://test' }} />
        </TownControllerContext.Provider>
      </ChakraProvider>,
    );

  const openChat = () => act(() => void townController.openNpcChat());
  const sendMessage = (text: string) => {
    fireEvent.change(screen.getByPlaceholderText('Ask anything...'), { target: { value: text } });
    fireEvent.click(screen.getByRole('button', { name: 'Send' }));
  };
  const npcBubbles = () => screen.queryAllByTestId('npc-chat-npc-message');

  beforeEach(() => {
    townController = new FakeTownController();
    townController.npc = npc;
    stream = controllableFetch();
  });

  describe('Opening and closing', () => {
    it('Skips chat commits for movement-only updates while closed', () => {
      const onRender = jest.fn();
      render(
        <ChakraProvider>
          <TownControllerContext.Provider value={townController as unknown as TownController}>
            <React.Profiler id='npc-chat' onRender={onRender}>
              <NPCChatModal />
            </React.Profiler>
          </TownControllerContext.Provider>
        </ChakraProvider>,
      );
      onRender.mockClear();

      const moveNpc = (step: number) =>
        act(() => {
          townController.npc = {
            ...npc,
            location: { ...npc.location, x: step * 5, moving: true },
            state: 'patrolling',
          };
          townController.emit('npcUpdated', townController.npc);
        });

      for (let step = 1; step <= 10; step += 1) {
        moveNpc(step);
      }

      expect(onRender).not.toHaveBeenCalled();
      expect(screen.queryByRole('dialog')).toBeNull();
      expect(townController.listNpcConversations).not.toHaveBeenCalled();
    });

    it('Keeps chat metadata current while closed and handles NPC removal', async () => {
      renderModal();
      act(() => {
        townController.npc = { ...npc, name: 'Updated Guide' };
        townController.emit('npcUpdated', townController.npc);
      });
      openChat();
      expect(
        await screen.findByRole('dialog', { name: 'Chat with Updated Guide' }),
      ).toBeInTheDocument();

      act(() => {
        townController.npc = undefined;
        townController.emit('npcUpdated', undefined);
      });
      expect(screen.queryByRole('dialog')).toBeNull();
    });

    it('Stays closed until the controller opens the chat', () => {
      renderModal();
      expect(screen.queryByText('Ask anything...')).toBeNull();
      expect(screen.queryByPlaceholderText('Ask anything...')).toBeNull();
    });

    it('Shows the header, greeting and quick actions when opened, without pausing the game', async () => {
      renderModal();
      openChat();
      expect(await screen.findByRole('dialog', { name: 'Chat with Jane Doe' })).toBeInTheDocument();
      expect(screen.getByText(/Online · Friendly Helper/)).toBeInTheDocument();
      expect(screen.getByText(greetingFor(npc, 'aa'))).toBeInTheDocument();
      expect(screen.getByRole('button', { name: 'Find an Activity' })).toBeInTheDocument();
      expect(
        screen.getByRole('button', { name: 'Catch Up on a Conversation' }),
      ).toBeInTheDocument();
      // The player can keep walking around while the chat is open
      expect(townController.pause).not.toHaveBeenCalled();
    });

    it('Pauses the game only while a text field has focus', async () => {
      renderModal();
      openChat();
      const input = await screen.findByPlaceholderText('Ask anything...');

      fireEvent.focus(screen.getByRole('button', { name: 'Close' }));
      expect(townController.pause).not.toHaveBeenCalled();

      fireEvent.focus(input);
      expect(townController.pause).toHaveBeenCalledTimes(1);
      fireEvent.blur(input);
      expect(townController.unPause).toHaveBeenCalledTimes(1);
    });

    it('Gives the game its keys back when closed while typing', async () => {
      renderModal();
      openChat();
      fireEvent.focus(await screen.findByPlaceholderText('Ask anything...'));
      act(() => townController.closeNpcChat());
      await waitFor(() => expect(screen.queryByPlaceholderText('Ask anything...')).toBeNull());
      expect(townController.unPause).toHaveBeenCalledTimes(1);
    });

    it('Asks the controller to end the chat when Close is clicked', async () => {
      renderModal();
      openChat();
      fireEvent.click(await screen.findByRole('button', { name: 'Close' }));
      expect(townController.closeNpcChat).toHaveBeenCalled();
      await waitFor(() => expect(screen.queryByPlaceholderText('Ask anything...')).toBeNull());
    });

    it('Closes on Escape', async () => {
      renderModal();
      openChat();
      fireEvent.keyDown(await screen.findByPlaceholderText('Ask anything...'), { key: 'Escape' });
      expect(townController.closeNpcChat).toHaveBeenCalled();
    });

    it('Closes on Escape when nothing in the panel has focus', async () => {
      renderModal();
      openChat();
      await screen.findByPlaceholderText('Ask anything...');
      // Opening with E leaves focus on the game, outside the panel
      fireEvent.keyDown(document.body, { key: 'Escape' });
      expect(townController.closeNpcChat).toHaveBeenCalled();
    });

    it('Stays open on Escape while typing in a text field outside the panel', async () => {
      const otherChat = document.createElement('input');
      document.body.appendChild(otherChat);
      try {
        renderModal();
        openChat();
        await screen.findByPlaceholderText('Ask anything...');
        otherChat.focus();
        fireEvent.keyDown(otherChat, { key: 'Escape' });
        expect(townController.closeNpcChat).not.toHaveBeenCalled();
      } finally {
        otherChat.remove();
      }
    });

    it('Closes when the controller ends the chat', async () => {
      renderModal();
      openChat();
      await screen.findByPlaceholderText('Ask anything...');
      act(() => townController.closeNpcChat());
      await waitFor(() => expect(screen.queryByPlaceholderText('Ask anything...')).toBeNull());
    });

    it('Starts a fresh conversation every time it is reopened', async () => {
      renderModal();
      openChat();
      sendMessage('hello');
      await stream.push(sse('token', { token: 'Hi there' }) + sse('done', {}));
      expect(await screen.findByText('Hi there')).toBeInTheDocument();

      act(() => townController.closeNpcChat());
      await waitFor(() => expect(screen.queryByText('Hi there')).toBeNull());
      openChat();
      await screen.findByPlaceholderText('Ask anything...');
      expect(screen.queryByText('hello')).toBeNull();
      expect(screen.queryByText('Hi there')).toBeNull();
    });

    it('Cancels a reply that is still streaming when closed, and never shows it after reopening', async () => {
      renderModal();
      openChat();
      sendMessage('hello');
      await stream.push(sse('token', { token: 'Half a ' }));
      expect(npcBubbles()[0]).toHaveTextContent('Half a');

      act(() => townController.closeNpcChat());
      await waitFor(() => expect(screen.queryByText('hello')).toBeNull());
      const firstRequest = stream.mock.mock.calls[0][1] as RequestInit;
      expect(firstRequest.signal?.aborted).toBe(true);

      openChat();
      await screen.findByPlaceholderText('Ask anything...');
      // The rest of the old reply arrives late; it must not reach the new conversation
      await stream.push(sse('token', { token: 'reply' }) + sse('done', {}));
      expect(screen.queryByText('hello')).toBeNull();
      expect(screen.queryByText(/Half a/)).toBeNull();
      expect(screen.queryByText(/reply/)).toBeNull();
      expect(screen.queryByText(FALLBACK_MESSAGE)).toBeNull();
      expect(npcBubbles()).toHaveLength(0);
      expect(screen.queryByTestId('npc-chat-typing-cursor')).toBeNull();

      // The new conversation streams normally and sends none of the old one as history
      stream.reset();
      sendMessage('new question');
      await waitFor(() => expect(stream.requests).toHaveLength(2));
      expect(stream.requests[1].body).toEqual({
        townID: 'town-1',
        messages: [{ role: 'user', content: 'new question' }],
      });
      await stream.push(sse('token', { token: 'Fresh answer' }) + sse('done', {}));
      expect(await screen.findByText('Fresh answer')).toBeInTheDocument();
      expect(npcBubbles()).toHaveLength(1);
    });
  });

  describe('Streaming replies', () => {
    it('Renders the reply progressively as tokens arrive', async () => {
      renderModal();
      openChat();
      sendMessage('any games?');

      expect(await screen.findByText('any games?')).toBeInTheDocument();
      await waitFor(() => expect(stream.mock).toHaveBeenCalled());
      expect(stream.requests[0].url).toBe('http://test/llm/stream');
      expect(stream.requests[0].body).toEqual({
        townID: 'town-1',
        messages: [{ role: 'user', content: 'any games?' }],
      });

      await stream.push(sse('token', { token: 'Connect ' }));
      expect(npcBubbles()[0]).toHaveTextContent('Connect');
      expect(screen.getByTestId('npc-chat-typing-cursor')).toBeInTheDocument();
      expect(screen.getByRole('button', { name: 'Send' })).toBeDisabled();

      await stream.push(sse('token', { token: 'Four 2 is on!' }));
      expect(npcBubbles()[0]).toHaveTextContent('Connect Four 2 is on!');

      await stream.push(sse('done', {}));
      expect(screen.queryByTestId('npc-chat-typing-cursor')).toBeNull();
    });

    it('Sends the conversation so far with the next message', async () => {
      renderModal();
      openChat();
      sendMessage('hi');
      await stream.push(sse('token', { token: 'Hello!' }) + sse('done', {}));
      await screen.findByText('Hello!');
      stream.reset();

      sendMessage('what now?');
      await waitFor(() => expect(stream.requests).toHaveLength(2));
      expect(stream.requests[1].body).toEqual({
        townID: 'town-1',
        messages: [
          { role: 'user', content: 'hi' },
          { role: 'assistant', content: 'Hello!' },
          { role: 'user', content: 'what now?' },
        ],
      });
    });

    it('Shows the fallback message when the reply fails', async () => {
      renderModal();
      openChat();
      sendMessage('hi');
      await stream.push(sse('token', { token: 'Half a rep' }));
      await stream.push(sse('error', { message: FALLBACK_MESSAGE }));
      expect(await screen.findByText(FALLBACK_MESSAGE)).toBeInTheDocument();
      expect(screen.queryByText('Half a rep')).toBeNull();
    });
  });

  describe('Quick-action pickers', () => {
    it('Has a single conversation with no tabs', async () => {
      renderModal();
      openChat();
      await screen.findByTestId('npc-chat-feed');
      expect(screen.queryAllByRole('tab')).toHaveLength(0);
    });

    it('Swaps the message box for the activity picker, and back', async () => {
      renderModal();
      openChat();
      fireEvent.click(await screen.findByRole('button', { name: 'Find an Activity' }));
      expect(await screen.findByLabelText('What are you in the mood for?')).toBeVisible();
      expect(screen.queryByPlaceholderText('Ask anything...')).toBeNull();
      // The conversation stays on screen above the picker
      expect(screen.getByText(greetingFor(npc, 'aa'))).toBeInTheDocument();

      fireEvent.click(screen.getByRole('button', { name: '← Back to chat' }));
      expect(screen.getByPlaceholderText('Ask anything...')).toBeInTheDocument();
      expect(screen.queryByLabelText('What are you in the mood for?')).toBeNull();
    });

    it('Keeps earlier messages when a picker is opened', async () => {
      renderModal();
      openChat();
      sendMessage('hello');
      await stream.push(sse('token', { token: 'Hi there' }) + sse('done', {}));
      await screen.findByText('Hi there');

      fireEvent.click(screen.getByRole('button', { name: 'Catch Up on a Conversation' }));
      expect(screen.getByText('hello')).toBeInTheDocument();
      expect(screen.getByText('Hi there')).toBeInTheDocument();
    });

    it('Asks the guide for an activity from the activity form', async () => {
      renderModal();
      openChat();
      fireEvent.click(await screen.findByRole('button', { name: 'Find an Activity' }));
      fireEvent.change(screen.getByLabelText('What are you in the mood for?'), {
        target: { value: 'strategy games' },
      });
      fireEvent.click(screen.getByRole('button', { name: 'Recommend an activity' }));

      await waitFor(() =>
        expect(townController.recommendActivity).toHaveBeenCalledWith('town-guide', {
          interests: 'strategy games',
        }),
      );
      expect(stream.mock).not.toHaveBeenCalled();
      // Back to the message box, where the reply is shown
      expect(screen.getByPlaceholderText('Ask anything...')).toBeInTheDocument();
      expect(
        await screen.findByText(
          "Can you recommend an activity for me? I'm interested in: strategy games",
        ),
      ).toBeInTheDocument();
      expect(npcBubbles()[0]).toHaveTextContent('Connect Four 1 in the Basement has an open seat!');
    });

    it('Says there is nothing to catch up on when no conversation is active', async () => {
      renderModal();
      openChat();
      fireEvent.click(await screen.findByRole('button', { name: 'Catch Up on a Conversation' }));
      expect(await screen.findByText(NO_CONVERSATIONS_MESSAGE)).toBeInTheDocument();
    });

    it('Lists active conversations in the catch-up dropdown', async () => {
      townController.listNpcConversations.mockImplementation(
        () =>
          new CancelablePromise(resolve =>
            resolve([
              {
                interactableID: 'Foyer Table 1',
                areaName: 'Foyer Table 1',
                topic: 'Software Engineering Project',
                playerNames: ['Taylor', 'Morgan'],
                occupantCount: 2,
                topicSetAt: 1000,
                messageCount: 3,
              },
            ]),
          ),
      );

      renderModal();
      openChat();
      fireEvent.click(await screen.findByRole('button', { name: 'Catch Up on a Conversation' }));
      const select = await screen.findByLabelText('Which conversation did you miss?');
      expect(
        within(select).getByRole('option', {
          name: 'Software Engineering Project · Taylor & Morgan',
        }),
      ).toBeInTheDocument();
      expect(within(select).getAllByRole('option')).toHaveLength(2); // placeholder + 1

      const catchUp = screen.getByRole('button', { name: 'Catch me up' });
      expect(catchUp).toBeDisabled();
      fireEvent.change(select, { target: { value: 'Foyer Table 1' } });
      fireEvent.click(catchUp);

      expect(
        await screen.findByText('Taylor and Morgan discussed their project.'),
      ).toBeInTheDocument();
      expect(townController.catchUpWithNpc).toHaveBeenCalledWith('town-guide', {
        interactableID: 'Foyer Table 1',
      });
      // The dedicated endpoint supplies the summary, separate from free-form chat.
      expect(stream.mock).not.toHaveBeenCalled();
    });
  });

  describe('Activity recommendations', () => {
    /** A recommendation request that only settles when the test says so */
    function heldRecommendation() {
      let settle: (response: RecommendationResponse) => void = () => {};
      let fail: (error: Error) => void = () => {};
      const cancel = jest.fn();
      townController.recommendActivity.mockImplementationOnce(
        () =>
          new CancelablePromise<RecommendationResponse>((resolve, reject, onCancel) => {
            settle = resolve;
            fail = reject;
            onCancel(cancel);
          }),
      );
      return {
        cancel,
        settle: (response: RecommendationResponse) => act(async () => settle(response)),
        fail: (error: Error) => act(async () => fail(error)),
      };
    }

    const askForActivity = async (interests = '') => {
      fireEvent.click(await screen.findByRole('button', { name: 'Find an Activity' }));
      if (interests) {
        fireEvent.change(screen.getByLabelText('What are you in the mood for?'), {
          target: { value: interests },
        });
      }
      fireEvent.click(screen.getByRole('button', { name: 'Recommend an activity' }));
    };

    it('Shows that it is working and blocks other requests until the guide replies', async () => {
      const held = heldRecommendation();
      renderModal();
      openChat();
      await askForActivity();

      expect(await screen.findByText('Finding an activity...')).toBeInTheDocument();
      fireEvent.change(screen.getByPlaceholderText('Ask anything...'), {
        target: { value: 'hello?' },
      });
      expect(screen.getByRole('button', { name: 'Send' })).toBeDisabled();

      await held.settle({ status: 'town_quiet', text: 'The town is quiet right now.' });
      expect(await screen.findByText('The town is quiet right now.')).toBeInTheDocument();
      expect(screen.queryByText('Finding an activity...')).toBeNull();
      expect(screen.getByText('Can you recommend an activity for me?')).toBeInTheDocument();
    });

    it('Sends the recommendation as chat history with the next message', async () => {
      renderModal();
      openChat();
      await askForActivity('strategy games');
      await screen.findByText('Connect Four 1 in the Basement has an open seat!');

      sendMessage('where is the Basement?');
      await waitFor(() => expect(stream.requests).toHaveLength(1));
      expect(stream.requests[0].body).toEqual({
        townID: 'town-1',
        messages: [
          {
            role: 'user',
            content: "Can you recommend an activity for me? I'm interested in: strategy games",
          },
          { role: 'assistant', content: 'Connect Four 1 in the Basement has an open seat!' },
          { role: 'user', content: 'where is the Basement?' },
        ],
      });
    });

    it("Sends the player's answer to a follow-up question back to the guide", async () => {
      townController.recommendActivity
        .mockImplementationOnce(
          () =>
            new CancelablePromise<RecommendationResponse>(resolve =>
              resolve({
                status: 'follow_up',
                text: 'No chess right now. Would Connect Four 1 in the Basement do?',
              }),
            ),
        )
        .mockImplementationOnce(
          () =>
            new CancelablePromise<RecommendationResponse>(resolve =>
              resolve({ status: 'ok', text: 'Then head to Connect Four 1 in the Basement!' }),
            ),
        );
      renderModal();
      openChat();
      await askForActivity('chess');
      await screen.findByText('No chess right now. Would Connect Four 1 in the Basement do?');

      sendMessage('sure, sounds fun');
      await waitFor(() =>
        expect(townController.recommendActivity).toHaveBeenLastCalledWith('town-guide', {
          interests: 'sure, sounds fun',
          isFollowUp: true,
        }),
      );
      expect(await screen.findByText('Then head to Connect Four 1 in the Basement!')).toBeVisible();
      expect(screen.getByText('sure, sounds fun')).toBeInTheDocument();
      expect(stream.mock).not.toHaveBeenCalled();

      // Only one follow-up is asked, so the next message is free chat again
      sendMessage('thanks!');
      await waitFor(() => expect(stream.requests).toHaveLength(1));
      expect(townController.recommendActivity).toHaveBeenCalledTimes(2);
    });

    it('Keeps a long follow-up answer within the request limit', async () => {
      townController.recommendActivity.mockImplementationOnce(
        () =>
          new CancelablePromise<RecommendationResponse>(resolve =>
            resolve({ status: 'follow_up', text: 'Would Connect Four 1 do?' }),
          ),
      );
      renderModal();
      openChat();
      await askForActivity('chess');
      await screen.findByText('Would Connect Four 1 do?');

      sendMessage('a'.repeat(400));
      await waitFor(() => expect(townController.recommendActivity).toHaveBeenCalledTimes(2));
      expect(townController.recommendActivity).toHaveBeenLastCalledWith('town-guide', {
        interests: 'a'.repeat(300),
        isFollowUp: true,
      });
    });

    it('Keeps the fallback message out of the chat history when the guide is unavailable', async () => {
      townController.recommendActivity.mockImplementationOnce(
        () =>
          new CancelablePromise<RecommendationResponse>(resolve =>
            resolve({ status: 'llm_unavailable', text: FALLBACK_MESSAGE }),
          ),
      );
      renderModal();
      openChat();
      await askForActivity();
      expect(await screen.findByText(FALLBACK_MESSAGE)).toBeInTheDocument();

      sendMessage('hi');
      await waitFor(() => expect(stream.requests).toHaveLength(1));
      expect(stream.requests[0].body).toEqual({
        townID: 'town-1',
        messages: [{ role: 'user', content: 'hi' }],
      });
    });

    it('Shows the fallback message when the request fails', async () => {
      const held = heldRecommendation();
      renderModal();
      openChat();
      await askForActivity();
      await screen.findByText('Finding an activity...');

      await held.fail(new Error('Network Error'));
      expect(await screen.findByText(FALLBACK_MESSAGE)).toBeInTheDocument();
      expect(screen.queryByText('Finding an activity...')).toBeNull();
    });

    it('Cancels a request in flight when the chat closes, and never shows its reply', async () => {
      const held = heldRecommendation();
      renderModal();
      openChat();
      await askForActivity();
      await screen.findByText('Finding an activity...');

      act(() => townController.closeNpcChat());
      expect(held.cancel).toHaveBeenCalled();
      openChat();
      await held.settle({ status: 'ok', text: 'A reply from the last chat' });

      await screen.findByTestId('npc-chat-feed');
      expect(screen.queryByText('A reply from the last chat')).toBeNull();
      expect(screen.queryByText('Finding an activity...')).toBeNull();
    });
  });

  describe('Turn cap', () => {
    const lastMessage = "We've covered a lot! Start over if you'd like to keep chatting with me.";

    it('Ends the conversation with a Start over button when free chat reaches the cap', async () => {
      renderModal();
      openChat();
      sendMessage('one more thing');
      await stream.push(sse('turn_limit', { message: lastMessage }));

      expect(await screen.findByText(lastMessage)).toBeInTheDocument();
      expect(screen.queryByPlaceholderText('Ask anything...')).toBeNull();
      expect(screen.getByRole('button', { name: 'Start over' })).toBeVisible();
      expect(screen.getByRole('button', { name: 'Find an Activity' })).toBeDisabled();
      expect(screen.getByRole('button', { name: 'Catch Up on a Conversation' })).toBeDisabled();
    });

    it('Ends the conversation when a recommendation reaches the cap', async () => {
      townController.recommendActivity.mockImplementationOnce(
        () =>
          new CancelablePromise<RecommendationResponse>(resolve =>
            resolve({ status: 'turn_limit', text: lastMessage }),
          ),
      );
      renderModal();
      openChat();
      fireEvent.click(await screen.findByRole('button', { name: 'Find an Activity' }));
      fireEvent.click(screen.getByRole('button', { name: 'Recommend an activity' }));

      expect(await screen.findByText(lastMessage)).toBeInTheDocument();
      expect(screen.getByRole('button', { name: 'Start over' })).toBeVisible();
    });

    it('Starts a new conversation, on the server too, from Start over', async () => {
      const closeSpy = jest.spyOn(townController, 'closeNpcChat');
      const openSpy = jest.spyOn(townController, 'openNpcChat');
      renderModal();
      openChat();
      sendMessage('hi');
      await stream.push(sse('token', { token: 'Hello!' }) + sse('done', {}));
      await screen.findByText('Hello!');
      stream.reset();
      sendMessage('one more thing');
      await stream.push(sse('turn_limit', { message: lastMessage }));
      await screen.findByText(lastMessage);
      closeSpy.mockClear();
      openSpy.mockClear();

      fireEvent.click(screen.getByRole('button', { name: 'Start over' }));

      // Ending and restarting the chat is what resets the turn count on the server
      expect(closeSpy).toHaveBeenCalledTimes(1);
      expect(openSpy).toHaveBeenCalledTimes(1);
      expect(await screen.findByPlaceholderText('Ask anything...')).toBeInTheDocument();
      expect(screen.queryByText(lastMessage)).toBeNull();
      expect(screen.queryByText('Hello!')).toBeNull();
      expect(screen.getByRole('button', { name: 'Find an Activity' })).toBeEnabled();

      stream.reset();
      sendMessage('hi again');
      await waitFor(() => expect(stream.requests).toHaveLength(3));
      expect(stream.requests[2].body).toEqual({
        townID: 'town-1',
        messages: [{ role: 'user', content: 'hi again' }],
      });
    });
  });

  describe('Typed catch-up requests', () => {
    const area: ActiveConversationAreaInfo = {
      interactableID: 'Foyer Table 1',
      areaName: 'Foyer Table 1',
      topic: 'life',
      topicSetAt: 1000,
      playerNames: ['Taylor', 'Morgan'],
      occupantCount: 2,
      messageCount: 2,
    };

    async function openWithConversations(areas: ActiveConversationAreaInfo[]) {
      townController.listNpcConversations.mockImplementation(
        () => new CancelablePromise(resolve => resolve(areas)),
      );
      townController.catchUpWithNpc.mockImplementation(
        () =>
          new CancelablePromise(resolve =>
            resolve({
              status: 'ok',
              interactableID: area.interactableID,
              topic: area.topic,
              windowStart: area.topicSetAt,
              summary: 'The participants greeted each other.',
              bullets: [],
            }),
          ),
      );
      renderModal();
      openChat();
      await act(async () => {});
    }

    it.each(['Catch me up on "life"', 'catch me up on LIFE', 'Please catch up on “life”'])(
      'Uses the dedicated catch-up endpoint for %s',
      async command => {
        await openWithConversations([area]);
        sendMessage(command);
        expect(await screen.findByText('The participants greeted each other.')).toBeInTheDocument();
        expect(townController.catchUpWithNpc).toHaveBeenCalledWith('town-guide', {
          interactableID: area.interactableID,
        });
        expect(stream.mock).not.toHaveBeenCalled();
      },
    );

    it.each([
      ['Catch me up', [area]],
      ['Catch me up on "unknown"', [area]],
      ['Catch me up on "life"', [area, { ...area, interactableID: 'Other table' }]],
      ['Catch me up on "life"', []],
    ] as [string, ActiveConversationAreaInfo[]][])(
      'Opens the picker without guessing for %s with %j',
      async (command, areas) => {
        await openWithConversations(areas);
        sendMessage(command);
        expect(
          await screen.findByText('Choose an active conversation below so I can catch you up.'),
        ).toBeInTheDocument();
        expect(townController.catchUpWithNpc).not.toHaveBeenCalled();
        expect(stream.mock).not.toHaveBeenCalled();
        if (areas.length) {
          expect(screen.getByLabelText('Which conversation did you miss?')).toBeInTheDocument();
        } else {
          expect(screen.getByText(NO_CONVERSATIONS_MESSAGE)).toBeInTheDocument();
        }
      },
    );
  });

  describe('Structured catch-up display', () => {
    const successfulResponse: CatchUpResponse = {
      status: 'ok',
      interactableID: 'Foyer Table 1',
      topic: 'Demo plan',
      windowStart: 1000,
      summary: 'Taylor suggested a small demo. Morgan agreed on Thursday and asked about tests.',
      bullets: [
        { kind: 'point', text: 'Keep the demo small.', raisedBy: ['Taylor'] },
        { kind: 'decision', text: 'Demo on Thursday.', raisedBy: ['Taylor', 'Morgan'] },
        { kind: 'question', text: 'Which tests should we show?', raisedBy: ['Morgan'] },
      ],
    };

    /** Exercises the picker and real feed state using only mocked REST responses. */
    async function requestSummary(response: CatchUpResponse) {
      townController.listNpcConversations.mockImplementation(
        () =>
          new CancelablePromise(resolve =>
            resolve([
              {
                interactableID: response.interactableID,
                areaName: 'Foyer Table 1',
                topic: response.topic ?? 'Demo plan',
                topicSetAt: response.windowStart ?? 1000,
                playerNames: ['Taylor', 'Morgan'],
                occupantCount: 2,
                messageCount: 3,
              },
            ]),
          ),
      );
      townController.catchUpWithNpc.mockImplementation(
        () => new CancelablePromise(resolve => resolve(response)),
      );
      renderModal();
      openChat();
      fireEvent.click(await screen.findByRole('button', { name: 'Catch Up on a Conversation' }));
      fireEvent.change(await screen.findByLabelText('Which conversation did you miss?'), {
        target: { value: response.interactableID },
      });
      fireEvent.click(screen.getByRole('button', { name: 'Catch me up' }));
    }

    it('Shows the topic, paragraph, and three distinct labeled, attributed bullets without padding', async () => {
      await requestSummary(successfulResponse);
      const summary = await screen.findByTestId('npc-catch-up-summary');
      expect(
        within(summary).getByRole('heading', { name: 'Demo plan', level: 3 }),
      ).toBeInTheDocument();
      expect(within(summary).getByText(successfulResponse.summary as string).tagName).toBe('P');
      const list = within(summary).getByRole('list', { name: 'Conversation highlights' });
      const items = within(list).getAllByRole('listitem');
      expect(items).toHaveLength(3);
      ['Point:', 'Decision:', 'Question:'].forEach((label, index) => {
        expect(within(items[index]).getByText(label)).toBeInTheDocument();
        expect(
          within(items[index]).getByText(successfulResponse.bullets[index].text),
        ).toBeInTheDocument();
        expect(
          within(items[index]).getByText(
            `Raised by: ${successfulResponse.bullets[index].raisedBy.join(', ')}`,
          ),
        ).toBeInTheDocument();
      });
      expect(townController.catchUpWithNpc).toHaveBeenCalledTimes(1);
      expect(stream.mock).not.toHaveBeenCalled();
    });

    it('Displays the paragraph without an empty list when the successful response has no bullets', async () => {
      await requestSummary({
        ...successfulResponse,
        summary: 'Only greetings were recorded.',
        bullets: [],
      });
      const summary = await screen.findByTestId('npc-catch-up-summary');
      expect(within(summary).getByText('Only greetings were recorded.')).toBeInTheDocument();
      expect(within(summary).queryByRole('list')).not.toBeInTheDocument();
    });

    it('Renders model-controlled fields as plain text, including HTML-looking content', async () => {
      const response: CatchUpResponse = {
        ...successfulResponse,
        topic: '<img src=x>',
        summary: '<script>model text</script>',
        bullets: [
          { kind: 'point', text: '<em>Keep this literal</em>', raisedBy: ['<b>Taylor</b>'] },
        ],
      };
      await requestSummary(response);
      const summary = await screen.findByTestId('npc-catch-up-summary');
      expect(within(summary).getByRole('heading', { name: '<img src=x>' })).toBeInTheDocument();
      expect(within(summary).getByText('<script>model text</script>')).toBeInTheDocument();
      expect(within(summary).getByText('<em>Keep this literal</em>')).toBeInTheDocument();
      expect(within(summary).getByText('Raised by: <b>Taylor</b>')).toBeInTheDocument();
      expect(summary.querySelector('img, script, em, b')).toBeNull();
      expect(within(summary).getAllByRole('listitem')).toHaveLength(1);
    });

    it.each<[Exclude<CatchUpResponse['status'], 'ok'>, string]>([
      [
        'nothing_missed',
        "You haven't missed any recorded messages. Please wait 12 seconds before requesting another catch-up.",
      ],
      [
        'no_active_area',
        'That conversation is no longer active. Please wait 12 seconds before choosing another conversation.',
      ],
      ['rate_limited', 'Please wait 12 seconds before requesting another catch-up.'],
      [
        'llm_unavailable',
        'The summary service is unavailable. Please wait 12 seconds before trying again.',
      ],
    ])('Displays %s as a normal status bubble without a summary or list', async (status, text) => {
      await requestSummary({
        ...successfulResponse,
        status,
        summary: undefined,
        bullets: [],
        retryAfterSec: 12,
      });
      expect(await screen.findByText(text)).toBeInTheDocument();
      expect(screen.queryByTestId('npc-catch-up-summary')).not.toBeInTheDocument();
      expect(
        screen.queryByRole('list', { name: 'Conversation highlights' }),
      ).not.toBeInTheDocument();
      expect(townController.catchUpWithNpc).toHaveBeenCalledTimes(1);
    });

    it('Keeps ordinary chat normal and excludes the structured catch-up from future LLM history', async () => {
      await requestSummary(successfulResponse);
      await screen.findByTestId('npc-catch-up-summary');
      sendMessage('What next?');
      await waitFor(() => expect(stream.requests).toHaveLength(1));
      expect(stream.requests[0].body).toEqual({
        townID: 'town-1',
        messages: [{ role: 'user', content: 'What next?' }],
      });
      await stream.push(sse('token', { token: 'You can join a conversation.' }) + sse('done', {}));
      expect(await screen.findByText('You can join a conversation.')).toBeInTheDocument();
      const bubbles = npcBubbles();
      const ordinaryReply = bubbles[bubbles.length - 1];
      expect(within(ordinaryReply).queryByRole('heading')).not.toBeInTheDocument();
      expect(within(ordinaryReply).queryByRole('list')).not.toBeInTheDocument();
    });
  });
});
