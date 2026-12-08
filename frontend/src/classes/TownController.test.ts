import { mock, mockClear, MockProxy } from 'jest-mock-extended';
import { nanoid } from 'nanoid';
import { LoginController } from '../contexts/LoginControllerContext';
import {
  EventNames,
  getEventListener,
  mockTownControllerConnection,
  ReceivedEventParameter,
} from '../TestUtils';
import {
  ChatMessage,
  ConversationArea as ConversationAreaModel,
  CoveyTownSocket,
  NpcModel,
  Player as PlayerModel,
  PlayerLocation,
  ServerToClientEvents,
  TownJoinResponse,
  ViewingArea,
} from '../types/CoveyTownSocket';
import { isConversationArea, isViewingArea } from '../types/TypeUtils';
import PlayerController from './PlayerController';
import TownController, {
  isWithinNpcChatRange,
  NPC_CHAT_RADIUS_PX,
  TownEvents,
} from './TownController';
import ViewingAreaController from './interactable/ViewingAreaController';

/**
 * Mocks the socket-io client constructor such that it will always return the same
 * mockSocket instance. Returns that mockSocket instance to the caller of this function,
 * allowing tests to make assertions about the messages emitted to the socket, and also to
 * simulate the receipt of events, @see getEventListener
 */
const mockSocket = mock<CoveyTownSocket>();
jest.mock('socket.io-client', () => {
  const actual = jest.requireActual('socket.io-client');
  return {
    ...actual,
    io: () => mockSocket,
  };
});

