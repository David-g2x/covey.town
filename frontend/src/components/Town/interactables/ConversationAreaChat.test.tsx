import { ChakraProvider } from '@chakra-ui/react';
import { render, screen } from '@testing-library/react';
import { nanoid } from 'nanoid';
import React, { ReactNode } from 'react';
import { act } from 'react-dom/test-utils';
import ConversationAreaController from '../../../classes/interactable/ConversationAreaController';
import { useInteractableAreaFriendlyName } from '../../../classes/interactable/InteractableAreaController';
import PlayerController from '../../../classes/PlayerController';
import TownController from '../../../classes/TownController';
import TownControllerContext from '../../../contexts/TownControllerContext';
import { randomLocation } from '../../../TestUtils';
import ConversationAreaChat from './ConversationAreaChat';

// The chat internals are covered elsewhere; here we only care which channel the panel opens
jest.mock('../../VideoCall/VideoFrontend/components/ChatProvider', () => ({
  ChatProvider: ({
    children,
    interactableID,
  }: {
    children: ReactNode;
    interactableID?: string;
  }) => (
    <div data-testid='chat-provider' data-interactable-id={interactableID}>
      {children}
    </div>
  ),
}));
jest.mock('../../VideoCall/VideoFrontend/components/ChatWindow/MessageList/MessageList', () => ({
  __esModule: true,
  default: () => <div data-testid='message-list' />,
}));
jest.mock('../../VideoCall/VideoFrontend/components/ChatWindow/ChatInput/ChatInput', () => ({
  __esModule: true,
  default: () => <div data-testid='chat-input' />,
}));

/* Stands in for the social sidebar's entry for an area, which listens for friendlyNameChange */
function SidebarEntry({ area }: { area: ConversationAreaController }): JSX.Element {
  return <span>{useInteractableAreaFriendlyName(area)}</span>;
}

describe('ConversationAreaChat', () => {
  let us: PlayerController;
  let someoneElse: PlayerController;
  let table1: ConversationAreaController;
  let table2: ConversationAreaController;
  let townController: TownController;

  const renderPanel = (townChatOpen = false) =>
    render(
      <ChakraProvider>
        <TownControllerContext.Provider value={townController}>
          <ConversationAreaChat townChatOpen={townChatOpen} />
        </TownControllerContext.Provider>
      </ChakraProvider>,
    );
  const panel = () => screen.queryByTestId('conversation-area-chat');
  const openChannel = () =>
    screen.queryByTestId('chat-provider')?.getAttribute('data-interactable-id');

  beforeEach(() => {
    us = new PlayerController(nanoid(), 'us', randomLocation());
    someoneElse = new PlayerController(nanoid(), 'them', randomLocation());
    table1 = new ConversationAreaController('Table 1');
    table2 = new ConversationAreaController('Table 2');
    // Only the members the hook reads
    townController = {
      userID: us.id,
      conversationAreas: [table1, table2],
    } as unknown as TownController;
  });

  it('Renders nothing when we are not in a conversation area', () => {
    table1.topic = 'cats';
    table1.occupants = [someoneElse];
    renderPanel();
    expect(panel()).toBeNull();
  });

  it('Renders nothing when we are in an area that has no topic', () => {
    table1.occupants = [us];
    renderPanel();
    expect(panel()).toBeNull();
  });

  it('Shows the area chat with its topic when we are already in a topic-ed area', () => {
    table1.topic = 'cats';
    table1.occupants = [us];
    renderPanel();
    expect(panel()).not.toBeNull();
    expect(screen.getByText('cats')).toBeInTheDocument();
    expect(openChannel()).toEqual('Table 1');
  });

  it('Appears when a session starts around us, whichever order occupants/topic arrive in', () => {
    renderPanel();
    expect(panel()).toBeNull();
    act(() => {
      table1.occupants = [us];
    });
    expect(panel()).toBeNull();
    act(() => {
      table1.topic = 'cats';
    });
    expect(openChannel()).toEqual('Table 1');

    act(() => {
      table2.topic = 'dogs';
    });
    act(() => {
      table1.occupants = [];
      table2.occupants = [us];
    });
    expect(openChannel()).toEqual('Table 2');
  });

  it('Shows the new topic (not "(No topic)") for the player whose session just started', () => {
    // Reproduces the real app: the server update arrives outside React, so React 17 renders
    // synchronously inside the controller's topic events. The sidebar also listens for
    // friendlyNameChange, and its re-render makes React flush the panel's mount effects mid-update.
    // Before the fix the controller emitted these events before storing the topic, so the panel
    // read the old (undefined) topic and showed "(No topic)" for the player who created the session.
    const consoleError = jest.spyOn(console, 'error').mockImplementation(() => {}); // act() warning
    try {
      render(
        <ChakraProvider>
          <TownControllerContext.Provider value={townController}>
            <SidebarEntry area={table1} />
            <ConversationAreaChat townChatOpen={false} />
          </TownControllerContext.Provider>
        </ChakraProvider>,
      );
      table1.occupants = [us];
      table1.topic = 'cats'; // deliberately outside act()
      act(() => {}); // flush any remaining effects
      expect(openChannel()).toEqual('Table 1');
      expect(screen.getByRole('heading', { name: 'cats' })).toBeInTheDocument();
      expect(screen.queryByText('(No topic)')).toBeNull();
    } finally {
      consoleError.mockRestore();
    }
  });

  it('Disappears when we leave the area', () => {
    table1.topic = 'cats';
    table1.occupants = [us, someoneElse];
    renderPanel();
    act(() => {
      table1.occupants = [someoneElse];
    });
    expect(panel()).toBeNull();
  });

  it('Disappears when the session ends and the topic is cleared', () => {
    table1.topic = 'cats';
    table1.occupants = [us];
    renderPanel();
    act(() => {
      table1.topic = undefined;
    });
    expect(panel()).toBeNull();
  });

  it('Is not affected by occupant changes in other areas', () => {
    table1.topic = 'cats';
    table1.occupants = [us];
    table2.topic = 'dogs';
    renderPanel();
    act(() => {
      table2.occupants = [someoneElse];
    });
    expect(openChannel()).toEqual('Table 1');
  });

  it('Moves aside when the town-wide chat is open', () => {
    table1.topic = 'cats';
    table1.occupants = [us];
    const { rerender } = renderPanel(false);
    const closedLeft = getComputedStyle(panel() as HTMLElement).left;
    rerender(
      <ChakraProvider>
        <TownControllerContext.Provider value={townController}>
          <ConversationAreaChat townChatOpen={true} />
        </TownControllerContext.Provider>
      </ChakraProvider>,
    );
    const openLeft = getComputedStyle(panel() as HTMLElement).left;
    expect(closedLeft).toEqual('16px');
    expect(openLeft).toEqual('266px');
  });
});
