import { render, screen } from '@testing-library/react';
import React, { useContext } from 'react';
import { act } from 'react-dom/test-utils';
import { ChatMessage } from '../../../../../types/CoveyTownSocket';
import { ChatContext, ChatProvider } from './index';

/* A conversation whose history response the test resolves by hand, so it can land after live messages */
class MockConversation {
  static latest: MockConversation;

  resolveHistory!: (history: ChatMessage[]) => void;

  private _added: ((message: ChatMessage) => void)[] = [];

  private _cleared: (() => void)[] = [];

  constructor() {
    MockConversation.latest = this;
  }

  getMessages = () =>
    new Promise<ChatMessage[]>(resolve => {
      this.resolveHistory = resolve;
    });

  onMessageAdded = (cb: (message: ChatMessage) => void) => this._added.push(cb);

  offMessageAdded = () => {};

  onCleared = (cb: () => void) => this._cleared.push(cb);

  offCleared = () => {};

  close = () => {};

  deliver = (message: ChatMessage) => this._added.forEach(cb => cb(message));

  clear = () => this._cleared.forEach(cb => cb());
}

jest.mock('../../../../../classes/TextConversation', () => ({
  __esModule: true,
  default: jest.fn().mockImplementation(() => new MockConversation()),
}));
// Must be the same object on every render: ChatProvider recreates its conversation when it changes
const mockTownController = {};
jest.mock('../../../../../hooks/useTownController', () => ({
  __esModule: true,
  default: () => mockTownController,
}));

const message = (sid: string): ChatMessage => ({
  sid,
  body: `body ${sid}`,
  author: 'someone',
  dateCreated: new Date(),
  interactableID: 'Table 1',
});

function Bodies(): JSX.Element {
  const { messages } = useContext(ChatContext);
  return <div data-testid='bodies'>{messages.map(m => m.body).join('|')}</div>;
}

describe('ChatProvider history', () => {
  const bodies = () => screen.getByTestId('bodies').textContent;

  beforeEach(() => {
    render(
      <ChatProvider interactableID='Table 1'>
        <Bodies />
      </ChatProvider>,
    );
  });

  it('Shows the conversation so far to a player who just joined', async () => {
    await act(async () => MockConversation.latest.resolveHistory([message('a'), message('b')]));
    expect(bodies()).toEqual('body a|body b');
  });

  it('Keeps live messages that arrived before the history, without duplicating them', async () => {
    act(() => {
      MockConversation.latest.deliver(message('b')); // already in the history
      MockConversation.latest.deliver(message('c')); // sent after the history was read
    });
    await act(async () => MockConversation.latest.resolveHistory([message('a'), message('b')]));
    expect(bodies()).toEqual('body a|body b|body c');
  });

  it('Ignores a history response that lands after the session was cleared', async () => {
    act(() => MockConversation.latest.clear());
    await act(async () => MockConversation.latest.resolveHistory([message('old')]));
    expect(bodies()).toEqual('');
  });
});