describe('TownController', () => {
  let mockLoginController: MockProxy<LoginController>;
  let userName: string;
  let townID: string;
  beforeAll(() => {
    mockLoginController = mock<LoginController>();
    process.env.NEXT_PUBLIC_TOWNS_SERVICE_URL = 'test';
  });
  let testController: TownController;

  /**
   * Testing harness that mocks the arrival of an event from the CoveyTownSocket and expects that
   * a given listener is invoked, optionally with an expected listener parameter.
   *
   * Returns a mock listener callback that represents the listener under expectation
   *
   * @param receivedEvent
   * @param receivedParameter
   * @param listenerToExpect
   * @param expectedListenerParam
   * @returns mock listener mock
   */
  const emitEventAndExpectListenerFiring = <
    ReceivedEventFromSocket extends EventNames<ServerToClientEvents>,
    ExpectedListenerName extends EventNames<TownEvents>,
  >(
    receivedEvent: ReceivedEventFromSocket,
    receivedParameter: ReceivedEventParameter<ReceivedEventFromSocket>,
    listenerToExpect: ExpectedListenerName,
    expectedListenerParam?: Parameters<TownEvents[ExpectedListenerName]>[0],
  ): jest.MockedFunction<TownEvents[ExpectedListenerName]> => {
    const eventListener = getEventListener(mockSocket, receivedEvent);
    const mockListener = jest.fn() as jest.MockedFunction<TownEvents[ExpectedListenerName]>;
    testController.addListener(listenerToExpect, mockListener);
    eventListener(receivedParameter);
    if (expectedListenerParam === undefined) {
      expect(mockListener).toHaveBeenCalled();
    } else {
      expect(mockListener).toHaveBeenCalledWith(expectedListenerParam);
    }
    return mockListener;
  };

  beforeEach(() => {
    mockClear(mockSocket);
    userName = nanoid();
    townID = nanoid();
    testController = new TownController({ userName, townID, loginController: mockLoginController });
  });
  /** Checks how the controller stores NPC data and notifies local listeners. */
  describe('NPC data', () => {
    let npcData: NpcModel;
    let initialData: TownJoinResponse;

    /** Creates fresh NPC and joining data before each test. */
    beforeEach(() => {
      npcData = {
        id: 'town-guide',
        name: 'Jane Doe',
        appearance: 'sky-explorer-female',
        personality: 'friendly-helper',
        location: {
          x: 100,
          y: 200,
          rotation: 'front',
          moving: false,
        },
        state: 'patrolling',
      };

      const userID = nanoid();
      initialData = {
        userID,
        sessionToken: nanoid(),
        providerVideoToken: nanoid(),
        friendlyName: 'NPC testing town',
        isPubliclyListed: true,
        currentPlayers: [
          {
            id: userID,
            userName,
            location: {
              x: 0,
              y: 0,
              rotation: 'front',
              moving: false,
            },
          },
        ],
        interactables: [],
        npc: npcData,
      };
    });

    /** Checks that joining stores NPC data before notifying local listeners. */
    it('Stores initial NPC data before emitting npcUpdated and connect', async () => {
      const npcListener = jest.fn((npc: NpcModel | undefined) => {
        expect(npc).toEqual(npcData);
        expect(testController.npc).toEqual(npcData);
      });
      const connectListener = jest.fn(() => {
        expect(testController.npc).toEqual(npcData);
      });

      testController.addListener('npcUpdated', npcListener);
      testController.addListener('connect', connectListener);

      await mockTownControllerConnection(testController, mockSocket, initialData);

      expect(npcListener).toHaveBeenCalledTimes(1);
      expect(connectListener).toHaveBeenCalledTimes(1);
    });

    /** Checks that the controller handles a town without an initialized NPC. */
    it('Has no NPC before connecting or when joining without NPC data', async () => {
      expect(testController.npc).toBeUndefined();

      delete initialData.npc;
      const listener = jest.fn();
      testController.addListener('npcUpdated', listener);

      await mockTownControllerConnection(testController, mockSocket, initialData);

      expect(testController.npc).toBeUndefined();
      expect(listener).toHaveBeenCalledTimes(1);
      expect(listener).toHaveBeenCalledWith(undefined);
    });

    /** Checks that socket updates replace NPC data before notifying listeners. */
    it('Stores updated NPC data and emits one local notification', async () => {
      await mockTownControllerConnection(testController, mockSocket, initialData);

      const updatedNpc: NpcModel = {
        ...npcData,
        location: {
          x: 300,
          y: 250,
          rotation: 'left',
          moving: false,
        },
        state: 'facing-player',
      };
      const listener = jest.fn((npc: NpcModel | undefined) => {
        expect(npc).toEqual(updatedNpc);
        expect(testController.npc).toEqual(updatedNpc);
      });
      testController.addListener('npcUpdated', listener);

      getEventListener(mockSocket, 'npcUpdated')(updatedNpc);

      expect(testController.npc).toEqual(updatedNpc);
      expect(listener).toHaveBeenCalledTimes(1);
    });

    /** Checks that a town can receive its first NPC after joining without one. */
    it('Stores NPC updates after joining without NPC data', async () => {
      delete initialData.npc;
      await mockTownControllerConnection(testController, mockSocket, initialData);

      const listener = emitEventAndExpectListenerFiring(
        'npcUpdated',
        npcData,
        'npcUpdated',
        npcData,
      );

      expect(testController.npc).toEqual(npcData);
      expect(listener).toHaveBeenCalledTimes(1);
    });

    /** Checks that changing received data cannot change the stored NPC. */
    it('Stores copies of initial NPC data and subsequent socket updates', async () => {
      await mockTownControllerConnection(testController, mockSocket, initialData);

      npcData.location.x = 999;
      expect(testController.npc?.location.x).toBe(100);

      const updatedNpc: NpcModel = {
        ...npcData,
        location: { ...npcData.location, x: 300 },
      };
      getEventListener(mockSocket, 'npcUpdated')(updatedNpc);

      updatedNpc.location.x = 888;
      expect(testController.npc?.location.x).toBe(300);
    });

    /** Checks that callers cannot change stored NPC data through the getter. */
    it('Returns a copy of the stored NPC data', async () => {
      await mockTownControllerConnection(testController, mockSocket, initialData);

      const snapshot = testController.npc;
      if (!snapshot) {
        throw new Error('Expected an initialized NPC');
      }

      snapshot.name = 'Changed';
      snapshot.location.x = 999;

      expect(testController.npc).toEqual(npcData);
    });

    /** Checks that local listeners cannot change the stored NPC data. */
    it('Passes a copy of the stored NPC data to local listeners', () => {
      testController.addListener('npcUpdated', npc => {
        if (npc) {
          npc.name = 'Changed';
          npc.location.x = 999;
        }
      });

      getEventListener(mockSocket, 'npcUpdated')(npcData);

      expect(testController.npc).toEqual(npcData);
    });

    /** Proximity to the NPC and the chat window's open state */
    describe('NPC proximity and chat', () => {
      const receiveNpc = (npc: NpcModel | undefined) =>
        getEventListener(mockSocket, 'npcUpdated')(npc as NpcModel);

      it('Starts out not near the NPC and not chatting', () => {
        expect(testController.isNearNpc).toBe(false);
        expect(testController.npcChatOpen).toBe(false);
      });

      it('Emits npcProximityChange only when proximity changes', () => {
        receiveNpc(npcData);
        const listener = jest.fn();
        testController.addListener('npcProximityChange', listener);

        testController.setNearNpc(true);
        testController.setNearNpc(true);
        testController.setNearNpc(false);

        expect(listener.mock.calls).toEqual([[true], [false]]);
        expect(testController.isNearNpc).toBe(false);
      });

      it('Is never near an NPC that does not exist', () => {
        const listener = jest.fn();
        testController.addListener('npcProximityChange', listener);

        testController.setNearNpc(true);

        expect(testController.isNearNpc).toBe(false);
        expect(listener).not.toHaveBeenCalled();
      });

      it('Opens the chat only when near the NPC', () => {
        receiveNpc(npcData);
        const listener = jest.fn();
        testController.addListener('npcChatChanged', listener);

        expect(testController.openNpcChat()).toBe(false);
        testController.setNearNpc(true);
        expect(testController.openNpcChat()).toBe(true);
        expect(testController.openNpcChat()).toBe(true);

        expect(listener.mock.calls).toEqual([[true]]);
        expect(testController.npcChatOpen).toBe(true);
      });

      it('Emits npcChatChanged(false) once when the chat is closed', () => {
        receiveNpc(npcData);
        testController.setNearNpc(true);
        testController.openNpcChat();
        const listener = jest.fn();
        testController.addListener('npcChatChanged', listener);

        testController.closeNpcChat();
        testController.closeNpcChat();

        expect(listener.mock.calls).toEqual([[false]]);
        expect(testController.npcChatOpen).toBe(false);
      });

      it('Ends the chat and proximity when the NPC goes away', () => {
        receiveNpc(npcData);
        testController.setNearNpc(true);
        testController.openNpcChat();
        const chatListener = jest.fn();
        const proximityListener = jest.fn();
        testController.addListener('npcChatChanged', chatListener);
        testController.addListener('npcProximityChange', proximityListener);

        receiveNpc(undefined);

        expect(chatListener).toHaveBeenCalledWith(false);
        expect(proximityListener).toHaveBeenCalledWith(false);
        expect(testController.npcChatOpen).toBe(false);
        expect(testController.isNearNpc).toBe(false);
      });

      it('Keeps the chat open when the NPC moves', () => {
        receiveNpc(npcData);
        testController.setNearNpc(true);
        testController.openNpcChat();

        receiveNpc({ ...npcData, location: { ...npcData.location, x: 120 } });

        expect(testController.npcChatOpen).toBe(true);
      });

      it('Closes the chat when the player walks out of range, and cannot reopen it from there', () => {
        receiveNpc(npcData);
        testController.setNearNpc(true);
        testController.openNpcChat();
        const chatListener = jest.fn();
        testController.addListener('npcChatChanged', chatListener);

        testController.setNearNpc(false);

        expect(testController.isNearNpc).toBe(false);
        expect(testController.npcChatOpen).toBe(false);
        expect(chatListener.mock.calls).toEqual([[false]]);

        // It only opens again after walking back
        expect(testController.openNpcChat()).toBe(false);
        testController.setNearNpc(true);
        expect(testController.openNpcChat()).toBe(true);
      });

      describe('telling the server (Task 3.7)', () => {
        /** The npcIDs this controller sent for one client-to-server event, in order */
        const emitted = (event: 'npcChatStarted' | 'npcChatEnded'): string[] =>
          mockSocket.emit.mock.calls
            .filter(eachCall => eachCall[0] === event)
            .map(eachCall => eachCall[1] as string);

        beforeEach(() => {
          receiveNpc(npcData);
          testController.setNearNpc(true);
          mockSocket.emit.mockClear();
        });

        it('Emits npcChatStarted when the chat actually opens, and not again', () => {
          expect(testController.openNpcChat()).toBe(true);
          expect(emitted('npcChatStarted')).toEqual([npcData.id]);

          testController.openNpcChat();
          expect(emitted('npcChatStarted')).toEqual([npcData.id]);
        });
        it('Emits nothing when opening is refused because we are out of range', () => {
          testController.setNearNpc(false);
          mockSocket.emit.mockClear();

          expect(testController.openNpcChat()).toBe(false);
          expect(emitted('npcChatStarted')).toEqual([]);
        });
        it('Emits npcChatEnded when the chat actually closes, and not again', () => {
          testController.openNpcChat();
          mockSocket.emit.mockClear();

          testController.closeNpcChat();
          expect(emitted('npcChatEnded')).toEqual([npcData.id]);

          testController.closeNpcChat();
          expect(emitted('npcChatEnded')).toEqual([npcData.id]);
        });
        it('Emits npcChatEnded when walking out of range closes the chat', () => {
          testController.openNpcChat();
          mockSocket.emit.mockClear();

          testController.setNearNpc(false);

          expect(testController.npcChatOpen).toBe(false);
          expect(emitted('npcChatEnded')).toEqual([npcData.id]);
        });
        it('Closes on npcChatClosed from the server, answering with exactly one npcChatEnded', () => {
          testController.openNpcChat();
          mockSocket.emit.mockClear();
          const chatListener = jest.fn();
          testController.addListener('npcChatChanged', chatListener);

          getEventListener(mockSocket, 'npcChatClosed')(npcData.id);

          expect(testController.npcChatOpen).toBe(false);
          expect(chatListener.mock.calls).toEqual([[false]]);
          expect(emitted('npcChatEnded')).toEqual([npcData.id]);
        });
        it('Releases the NPC when a late npcChatClosed closes a reopened window', () => {
          // The rejection of the first npcChatStarted arrives only after the player has closed
          // and reopened the window. Closing silently would leave the server holding them as a
          // chatter, with the NPC stopped for the whole town.
          testController.openNpcChat();
          testController.closeNpcChat();
          testController.openNpcChat();
          mockSocket.emit.mockClear();

          getEventListener(mockSocket, 'npcChatClosed')(npcData.id);

          expect(testController.npcChatOpen).toBe(false);
          expect(emitted('npcChatEnded')).toEqual([npcData.id]);
        });
        it('Ignores npcChatClosed when no chat is open, emitting nothing', () => {
          const chatListener = jest.fn();
          testController.addListener('npcChatChanged', chatListener);

          getEventListener(mockSocket, 'npcChatClosed')(npcData.id);

          expect(testController.npcChatOpen).toBe(false);
          expect(chatListener).not.toHaveBeenCalled();
          expect(emitted('npcChatEnded')).toEqual([]);
        });
      });

      it('Closes the chat when we disconnect', () => {
        receiveNpc(npcData);
        testController.setNearNpc(true);
        testController.openNpcChat();
        const chatListener = jest.fn();
        testController.addListener('npcChatChanged', chatListener);

        testController.disconnect();

        expect(chatListener.mock.calls).toEqual([[false]]);
        expect(testController.npcChatOpen).toBe(false);
      });

      it('Closes the chat when the town closes', () => {
        receiveNpc(npcData);
        testController.setNearNpc(true);
        testController.openNpcChat();
        const chatListener = jest.fn();
        testController.addListener('npcChatChanged', chatListener);

        getEventListener(mockSocket, 'townClosing')();

        expect(chatListener.mock.calls).toEqual([[false]]);
        expect(testController.npcChatOpen).toBe(false);
      });
    });
  });
  describe('isWithinNpcChatRange', () => {
    it('Is true within 3 tiles and false beyond', () => {
      expect(NPC_CHAT_RADIUS_PX).toBe(96);
      expect(isWithinNpcChatRange({ x: 0, y: 0 }, { x: 96, y: 0 })).toBe(true);
      expect(isWithinNpcChatRange({ x: 0, y: 0 }, { x: 60, y: 60 })).toBe(true);
      expect(isWithinNpcChatRange({ x: 0, y: 0 }, { x: 70, y: 70 })).toBe(false);
      expect(isWithinNpcChatRange({ x: 0, y: 0 }, { x: 0, y: 97 })).toBe(false);
    });
  });
  describe('renewVideoToken', () => {
    // Agora rechecks the token for the whole session and disconnects a client whose token
    // expires. The adapter answers Agora's warning by calling
    // this, so without it video dies after an hour -- and because a room disconnect is routed to
    // disconnect() in App.tsx, the player would be thrown out of the town with it.
    function respondWith(token: string) {
      const listener = mockSocket.on.mock.calls.find(
        eachCall => eachCall[0] === 'videoTokenRenewed',
      );
      expect(listener).toBeDefined();
      (listener?.[1] as unknown as (renewed: string) => void)(token);
    }

    it('asks the townsService for a token, naming neither the town nor the player', async () => {
      const pending = testController.renewVideoToken();
      // No payload: the server reads the town and the player from the socket, so this cannot be
      // used to obtain anybody else's token.
      expect(mockSocket.emit).toBeCalledWith('videoTokenRequested');
      respondWith('the-renewed-token');

      await expect(pending).resolves.toEqual('the-renewed-token');
    });

    it('stores the new token, so a later read does not serve the expired one', async () => {
      const pending = testController.renewVideoToken();
      respondWith('the-renewed-token');
      await pending;

      expect(testController.providerVideoToken).toEqual('the-renewed-token');
    });

    it('stops listening once answered, so one renewal does not resolve the next', async () => {
      const pending = testController.renewVideoToken();
      respondWith('the-renewed-token');
      await pending;

      expect(mockSocket.off).toBeCalledWith('videoTokenRenewed', expect.any(Function));
    });

    it('rejects rather than hanging when the townsService never answers', async () => {
      jest.useFakeTimers();
      try {
        const pending = testController.renewVideoToken();
        const asserted = expect(pending).rejects.toThrowError();
        jest.advanceTimersByTime(60000);
        await asserted;
      } finally {
        jest.useRealTimers();
      }
    });
  });
  describe('With an unsuccesful connection', () => {
    it('Throws an error', async () => {
      mockSocket.on.mockImplementation((eventName, eventListener) => {
        if (eventName === 'disconnect') {
          const listener = eventListener as () => void;
          listener();
        }
        return mockSocket;
      });
      await expect(testController.connect()).rejects.toThrowError();
      mockSocket.on.mockReset();
    });
  });
  describe('With a successful connection', () => {
    let townJoinResponse: TownJoinResponse;

    beforeEach(async () => {
      townJoinResponse = await mockTownControllerConnection(testController, mockSocket);
    });
    it('Initializes the properties of the controller', () => {
      expect(testController.providerVideoToken).toEqual(townJoinResponse.providerVideoToken);
      expect(testController.friendlyName).toEqual(townJoinResponse.friendlyName);
      expect(testController.townIsPubliclyListed).toEqual(townJoinResponse.isPubliclyListed);
      expect(testController.sessionToken).toEqual(townJoinResponse.sessionToken);
      expect(testController.userID).toEqual(townJoinResponse.userID);
    });

    it('Forwards update town calls to local CoveyTownEvents listeners', () => {
      const newFriendlyName = nanoid();
      emitEventAndExpectListenerFiring(
        'townSettingsUpdated',
        { friendlyName: newFriendlyName },
        'townSettingsUpdated',
        { friendlyName: newFriendlyName },
      );
    });
    it('Forwards delete town calls to local CoveyTownEvents listeners', () => {
      emitEventAndExpectListenerFiring('townClosing', undefined, 'disconnect', undefined);
    });
    it('Forwards chat messages to local CoveyTownEvents listeners', () => {
      const message: ChatMessage = {
        author: nanoid(),
        body: nanoid(),
        dateCreated: new Date(),
        sid: nanoid(),
      };
      emitEventAndExpectListenerFiring('chatMessage', message, 'chatMessage', message);
    });
    it('Forwards conversationAreaChatCleared events to local CoveyTownEvents listeners', () => {
      const areaID = nanoid();
      emitEventAndExpectListenerFiring(
        'conversationAreaChatCleared',
        areaID,
        'conversationAreaChatCleared',
        areaID,
      );
    });
    it("Emits the local player's movement updates to the socket and to locally subscribed CoveyTownEvents listeners", () => {
      const newLocation: PlayerLocation = { ...testController.ourPlayer.location, x: 10, y: 10 };
      const expectedPlayerUpdate = testController.ourPlayer;
      expectedPlayerUpdate.location = newLocation;
      const movedPlayerListener = jest.fn();

      testController.addListener('playerMoved', movedPlayerListener);

      testController.emitMovement(newLocation);

      //Emits the event to the socket
      expect(mockSocket.emit).toBeCalledWith('playerMovement', newLocation);

      //Emits the playerMovement event to locally subscribed listerners, indicating that the player moved
      expect(movedPlayerListener).toBeCalledWith(expectedPlayerUpdate);

      //Uses the correct (new) location when emitting that update locally
      expect(expectedPlayerUpdate.location).toEqual(newLocation);
    });
    it('Emits locally written chat messages to the socket, and dispatches no other events', () => {
      const testMessage: ChatMessage = {
        author: nanoid(),
        body: nanoid(),
        dateCreated: new Date(),
        sid: nanoid(),
      };
      testController.emitChatMessage(testMessage);

      expect(mockSocket.emit).toBeCalledWith('chatMessage', testMessage);
    });
    it('Emits interactableAreasChanged when a conversation area is created', () => {
      const newConvArea = townJoinResponse.interactables.find(
        eachInteractable => isConversationArea(eachInteractable) && !eachInteractable.topic,
      ) as ConversationAreaModel;
      if (newConvArea) {
        newConvArea.topic = nanoid();
        newConvArea.occupants = [townJoinResponse.userID];
        emitEventAndExpectListenerFiring(
          'interactableUpdate',
          newConvArea,
          'interactableAreasChanged',
        );
      } else {
        fail('Did not find an existing, empty conversation area in the town join response');
      }
    });
    describe('interactableUpdate events', () => {
      describe('Conversation Area updates', () => {
        function emptyConversationArea() {
          return {
            ...(townJoinResponse.interactables.find(
              eachInteractable =>
                isConversationArea(eachInteractable) && eachInteractable.occupants.length == 0,
            ) as ConversationAreaModel),
          };
        }
        function occupiedConversationArea() {
          return {
            ...(townJoinResponse.interactables.find(
              eachInteractable =>
                isConversationArea(eachInteractable) && eachInteractable.occupants.length > 0,
            ) as ConversationAreaModel),
          };
        }
        it('Emits a interactableAreasChanged event with the updated list of conversation areas if the area is newly occupied', () => {
          const convArea = emptyConversationArea();
          convArea.occupants = [townJoinResponse.userID];
          convArea.topic = nanoid();
          const updatedConversationAreas = testController.conversationAreas;

          emitEventAndExpectListenerFiring(
            'interactableUpdate',
            convArea,
            'interactableAreasChanged',
          );

          const updatedController = updatedConversationAreas.find(
            eachArea => eachArea.id === convArea.id,
          );
          expect(updatedController?.topic).toEqual(convArea.topic);
          expect(updatedController?.occupants.map(eachOccupant => eachOccupant.id)).toEqual(
            convArea.occupants,
          );
          expect(updatedController?.toInteractableAreaModel()).toEqual({
            id: convArea.id,
            topic: convArea.topic,
            occupants: [townJoinResponse.userID],
            type: 'ConversationArea',
          });
        });
        it('Emits a interactableAreasChanged event with the updated list of converation areas if the area is newly vacant', () => {
          const convArea = occupiedConversationArea();
          convArea.occupants = [];
          convArea.topic = undefined;
          const updatedConversationAreas = testController.conversationAreas;

          emitEventAndExpectListenerFiring(
            'interactableUpdate',
            convArea,
            'interactableAreasChanged',
          );
          const updatedController = updatedConversationAreas.find(
            eachArea => eachArea.id === convArea.id,
          );
          expect(updatedController?.topic).toEqual(convArea.topic);
          expect(updatedController?.occupants.map(eachOccupant => eachOccupant.id)).toEqual(
            convArea.occupants,
          );
        });
        it('Does not emit a conversationAreasChanged event if the set of active areas has not changed', () => {
          const convArea = occupiedConversationArea();
          convArea.topic = nanoid();
          const updatedConversationAreas = testController.conversationAreas;

          const eventListener = getEventListener(mockSocket, 'interactableUpdate');
          const mockListener = jest.fn() as jest.MockedFunction<
            TownEvents['interactableAreasChanged']
          >;
          testController.addListener('interactableAreasChanged', mockListener);
          eventListener(convArea);
          expect(mockListener).not.toBeCalled();

          const updatedController = updatedConversationAreas.find(
            eachArea => eachArea.id === convArea.id,
          );
          expect(updatedController?.topic).toEqual(convArea.topic);
          expect(updatedController?.occupants.map(eachOccupant => eachOccupant.id)).toEqual(
            convArea.occupants,
          );
        });
        it('Emits a topicChange event if the topic of a conversation area changes', () => {
          const convArea = occupiedConversationArea();
          convArea.topic = nanoid();
          //Set up a topicChange listener
          const topicChangeListener = jest.fn();
          const convAreaController = testController.conversationAreas.find(
            eachArea => eachArea.id === convArea.id,
          );
          if (!convAreaController) {
            fail('Could not find conversation area controller');
            return;
          }
          convAreaController.addListener('topicChange', topicChangeListener);

          // Perform the update
          const eventListener = getEventListener(mockSocket, 'interactableUpdate');
          eventListener(convArea);

          expect(topicChangeListener).toBeCalledWith(convArea.topic);
        });
        it('Does not emit a topicChange event if the topic is unchanged', () => {
          const convArea = occupiedConversationArea();
          //Set up a topicChange listener
          const topicChangeListener = jest.fn();
          const convAreaController = testController.conversationAreas.find(
            eachArea => eachArea.id === convArea.id,
          );
          if (!convAreaController) {
            fail('Could not find conversation area controller');
          }
          convAreaController.addListener('topicChange', topicChangeListener);

          // Perform the update
          const eventListener = getEventListener(mockSocket, 'interactableUpdate');
          eventListener(convArea);

          expect(topicChangeListener).not.toBeCalled();
        });
        it('Emits an occupantsChange event if the occupants changed', () => {
          const convArea = occupiedConversationArea();
          convArea.occupants = [townJoinResponse.userID, townJoinResponse.currentPlayers[1].id];

          //Set up an occupantsChange listener
          const occupantsChangeListener = jest.fn();
          const convAreaController = testController.conversationAreas.find(
            eachArea => eachArea.id === convArea.id,
          );
          if (!convAreaController) {
            fail('Could not find conversation area controller');
          }
          convAreaController.addListener('occupantsChange', occupantsChangeListener);

          // Perform the update
          const eventListener = getEventListener(mockSocket, 'interactableUpdate');
          eventListener(convArea);

          expect(occupantsChangeListener).toBeCalledTimes(1);
        });
        it('Does not emit an occupantsChange if the occupants have not changed', () => {
          const convArea = occupiedConversationArea();
          convArea.topic = nanoid();

          //Set up an occupantsChange listener
          const occupantsChangeListener = jest.fn();
          const convAreaController = testController.conversationAreas.find(
            eachArea => eachArea.id === convArea.id,
          );
          if (!convAreaController) {
            fail('Could not find conversation area controller');
          }
          convAreaController.addListener('occupantsChange', occupantsChangeListener);

          // Perform the update
          const eventListener = getEventListener(mockSocket, 'interactableUpdate');
          eventListener(convArea);

          expect(occupantsChangeListener).not.toBeCalled();
        });
      });
      describe('Viewing Area updates', () => {
        function viewingAreaOnTown() {
          return {
            ...(townJoinResponse.interactables.find(eachInteractable =>
              isViewingArea(eachInteractable),
            ) as ViewingArea),
          };
        }
        let viewingArea: ViewingArea;
        let viewingAreaController: ViewingAreaController;
        let eventListener: (update: ViewingArea) => void;
        beforeEach(() => {
          viewingArea = viewingAreaOnTown();
          const controller = testController.viewingAreas.find(
            eachArea => eachArea.id === viewingArea.id,
          );
          if (!controller) {
            fail(`Could not find viewing area controller for viewing area ${viewingArea.id}`);
          }
          viewingAreaController = controller;
          eventListener = getEventListener(mockSocket, 'interactableUpdate');
        });
        it('Updates the viewing area model', () => {
          viewingArea.video = nanoid();
          viewingArea.elapsedTimeSec++;
          viewingArea.isPlaying = !viewingArea.isPlaying;

          eventListener(viewingArea);

          expect(viewingAreaController.toInteractableAreaModel()).toEqual(viewingArea);
        });
        it('Emits a playbackChange event if isPlaying changes', () => {
          const listener = jest.fn();
          viewingAreaController.addListener('playbackChange', listener);

          viewingArea.isPlaying = !viewingArea.isPlaying;
          eventListener(viewingArea);
          expect(listener).toBeCalledWith(viewingArea.isPlaying);
        });
        it('Emits a progressChange event if the elapsedTimeSec chagnes', () => {
          const listener = jest.fn();
          viewingAreaController.addListener('progressChange', listener);

          viewingArea.elapsedTimeSec++;
          eventListener(viewingArea);
          expect(listener).toBeCalledWith(viewingArea.elapsedTimeSec);
        });
        it('Emits a videoChange event if the video changes', () => {
          const listener = jest.fn();
          viewingAreaController.addListener('videoChange', listener);

          viewingArea.video = nanoid();
          eventListener(viewingArea);
          expect(listener).toBeCalledWith(viewingArea.video);
        });
      });
    });
  });
  describe('Processing events that are received over the socket from the townService', () => {
    let testPlayer: PlayerModel;
    let testPlayerPlayersChangedFn: jest.MockedFunction<TownEvents['playersChanged']>;

    beforeEach(() => {
      //Create a new PlayerModel
      testPlayer = {
        id: nanoid(),
        location: { moving: false, rotation: 'back', x: 0, y: 1, interactableID: nanoid() },
        userName: nanoid(),
      };
      //Add that player to the test town
      testPlayerPlayersChangedFn = emitEventAndExpectListenerFiring(
        'playerJoined',
        testPlayer,
        'playersChanged',
      );
    });
    it('Emits playersChanged events when players join', () => {
      expect(testPlayerPlayersChangedFn).toBeCalledWith([
        PlayerController.fromPlayerModel(testPlayer),
      ]);
    });

    it('Emits playersChanged events when players leave', () => {
      emitEventAndExpectListenerFiring('playerDisconnect', testPlayer, 'playersChanged', []);
    });
    it('Emits playerMoved events when players join', async () => {
      emitEventAndExpectListenerFiring(
        'playerJoined',
        testPlayer,
        'playerMoved',
        PlayerController.fromPlayerModel(testPlayer),
      );
    });
    it('Emits playerMoved events when players move', async () => {
      testPlayer.location = {
        moving: true,
        rotation: 'front',
        x: 1,
        y: 0,
        interactableID: nanoid(),
      };
      emitEventAndExpectListenerFiring(
        'playerMoved',
        testPlayer,
        'playerMoved',
        PlayerController.fromPlayerModel(testPlayer),
      );
    });
  });
  it('Disconnects the socket and clears the coveyTownController when disconnection', async () => {
    emitEventAndExpectListenerFiring('townClosing', undefined, 'disconnect');
    expect(mockLoginController.setTownController).toBeCalledWith(null);
  });
});
