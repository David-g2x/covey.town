import { act, renderHook } from '@testing-library/react-hooks';
import EventEmitter from 'events';
import TownController from '../../../classes/TownController';
import ConversationAreaController from '../../../classes/interactable/ConversationAreaController';
import { CancelablePromise } from '../../../generated/client/core/CancelablePromise';
import {
  ActiveConversationAreaInfo,
  CatchUpResponse,
  CatchUpStatus,
} from '../../../types/CoveyTownSocket';
import useNpcCatchUp, {
  catchUpResponseText,
  catchUpRetryText,
  CONVERSATION_REFRESH_INTERVAL_MS,
} from './useNpcCatchUp';

const option = {
  interactableID: 'Table',
  topic: 'Demo',
  playerNames: ['Alex'],
  areaName: 'Table',
  occupantCount: 1,
  topicSetAt: 1000,
  messageCount: 2,
};
const response: CatchUpResponse = {
  status: 'ok',
  interactableID: 'Table',
  summary: 'Alex suggested a demo.',
  topic: option.topic,
  windowStart: option.topicSetAt,
  retryAfterSec: 25,
  bullets: [{ kind: 'point', text: 'A demo was suggested.', raisedBy: ['Alex'] }],
};
function resolved<T>(value: T) {
  return new CancelablePromise<T>(resolve => resolve(value));
}
class FakeTown extends EventEmitter {
  npcChatOpen = true;

  conversationAreas: ConversationAreaController[] = [];

  listNpcConversations = jest.fn(() => resolved<ActiveConversationAreaInfo[]>([option]));

  catchUpWithNpc = jest.fn(() => resolved(response));
}

describe('useNpcCatchUp', () => {
  let town: FakeTown;
  let addExchange: jest.Mock;
  beforeEach(() => {
    town = new FakeTown();
    addExchange = jest.fn();
  });
  const setup = () =>
    renderHook(
      ({ open }) => useNpcCatchUp(town as unknown as TownController, 'guide', open, addExchange),
      { initialProps: { open: true } },
    );
  const flush = async () =>
    act(async () => {
      await Promise.resolve();
    });

  it('Loads the server list and submits the selected area to the guide endpoint', async () => {
    const { result, unmount } = setup();
    await flush();
    expect(town.listNpcConversations).toHaveBeenCalledWith('guide');
    expect(result.current.conversations).toEqual([option]);
    await act(async () => {
      await result.current.requestCatchUp({ interactableID: 'Table' }, option);
    });
    expect(town.catchUpWithNpc).toHaveBeenCalledWith('guide', { interactableID: 'Table' });
    expect(addExchange).toHaveBeenCalledWith('Catch me up on "Demo"', {
      topic: response.topic,
      summary: response.summary,
      bullets: response.bullets,
    });
    expect(result.current.pending).toBe(false);
    unmount();
  });

  it('Shows loading, prevents simultaneous submissions, and resets after a network error', async () => {
    let fail: (reason: Error) => void = () => undefined;
    town.catchUpWithNpc.mockImplementation(
      () =>
        new CancelablePromise((_resolve, reject) => {
          fail = reject;
        }),
    );
    const { result, unmount } = setup();
    expect(result.current.loadingList).toBe(true);
    await flush();
    let first: Promise<void>;
    act(() => {
      first = result.current.requestCatchUp({ interactableID: 'Table' }, option);
      void result.current.requestCatchUp({ interactableID: 'Table' }, option);
    });
    expect(result.current.pending).toBe(true);
    expect(town.catchUpWithNpc).toHaveBeenCalledTimes(1);
    await act(async () => {
      fail(new Error('network error'));
      await first;
    });
    expect(result.current.pending).toBe(false);
    expect(addExchange.mock.calls[0][1]).toContain('Could not request a summary');
    unmount();
  });

  it.each(['close', 'walk-away', 'unmount'])(
    'Cancels and ignores a late summary after %s',
    async reason => {
      let complete: (value: CatchUpResponse) => void = () => undefined;
      const pending = new CancelablePromise<CatchUpResponse>(resolve => {
        complete = resolve;
      });
      const cancel = jest.spyOn(pending, 'cancel');
      town.catchUpWithNpc.mockReturnValue(pending);
      const { result, rerender, unmount } = setup();
      await flush();
      act(() => {
        void result.current.requestCatchUp({ interactableID: 'Table' }, option);
      });
      if (reason === 'unmount') unmount();
      else {
        // The same event is emitted by manual close and walking out of range.
        act(() => {
          town.npcChatOpen = false;
          town.emit('npcChatChanged', false);
        });
        rerender({ open: false });
        act(() => {
          town.npcChatOpen = true;
          town.emit('npcChatChanged', true);
        });
        rerender({ open: true });
      }
      await act(async () => {
        complete(response);
        await Promise.resolve();
      });
      expect(cancel).toHaveBeenCalledTimes(1);
      expect(addExchange).not.toHaveBeenCalled();
      if (reason !== 'unmount') unmount();
    },
  );

  it('Guards a late reply even if cancellation is ignored and chat closes/reopens between renders', async () => {
    let complete: (value: CatchUpResponse) => void = () => undefined;
    const pending = new CancelablePromise<CatchUpResponse>(resolve => {
      complete = resolve;
    });
    jest.spyOn(pending, 'cancel').mockImplementation(() => undefined);
    town.catchUpWithNpc.mockReturnValue(pending);
    const { result, unmount } = setup();
    await flush();
    act(() => {
      void result.current.requestCatchUp({ interactableID: 'Table' }, option);
    });
    act(() => {
      town.npcChatOpen = false;
      town.emit('npcChatChanged', false);
      town.npcChatOpen = true;
      town.emit('npcChatChanged', true);
    });
    await act(async () => {
      complete(response);
      await Promise.resolve();
    });
    expect(addExchange).not.toHaveBeenCalled();
    unmount();
  });

  it('Ignores a list that arrives after closing, including list errors', async () => {
    let fail: (reason: Error) => void = () => undefined;
    const pending = new CancelablePromise<ActiveConversationAreaInfo[]>((_resolve, reject) => {
      fail = reject;
    });
    jest.spyOn(pending, 'cancel').mockImplementation(() => undefined);
    town.listNpcConversations.mockReturnValue(pending);
    const { result, rerender, unmount } = setup();
    act(() => {
      town.npcChatOpen = false;
      town.emit('npcChatChanged', false);
    });
    rerender({ open: false });
    await act(async () => {
      fail(new Error('late failure'));
      await Promise.resolve();
    });
    expect(result.current.conversations).toEqual([]);
    expect(result.current.listError).toBe('');
    unmount();
  });

  it.each(['topic change', 'last occupant left', 'session cleared'])(
    'Cancels an in-flight summary on %s and removes its subscriptions on unmount',
    async change => {
      const area = new ConversationAreaController('Table', 'Demo');
      const removeListener = jest.spyOn(area, 'removeListener');
      town.conversationAreas = [area];
      let finish: (value: CatchUpResponse) => void = () => undefined;
      const pending = new CancelablePromise<CatchUpResponse>(resolve => {
        finish = resolve;
      });
      const cancel = jest.spyOn(pending, 'cancel').mockImplementation(() => undefined);
      town.catchUpWithNpc.mockReturnValue(pending);
      const { result, unmount } = setup();
      await flush();
      act(() => {
        void result.current.requestCatchUp({ interactableID: 'Table' }, option);
      });
      act(() => {
        if (change === 'topic change') area.topic = 'Different topic';
        if (change === 'last occupant left') area.emit('occupantsChange', []);
        if (change === 'session cleared') town.emit('conversationAreaChatCleared', 'Table');
      });
      await act(async () => {
        finish(response);
        await Promise.resolve();
      });
      expect(cancel).toHaveBeenCalledTimes(1);
      expect(addExchange).not.toHaveBeenCalled();
      expect(result.current.pending).toBe(false);
      unmount();
      expect(removeListener).toHaveBeenCalledWith('topicChange', expect.any(Function));
      expect(removeListener).toHaveBeenCalledWith('occupantsChange', expect.any(Function));
      expect(town.listenerCount('conversationAreaChatCleared')).toBe(0);
      expect(town.listenerCount('npcChatChanged')).toBe(0);
    },
  );

  it.each(['ended', 'new topic', 'same topic, new session'])(
    'Rechecks the server before displaying a response when the conversation has %s',
    async change => {
      const { result, unmount } = setup();
      await flush();
      town.listNpcConversations.mockReturnValue(
        resolved<ActiveConversationAreaInfo[]>(
          change === 'ended'
            ? []
            : [
                {
                  ...option,
                  topic: change === 'new topic' ? 'New topic' : option.topic,
                  topicSetAt: option.topicSetAt + 1,
                },
              ],
        ),
      );
      await act(async () => {
        await result.current.requestCatchUp({ interactableID: 'Table' }, option);
      });
      expect(addExchange).toHaveBeenCalledWith(
        'Catch me up on "Demo"',
        expect.stringContaining('conversation changed'),
      );
      expect(addExchange.mock.calls[0][1]).not.toBe(response.summary);
      expect(addExchange.mock.calls[0][1]).toContain(
        'Please wait 25 seconds before requesting a fresh summary.',
      );
      unmount();
    },
  );

  it('Suppresses the summary when session confirmation fails', async () => {
    const { result, unmount } = setup();
    await flush();
    town.listNpcConversations.mockImplementation(
      () => new CancelablePromise((_resolve, reject) => reject(new Error('offline'))),
    );
    await act(async () => {
      await result.current.requestCatchUp({ interactableID: 'Table' }, option);
    });
    expect(addExchange.mock.calls[0][1]).toContain('Could not request a summary');
    expect(addExchange.mock.calls[0][1]).toContain('Please wait 25 seconds before trying again.');
    expect(result.current.pending).toBe(false);
    unmount();
  });

  it('Cancels session confirmation when chat closes after the POST has resolved', async () => {
    const { result, unmount } = setup();
    await flush();
    let finish: (areas: ActiveConversationAreaInfo[]) => void = () => undefined;
    const confirmation = new CancelablePromise<ActiveConversationAreaInfo[]>(resolve => {
      finish = resolve;
    });
    const cancel = jest.spyOn(confirmation, 'cancel').mockImplementation(() => undefined);
    town.listNpcConversations.mockReturnValue(confirmation);
    act(() => {
      void result.current.requestCatchUp({ interactableID: 'Table' }, option);
    });
    await flush();
    act(() => {
      town.npcChatOpen = false;
      town.emit('npcChatChanged', false);
    });
    await act(async () => {
      finish([option]);
      await Promise.resolve();
    });
    expect(cancel).toHaveBeenCalledTimes(1);
    expect(addExchange).not.toHaveBeenCalled();
    unmount();
  });

  it('Subtracts session-confirmation time before displaying the remaining wait', async () => {
    jest.useFakeTimers();
    try {
      const { result, unmount } = setup();
      await flush();
      let finish: (areas: ActiveConversationAreaInfo[]) => void = () => undefined;
      town.listNpcConversations.mockImplementation(
        () =>
          new CancelablePromise(resolve => {
            finish = resolve;
          }),
      );
      let request: Promise<void>;
      act(() => {
        request = result.current.requestCatchUp({ interactableID: 'Table' }, option);
      });
      await flush();
      act(() => {
        jest.advanceTimersByTime(1500);
      });
      await act(async () => {
        finish([]);
        await request;
      });
      expect(addExchange.mock.calls[0][1]).toBe(
        'That conversation changed while the summary was loading. Please wait 24 seconds before requesting a fresh summary.',
      );
      unmount();
    } finally {
      jest.useRealTimers();
    }
  });

  it('Formats a one-second wait, an expired cooldown, and missing retry metadata clearly', () => {
    expect(catchUpRetryText(1)).toBe('Please wait 1 second before requesting another catch-up.');
    expect(catchUpRetryText(0)).toBe('You can request another catch-up now.');
    expect(catchUpRetryText(undefined)).toBe('Please wait before requesting another catch-up.');
  });

  it('Refreshes the list after a close/reopen batched into one render', async () => {
    const { result, unmount } = setup();
    await flush();
    town.listNpcConversations.mockReturnValue(
      resolved<ActiveConversationAreaInfo[]>([{ ...option, topic: 'Fresh topic' }]),
    );
    act(() => {
      town.npcChatOpen = false;
      town.emit('npcChatChanged', false);
      town.npcChatOpen = true;
      town.emit('npcChatChanged', true);
    });
    await flush();
    expect(result.current.conversations[0].topic).toBe('Fresh topic');
    unmount();
  });

  it('Reports list errors and refreshes topics/occupants from the server', async () => {
    jest.useFakeTimers();
    try {
      town.listNpcConversations.mockImplementationOnce(
        () => new CancelablePromise((_resolve, reject) => reject(new Error('offline'))),
      );
      const { result, unmount } = setup();
      await flush();
      expect(result.current.listError).toContain('Could not load');
      act(() => {
        jest.advanceTimersByTime(CONVERSATION_REFRESH_INTERVAL_MS);
      });
      await flush();
      expect(result.current.listError).toBe('');
      expect(result.current.conversations).toEqual([option]);
      unmount();
      const calls = town.listNpcConversations.mock.calls.length;
      act(() => {
        jest.advanceTimersByTime(3 * CONVERSATION_REFRESH_INTERVAL_MS);
      });
      expect(town.listNpcConversations).toHaveBeenCalledTimes(calls);
    } finally {
      jest.useRealTimers();
    }
  });

  it.each<CatchUpStatus>(['nothing_missed', 'no_active_area', 'rate_limited', 'llm_unavailable'])(
    'Displays %s without an invented summary',
    async status => {
      town.catchUpWithNpc.mockReturnValue(
        resolved<CatchUpResponse>({
          ...response,
          status,
          summary: undefined,
          bullets: [],
          retryAfterSec: 12,
        }),
      );
      const { result, unmount } = setup();
      await flush();
      await act(async () => {
        await result.current.requestCatchUp({ interactableID: 'Table' }, option);
      });
      expect(addExchange.mock.calls[0][1]).toBe(
        catchUpResponseText({ ...response, status, retryAfterSec: 12 }),
      );
      if (status === 'rate_limited') expect(addExchange.mock.calls[0][1]).toContain('12 seconds');
      if (status === 'no_active_area') expect(result.current.conversations).toEqual([]);
      unmount();
    },
  );
});
