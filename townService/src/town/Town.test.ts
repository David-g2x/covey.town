import { ITiledMap } from '@jonbell/tiled-map-type-guard';
import { DeepMockProxy, mockClear, mockDeep, mockReset } from 'jest-mock-extended';
import { nanoid } from 'nanoid';
import Player from '../lib/Player';
import TwilioVideo from '../lib/TwilioVideo';
import {
  ClientEventTypes,
  expectArraysToContainSameMembers,
  getEventListener,
  getLastEmittedEvent,
  MockedPlayer,
  mockPlayer,
} from '../TestUtils';
import {
  ChatMessage,
  Interactable,
  PlayerID,
  PlayerLocation,
  TownEmitter,
  ViewingArea as ViewingAreaModel,
} from '../types/CoveyTownSocket';
import ConversationArea from './ConversationArea';
import Town from './Town';

const mockTwilioVideo = mockDeep<TwilioVideo>();
jest.spyOn(TwilioVideo, 'getInstance').mockReturnValue(mockTwilioVideo);

type TestMapDict = {
  [key in string]: ITiledMap;
};
const testingMaps: TestMapDict = {
  twoConv: {
    tiledversion: '1.9.0',
    tileheight: 32,
    tilesets: [],
    tilewidth: 32,
    type: 'map',
    layers: [
      {
        id: 4,
        name: 'Objects',
        objects: [
          {
            type: 'ConversationArea',
            height: 237,
            id: 39,
            name: 'Name1',
            rotation: 0,
            visible: true,
            width: 326,
            x: 40,
            y: 120,
          },
          {
            type: 'ConversationArea',
            height: 266,
            id: 43,
            name: 'Name2',
            rotation: 0,
            visible: true,
            width: 467,
            x: 612,
            y: 120,
          },
        ],
        opacity: 1,
        type: 'objectgroup',
        visible: true,
        x: 0,
        y: 0,
      },
    ],
  },
  overlapping: {
    tiledversion: '1.9.0',
    tileheight: 32,
    tilesets: [],
    tilewidth: 32,
    type: 'map',
    layers: [
      {
        id: 4,
        name: 'Objects',
        objects: [
          {
            type: 'ConversationArea',
            height: 237,
            id: 39,
            name: 'Name1',
            rotation: 0,
            visible: true,
            width: 326,
            x: 40,
            y: 120,
          },
          {
            type: 'ConversationArea',
            height: 266,
            id: 43,
            name: 'Name2',
            rotation: 0,
            visible: true,
            width: 467,
            x: 40,
            y: 120,
          },
        ],
        opacity: 1,
        type: 'objectgroup',
        visible: true,
        x: 0,
        y: 0,
      },
    ],
  },
  noObjects: {
    tiledversion: '1.9.0',
    tileheight: 32,
    tilesets: [],
    tilewidth: 32,
    type: 'map',
    layers: [],
  },
  duplicateNames: {
    tiledversion: '1.9.0',
    tileheight: 32,
    tilesets: [],
    tilewidth: 32,
    type: 'map',
    layers: [
      {
        id: 4,
        name: 'Objects',
        objects: [
          {
            type: 'ConversationArea',
            height: 237,
            id: 39,
            name: 'Name1',
            rotation: 0,
            visible: true,
            width: 326,
            x: 40,
            y: 120,
          },
          {
            type: 'ConversationArea',
            height: 266,
            id: 43,
            name: 'Name1',
            rotation: 0,
            visible: true,
            width: 467,
            x: 612,
            y: 120,
          },
        ],
        opacity: 1,
        type: 'objectgroup',
        visible: true,
        x: 0,
        y: 0,
      },
    ],
  },
  twoViewing: {
    tiledversion: '1.9.0',
    tileheight: 32,
    tilesets: [],
    tilewidth: 32,
    type: 'map',
    layers: [
      {
        id: 4,
        name: 'Objects',
        objects: [
          {
            type: 'ViewingArea',
            height: 237,
            id: 39,
            name: 'Name1',
            rotation: 0,
            visible: true,
            width: 326,
            x: 40,
            y: 120,
          },
          {
            type: 'ViewingArea',
            height: 266,
            id: 43,
            name: 'Name2',
            rotation: 0,
            visible: true,
            width: 467,
            x: 612,
            y: 120,
          },
        ],
        opacity: 1,
        type: 'objectgroup',
        visible: true,
        x: 0,
        y: 0,
      },
    ],
  },
  twoConvOneViewing: {
    tiledversion: '1.9.0',
    tileheight: 32,
    tilesets: [],
    tilewidth: 32,
    type: 'map',
    layers: [
      {
        id: 4,
        name: 'Objects',
        objects: [
          {
            type: 'ConversationArea',
            height: 237,
            id: 39,
            name: 'Name1',
            rotation: 0,
            visible: true,
            width: 326,
            x: 40,
            y: 120,
          },
          {
            type: 'ConversationArea',
            height: 266,
            id: 43,
            name: 'Name2',
            rotation: 0,
            visible: true,
            width: 467,
            x: 612,
            y: 120,
          },
          {
            type: 'ViewingArea',
            height: 237,
            id: 54,
            name: 'Name3',
            properties: [
              {
                name: 'video',
                type: 'string',
                value: 'someURL',
              },
            ],
            rotation: 0,
            visible: true,
            width: 326,
            x: 155,
            y: 566,
          },
        ],
        opacity: 1,
        type: 'objectgroup',
        visible: true,
        x: 0,
        y: 0,
      },
    ],
  },
  twoConvTwoViewing: {
    tiledversion: '1.9.0',
    tileheight: 32,
    tilesets: [],
    tilewidth: 32,
    type: 'map',
    layers: [
      {
        id: 4,
        name: 'Objects',
        objects: [
          {
            type: 'ConversationArea',
            height: 237,
            id: 39,
            name: 'Name1',
            rotation: 0,
            visible: true,
            width: 326,
            x: 40,
            y: 120,
          },
          {
            type: 'ConversationArea',
            height: 266,
            id: 43,
            name: 'Name2',
            rotation: 0,
            visible: true,
            width: 467,
            x: 612,
            y: 120,
          },
          {
            type: 'ViewingArea',
            height: 237,
            id: 54,
            name: 'Name3',
            properties: [
              {
                name: 'video',
                type: 'string',
                value: 'someURL',
              },
            ],
            rotation: 0,
            visible: true,
            width: 326,
            x: 155,
            y: 566,
          },
          {
            type: 'ViewingArea',
            height: 237,
            id: 55,
            name: 'Name4',
            properties: [
              {
                name: 'video',
                type: 'string',
                value: 'someURL',
              },
            ],
            rotation: 0,
            visible: true,
            width: 326,
            x: 600,
            y: 1200,
          },
        ],
        opacity: 1,
        type: 'objectgroup',
        visible: true,
        x: 0,
        y: 0,
      },
    ],
  },
};

describe('Town', () => {
  const townEmitter: DeepMockProxy<TownEmitter> = mockDeep<TownEmitter>();
  let town: Town;
  let player: Player;
  let playerTestData: MockedPlayer;
  let playerID: PlayerID;

  beforeEach(async () => {
    town = new Town(nanoid(), false, nanoid(), townEmitter);
    playerTestData = mockPlayer(town.townID);
    player = await town.addPlayer(playerTestData.userName, playerTestData.socket);
    playerTestData.player = player;
    playerID = player.id;
    // Set this dummy player to be off the map so that they do not show up in conversation areas
    playerTestData.moveTo(-1, -1);

    mockReset(townEmitter);
  });

  it('constructor should set its properties', () => {
    const townName = `FriendlyNameTest-${nanoid()}`;
    const townID = nanoid();
    const testTown = new Town(townName, true, townID, townEmitter);
    expect(testTown.friendlyName).toBe(townName);
    expect(testTown.townID).toBe(townID);
    expect(testTown.isPubliclyListed).toBe(true);
  });
  describe('addPlayer', () => {
    it('should use the townID and player ID properties when requesting a video token', async () => {
      const newPlayer = mockPlayer(town.townID);
      mockTwilioVideo.getTokenForTown.mockClear();
      const newPlayerObj = await town.addPlayer(newPlayer.userName, newPlayer.socket);

      expect(mockTwilioVideo.getTokenForTown).toBeCalledTimes(1);
      expect(mockTwilioVideo.getTokenForTown).toBeCalledWith(town.townID, newPlayerObj.id);
    });
    it('should register callbacks for all client-to-server events', () => {
      const expectedEvents: ClientEventTypes[] = [
        'disconnect',
        'chatMessage',
        'playerMovement',
        'interactableUpdate',
      ];
      expectedEvents.forEach(eachEvent =>
        expect(getEventListener(playerTestData.socket, eachEvent)).toBeDefined(),
      );
    });
    describe('[T1] interactableUpdate callback', () => {
      let interactableUpdateHandler: (update: ViewingAreaModel) => void;
      beforeEach(() => {
        town.initializeFromMap(testingMaps.twoConvTwoViewing);
        interactableUpdateHandler = getEventListener(playerTestData.socket, 'interactableUpdate');
      });
      it('Should not throw an error for any interactable area that is not a viewing area', () => {
        expect(() =>
          interactableUpdateHandler({
            id: 'Name1',
            topic: nanoid(),
            occupantsByID: [],
          } as unknown as ViewingAreaModel),
        ).not.toThrowError();
      });
      it('Should not throw an error if there is no such viewing area', () => {
        expect(() =>
          interactableUpdateHandler({
            id: 'NotActuallyAnInteractable',
            topic: nanoid(),
            occupantsByID: [],
          } as unknown as ViewingAreaModel),
        ).not.toThrowError();
      });
      describe('When called passing a valid viewing area', () => {
        let newArea: ViewingAreaModel;
        let secondPlayer: MockedPlayer;
        beforeEach(async () => {
          newArea = {
            id: 'Name4',
            elapsedTimeSec: 0,
            isPlaying: true,
            video: nanoid(),
            occupants: [],
            type: 'ViewingArea',
          };
          expect(town.addViewingArea(newArea)).toBe(true);
          secondPlayer = mockPlayer(town.townID);
          mockTwilioVideo.getTokenForTown.mockClear();
          await town.addPlayer(secondPlayer.userName, secondPlayer.socket);

          newArea.elapsedTimeSec = 100;
          newArea.isPlaying = false;
          mockClear(townEmitter);

          mockClear(secondPlayer.socket);
          mockClear(secondPlayer.socketToRoomMock);
          interactableUpdateHandler(newArea);
        });
        it("Should emit the interactable update to the other players in the town using the player's townEmitter, after the viewing area was successfully created", () => {
          const updatedArea = town.getInteractable(newArea.id);
          expect(updatedArea.toModel()).toEqual(newArea);
        });
        it('Should update the model for the viewing area', () => {
          const lastUpdate = getLastEmittedEvent(
            playerTestData.socketToRoomMock,
            'interactableUpdate',
          );
          expect(lastUpdate).toEqual(newArea);
        });
        it('Should not emit interactableUpdate events to players directly, or to the whole town', () => {
          expect(() =>
            getLastEmittedEvent(playerTestData.socket, 'interactableUpdate'),
          ).toThrowError();
          expect(() => getLastEmittedEvent(townEmitter, 'interactableUpdate')).toThrowError();
          expect(() =>
            getLastEmittedEvent(secondPlayer.socket, 'interactableUpdate'),
          ).toThrowError();
          expect(() =>
            getLastEmittedEvent(secondPlayer.socketToRoomMock, 'interactableUpdate'),
          ).toThrowError();
        });
      });
    });
  });
  describe('Socket event listeners created in addPlayer', () => {
    describe('on socket disconnect', () => {
      function disconnectPlayer(playerToLeave: MockedPlayer) {
        // Call the disconnect event handler
        const disconnectHandler = getEventListener(playerToLeave.socket, 'disconnect');
        disconnectHandler('unknown');
      }
      it("Invalidates the players's session token", async () => {
        const token = player.sessionToken;

        expect(town.getPlayerBySessionToken(token)).toBe(player);
        disconnectPlayer(playerTestData);

        expect(town.getPlayerBySessionToken(token)).toEqual(undefined);
      });
      it('Informs all other players of the disconnection using the broadcast emitter', () => {
        const playerToLeaveID = player.id;

        disconnectPlayer(playerTestData);
        const callToDisconnect = getLastEmittedEvent(townEmitter, 'playerDisconnect');
        expect(callToDisconnect.id).toEqual(playerToLeaveID);
      });
      it('Removes the player from any active conversation area', () => {
        // Load in a map with a conversation area
        town.initializeFromMap(testingMaps.twoConvOneViewing);
        playerTestData.moveTo(45, 122); // Inside of "Name1" area
        expect(
          town.addConversationArea({
            id: 'Name1',
            topic: 'test',
            occupants: [],
            type: 'ConversationArea',
          }),
        ).toBeTruthy();
        const convArea = town.getInteractable('Name1') as ConversationArea;
        expect(convArea.occupantsByID).toEqual([player.id]);
        disconnectPlayer(playerTestData);
        expect(convArea.occupantsByID).toEqual([]);
        expect(town.occupancy).toBe(0);
      });

      it('Removes the player from any active viewing area', () => {
        // Load in a map with a conversation area
        town.initializeFromMap(testingMaps.twoConvOneViewing);
        playerTestData.moveTo(156, 567); // Inside of "Name3" area
        expect(
          town.addViewingArea({
            id: 'Name3',
            isPlaying: true,
            elapsedTimeSec: 0,
            video: nanoid(),
            occupants: [],
            type: 'ViewingArea',
          }),
        ).toBeTruthy();
        const viewingArea = town.getInteractable('Name3');
        expect(viewingArea.occupantsByID).toEqual([player.id]);
        disconnectPlayer(playerTestData);
        expect(viewingArea.occupantsByID).toEqual([]);
      });
    });
    describe('playerMovement', () => {
      const newLocation: PlayerLocation = {
        x: 100,
        y: 100,
        rotation: 'back',
        moving: true,
      };

      beforeEach(() => {
        playerTestData.moveTo(
          newLocation.x,
          newLocation.y,
          newLocation.rotation,
          newLocation.moving,
        );
      });

      it('Emits a playerMoved event', () => {
        const lastEmittedMovement = getLastEmittedEvent(townEmitter, 'playerMoved');
        expect(lastEmittedMovement.id).toEqual(playerTestData.player?.id);
        expect(lastEmittedMovement.location).toEqual(newLocation);
      });
      it("Updates the player's location", () => {
        expect(player.location).toEqual(newLocation);
      });
    });
    describe('interactableUpdate', () => {
      let interactableUpdateCallback: (update: Interactable) => void;
      let update: ViewingAreaModel;
      beforeEach(async () => {
        town.initializeFromMap(testingMaps.twoConvOneViewing);
        playerTestData.moveTo(156, 567); // Inside of "Name3" viewing area
        interactableUpdateCallback = getEventListener(playerTestData.socket, 'interactableUpdate');
        update = {
          id: 'Name3',
          isPlaying: true,
          elapsedTimeSec: 100,
          video: nanoid(),
          occupants: [],
          type: 'ViewingArea',
        };
        interactableUpdateCallback(update);
      });
      it('forwards updates to others in the town', () => {
        const lastEvent = getLastEmittedEvent(
          playerTestData.socketToRoomMock,
          'interactableUpdate',
        );
        expect(lastEvent).toEqual(update);
      });
      it('does not forward updates to the ENTIRE town', () => {
        expect(
          // getLastEmittedEvent will throw an error if no event was emitted, which we expect to be the case here
          () => getLastEmittedEvent(townEmitter, 'interactableUpdate'),
        ).toThrowError();
      });
      it('updates the local model for that interactable', () => {
        const interactable = town.getInteractable(update.id);
        expect(interactable?.toModel()).toEqual(update);
      });
    });
    it('Forwards chat messages to all players in the same town', async () => {
      const chatHandler = getEventListener(playerTestData.socket, 'chatMessage');
      const chatMessage: ChatMessage = {
        author: player.userName,
        body: 'Test message',
        dateCreated: new Date(),
        sid: 'test message id',
      };

      chatHandler(chatMessage);

      const emittedMessage = getLastEmittedEvent(townEmitter, 'chatMessage');
      expect(emittedMessage).toEqual({
        ...chatMessage,
        dateCreated: expect.any(Date),
        interactableID: undefined,
      });
    });
    describe('Conversation area chat', () => {
      // player (from the outer beforeEach) is in "Name1"; secondPlayer is in "Name2";
      // outsider is not in any conversation area
      let secondPlayerTestData: MockedPlayer;
      let outsiderTestData: MockedPlayer;
      let chatAs: Record<'player' | 'second' | 'outsider', (message: ChatMessage) => void>;
      const makeMessage = (body: string, interactableID?: string): ChatMessage => ({
        author: player.userName,
        body,
        dateCreated: new Date(),
        sid: nanoid(),
        interactableID,
      });
      const startSession = (id: string, topic: string) =>
        expect(
          town.addConversationArea({ id, topic, occupants: [], type: 'ConversationArea' }),
        ).toEqual(true);
      // The server stores/forwards its own stamped copy, so messages are identified by sid
      const sids = (messages: ChatMessage[]) => messages.map(eachMessage => eachMessage.sid);
      const chatPayloadsTo = (testData: MockedPlayer): ChatMessage[] =>
        testData.socket.emit.mock.calls
          .filter(([eventName]) => eventName === 'chatMessage')
          .map(([, payload]) => payload as ChatMessage);
      const chatEmitsTo = (testData: MockedPlayer, message: ChatMessage) =>
        chatPayloadsTo(testData).some(payload => payload.sid === message.sid);
      const townBroadcasts = (): ChatMessage[] =>
        townEmitter.emit.mock.calls
          .filter(([eventName]) => eventName === 'chatMessage')
          .map(([, payload]) => payload as ChatMessage);

      beforeEach(async () => {
        town.initializeFromMap(testingMaps.twoConvOneViewing);
        secondPlayerTestData = mockPlayer(town.townID);
        secondPlayerTestData.player = await town.addPlayer(
          secondPlayerTestData.userName,
          secondPlayerTestData.socket,
        );
        outsiderTestData = mockPlayer(town.townID);
        outsiderTestData.player = await town.addPlayer(
          outsiderTestData.userName,
          outsiderTestData.socket,
        );
        outsiderTestData.moveTo(-1, -1);

        playerTestData.moveTo(45, 122); // Inside of "Name1"
        startSession('Name1', 'first topic');
        secondPlayerTestData.moveTo(700, 200); // Inside of "Name2"
        startSession('Name2', 'second topic');

        chatAs = {
          player: getEventListener(playerTestData.socket, 'chatMessage'),
          second: getEventListener(secondPlayerTestData.socket, 'chatMessage'),
          outsider: getEventListener(outsiderTestData.socket, 'chatMessage'),
        };
        mockClear(townEmitter);
      });

      it('Logs a message to the buffer of the conversation area it is addressed to', () => {
        const message = makeMessage('hi Name1', 'Name1');
        chatAs.player(message);
        const area = town.getInteractable('Name1') as ConversationArea;
        expect(sids(area.chatMessages)).toEqual([message.sid]);
        expect(sids(town.getChatMessages('Name1', player))).toEqual([message.sid]);
      });
      it('Keeps each conversation area isolated from other areas and from town-wide chat', () => {
        const toName1 = makeMessage('hi Name1', 'Name1');
        const toName2 = makeMessage('hi Name2', 'Name2');
        const townWide = makeMessage('hi town');
        chatAs.player(toName1);
        chatAs.second(toName2);
        chatAs.player(townWide);

        expect(sids(town.getChatMessages('Name1'))).toEqual([toName1.sid]);
        expect(sids(town.getChatMessages('Name2'))).toEqual([toName2.sid]);
        expect(sids(town.getChatMessages(undefined))).toEqual([townWide.sid]);
      });
      it('Delivers area messages only to occupants, not to the whole town', () => {
        const message = makeMessage('hi Name1', 'Name1');
        chatAs.player(message);
        expect(chatEmitsTo(playerTestData, message)).toBe(true);
        expect(chatEmitsTo(secondPlayerTestData, message)).toBe(false);
        expect(chatEmitsTo(outsiderTestData, message)).toBe(false);
        expect(townBroadcasts()).toEqual([]);
      });
      it('Delivers area messages to every occupant of that area', async () => {
        const companion = mockPlayer(town.townID);
        await town.addPlayer(companion.userName, companion.socket);
        companion.moveTo(50, 130); // Also inside of "Name1"
        const message = makeMessage('hi both', 'Name1');
        chatAs.player(message);
        expect(chatEmitsTo(playerTestData, message)).toBe(true);
        expect(chatEmitsTo(companion, message)).toBe(true);
      });
      it('Still broadcasts town-wide messages to the whole town', () => {
        const message = makeMessage('hi town');
        chatAs.outsider(message);
        expect(sids(townBroadcasts())).toEqual([message.sid]);
      });
      it('Rejects area messages from players who are not occupants of that area', () => {
        const fromOutsider = makeMessage('sneaky', 'Name1');
        const fromOtherArea = makeMessage('also sneaky', 'Name1');
        chatAs.outsider(fromOutsider);
        chatAs.second(fromOtherArea);

        expect(town.getChatMessages('Name1')).toEqual([]);
        expect(chatEmitsTo(playerTestData, fromOutsider)).toBe(false);
        expect(chatEmitsTo(playerTestData, fromOtherArea)).toBe(false);
        expect(townBroadcasts()).toEqual([]);
        expect(town.getChatMessages(undefined)).toEqual([]);
      });
      it('Rejects area messages when the sender is listed as an occupant but is not located there', () => {
        // Simulate the occupants list and the server-tracked location disagreeing
        player.location.interactableID = 'Name2';
        const message = makeMessage('out of sync', 'Name1');
        chatAs.player(message);
        expect(town.getChatMessages('Name1')).toEqual([]);
        expect(chatEmitsTo(playerTestData, message)).toBe(false);
      });
      it('Only returns area history to occupants of that area', () => {
        const message = makeMessage('private', 'Name1');
        chatAs.player(message);
        expect(sids(town.getChatMessages('Name1', player))).toEqual([message.sid]);
        expect(town.getChatMessages('Name1', secondPlayerTestData.player)).toEqual([]);
        expect(town.getChatMessages('Name1', outsiderTestData.player)).toEqual([]);
      });
      it('Logs and broadcasts messages for non-conversation interactables town-wide', () => {
        const message = makeMessage('hi viewing area', 'Name3');
        chatAs.outsider(message);
        expect(sids(town.getChatMessages('Name3'))).toEqual([message.sid]);
        expect(sids(townBroadcasts())).toEqual([message.sid]);
      });
      describe('Server-side sender stamping', () => {
        const spoofedDate = new Date('1999-12-31T23:59:59Z');
        const spoof = (body: string, interactableID?: string): ChatMessage => ({
          author: 'definitely-not-me',
          body,
          dateCreated: spoofedDate,
          sid: nanoid(),
          interactableID,
        });
        const expectServerStamped = (
          stored: ChatMessage,
          sender: Player,
          receivedBetween: [number, number],
        ) => {
          expect(stored.author).toEqual(sender.userName);
          expect(stored.dateCreated).toBeInstanceOf(Date);
          expect(stored.dateCreated).not.toEqual(spoofedDate);
          const time = new Date(stored.dateCreated).getTime();
          expect(time).toBeGreaterThanOrEqual(receivedBetween[0]);
          expect(time).toBeLessThanOrEqual(receivedBetween[1]);
        };

        it("Overwrites a spoofed author and timestamp on area messages, in the buffer and in what's delivered", () => {
          const message = spoof('who am I?', 'Name1');
          const before = Date.now();
          chatAs.player(message);
          const after = Date.now();

          const [stored] = town.getChatMessages('Name1', player);
          expect(stored.sid).toEqual(message.sid);
          expect(stored.body).toEqual('who am I?');
          expectServerStamped(stored, player, [before, after]);

          const delivered = chatPayloadsTo(playerTestData).find(m => m.sid === message.sid);
          expect(delivered).toBeDefined();
          expectServerStamped(delivered as ChatMessage, player, [before, after]);
        });
        it('Overwrites a spoofed author and timestamp on town-wide messages', () => {
          const message = spoof('town spoof');
          const before = Date.now();
          chatAs.outsider(message);
          const after = Date.now();

          const outsider = outsiderTestData.player as Player;
          expectServerStamped(town.getChatMessages(undefined)[0], outsider, [before, after]);
          expectServerStamped(townBroadcasts()[0], outsider, [before, after]);
        });
        it("Does not modify the client's original message object", () => {
          const message = spoof('original', 'Name1');
          chatAs.player(message);
          expect(message.author).toEqual('definitely-not-me');
          expect(message.dateCreated).toBe(spoofedDate);
        });
        it('Does not store or forward extra client-supplied properties', () => {
          const message = { ...spoof('extra', 'Name1'), isModerator: true } as ChatMessage;
          chatAs.player(message);
          const [stored] = town.getChatMessages('Name1', player);
          expect(Object.keys(stored).sort()).toEqual(
            ['author', 'body', 'dateCreated', 'interactableID', 'sid'].sort(),
          );
          expect(stored).not.toHaveProperty('isModerator');
        });
        it('Generates a sid when the client does not send one', () => {
          const message = { ...spoof('no id', 'Name1'), sid: undefined } as unknown as ChatMessage;
          chatAs.player(message);
          const [stored] = town.getChatMessages('Name1', player);
          expect(typeof stored.sid).toBe('string');
          expect(stored.sid.length).toBeGreaterThan(0);
        });
        it('Rejects malformed messages whose body is not a string', () => {
          const message = { ...spoof('x', 'Name1'), body: { evil: true } } as unknown as ChatMessage;
          chatAs.player(message);
          chatAs.outsider({ ...message, interactableID: undefined });
          expect(town.getChatMessages('Name1', player)).toEqual([]);
          expect(town.getChatMessages(undefined)).toEqual([]);
          expect(chatPayloadsTo(playerTestData)).toEqual([]);
          expect(townBroadcasts()).toEqual([]);
        });
        it('Still rejects a spoofed message sent from outside the area', () => {
          const message = spoof('pretending to be inside', 'Name1');
          chatAs.outsider(message);
          expect(town.getChatMessages('Name1')).toEqual([]);
          expect(chatEmitsTo(playerTestData, message)).toBe(false);
        });
      });
      describe('When the last occupant leaves', () => {
        beforeEach(() => {
          chatAs.player(makeMessage('old session', 'Name1'));
          mockClear(townEmitter);
          playerTestData.moveTo(-1, -1); // Leave the area
        });
        it('Purges the area buffer and emits conversationAreaChatCleared', () => {
          expect(town.getChatMessages('Name1')).toEqual([]);
          expect(getLastEmittedEvent(townEmitter, 'conversationAreaChatCleared')).toEqual('Name1');
        });
        it('Does not touch other areas', () => {
          expect(townEmitter.emit).not.toHaveBeenCalledWith('conversationAreaChatCleared', 'Name2');
        });
        it('Does not leak old messages into the next session', () => {
          playerTestData.moveTo(45, 122);
          startSession('Name1', 'second session');
          const fresh = makeMessage('new session', 'Name1');
          chatAs.player(fresh);
          expect(sids(town.getChatMessages('Name1', player))).toEqual([fresh.sid]);
        });
      });
    });
  });
  describe('addConversationArea', () => {
    beforeEach(async () => {
      town.initializeFromMap(testingMaps.twoConvOneViewing);
    });
    it('Should return false if no area exists with that ID', () => {
      expect(
        town.addConversationArea({
          id: nanoid(),
          topic: nanoid(),
          occupants: [],
          type: 'ConversationArea',
        }),
      ).toEqual(false);
    });
    it('Should return false if the requested topic is empty', () => {
      expect(
        town.addConversationArea({
          id: 'Name1',
          topic: '',
          occupants: [],
          type: 'ConversationArea',
        }),
      ).toEqual(false);
      expect(
        town.addConversationArea({
          id: 'Name1',
          topic: undefined,
          occupants: [],
          type: 'ConversationArea',
        }),
      ).toEqual(false);
    });
    it('Should return false if the area already has a topic', () => {
      expect(
        town.addConversationArea({
          id: 'Name1',
          topic: 'new topic',
          occupants: [],
          type: 'ConversationArea',
        }),
      ).toEqual(true);
      expect(
        town.addConversationArea({
          id: 'Name1',
          topic: 'new new topic',
          occupants: [],
          type: 'ConversationArea',
        }),
      ).toEqual(false);
    });
    describe('When successful', () => {
      const newTopic = 'new topic';
      beforeEach(() => {
        playerTestData.moveTo(45, 122); // Inside of "Name1" area
        expect(
          town.addConversationArea({
            id: 'Name1',
            topic: newTopic,
            occupants: [],
            type: 'ConversationArea',
          }),
        ).toEqual(true);
      });
      it('Should update the local model for that area', () => {
        const convArea = town.getInteractable('Name1') as ConversationArea;
        expect(convArea.topic).toEqual(newTopic);
      });
      it('Should include any players in that area as occupants', () => {
        const convArea = town.getInteractable('Name1') as ConversationArea;
        expect(convArea.occupantsByID).toEqual([player.id]);
      });
      it('Should emit an interactableUpdate message', () => {
        const lastEmittedUpdate = getLastEmittedEvent(townEmitter, 'interactableUpdate');
        expect(lastEmittedUpdate).toEqual({
          id: 'Name1',
          topic: newTopic,
          occupants: [player.id],
          type: 'ConversationArea',
        });
      });
    });
  });
  describe('[T1] addViewingArea', () => {
    beforeEach(async () => {
      town.initializeFromMap(testingMaps.twoConvOneViewing);
    });
    it('Should return false if no area exists with that ID', () => {
      expect(
        town.addViewingArea({
          id: nanoid(),
          isPlaying: false,
          elapsedTimeSec: 0,
          video: nanoid(),
          occupants: [],
          type: 'ViewingArea',
        }),
      ).toBe(false);
    });
    it('Should return false if the requested video is empty', () => {
      expect(
        town.addViewingArea({
          id: 'Name3',
          isPlaying: false,
          elapsedTimeSec: 0,
          video: '',
          occupants: [],
          type: 'ViewingArea',
        }),
      ).toBe(false);
      expect(
        town.addViewingArea({
          id: 'Name3',
          isPlaying: false,
          elapsedTimeSec: 0,
          video: undefined,
          occupants: [],
          type: 'ViewingArea',
        }),
      ).toBe(false);
    });
    it('Should return false if the area is already active', () => {
      expect(
        town.addViewingArea({
          id: 'Name3',
          isPlaying: false,
          elapsedTimeSec: 0,
          video: 'test',
          occupants: [],
          type: 'ViewingArea',
        }),
      ).toBe(true);
      expect(
        town.addViewingArea({
          id: 'Name3',
          isPlaying: false,
          elapsedTimeSec: 0,
          video: 'test2',
          occupants: [],
          type: 'ViewingArea',
        }),
      ).toBe(false);
    });
    describe('When successful', () => {
      const newModel: ViewingAreaModel = {
        id: 'Name3',
        isPlaying: true,
        elapsedTimeSec: 100,
        video: nanoid(),
        occupants: [playerID],
        type: 'ViewingArea',
      };
      beforeEach(() => {
        playerTestData.moveTo(160, 570); // Inside of "Name3" area
        expect(town.addViewingArea(newModel)).toBe(true);
        newModel.occupants = [playerID];
      });

      it('Should update the local model for that area', () => {
        const viewingArea = town.getInteractable('Name3');
        expect(viewingArea.toModel()).toEqual(newModel);
      });

      it('Should emit an interactableUpdate message', () => {
        const lastEmittedUpdate = getLastEmittedEvent(townEmitter, 'interactableUpdate');
        expect(lastEmittedUpdate).toEqual(newModel);
      });
      it('Should include any players in that area as occupants', () => {
        const viewingArea = town.getInteractable('Name3');
        expect(viewingArea.occupantsByID).toEqual([player.id]);
      });
    });
  });

  describe('disconnectAllPlayers', () => {
    beforeEach(() => {
      town.disconnectAllPlayers();
    });
    it('Should emit the townClosing event', () => {
      getLastEmittedEvent(townEmitter, 'townClosing'); // Throws an error if no event existed
    });
    it("Should disconnect each players's socket", () => {
      expect(playerTestData.socket.disconnect).toBeCalledWith(true);
    });
  });
  describe('initializeFromMap', () => {
    const expectInitializingFromMapToThrowError = (map: ITiledMap) => {
      expect(() => town.initializeFromMap(map)).toThrowError();
    };
    it('Throws an error if there is no layer called "objects"', async () => {
      expectInitializingFromMapToThrowError(testingMaps.noObjects);
    });
    it('Throws an error if there are duplicate interactable object IDs', async () => {
      expectInitializingFromMapToThrowError(testingMaps.duplicateNames);
    });
    it('Throws an error if there are overlapping objects', async () => {
      expectInitializingFromMapToThrowError(testingMaps.overlapping);
    });
    it('Creates a ConversationArea instance for each region on the map', async () => {
      town.initializeFromMap(testingMaps.twoConv);
      const conv1 = town.getInteractable('Name1');
      const conv2 = town.getInteractable('Name2');
      expect(conv1.id).toEqual('Name1');
      expect(conv1.boundingBox).toEqual({ x: 40, y: 120, height: 237, width: 326 });
      expect(conv2.id).toEqual('Name2');
      expect(conv2.boundingBox).toEqual({ x: 612, y: 120, height: 266, width: 467 });
      expect(town.interactables.length).toBe(2);
    });
    it('Creates a ViewingArea instance for each region on the map', async () => {
      town.initializeFromMap(testingMaps.twoViewing);
      const viewingArea1 = town.getInteractable('Name1');
      const viewingArea2 = town.getInteractable('Name2');
      expect(viewingArea1.id).toEqual('Name1');
      expect(viewingArea1.boundingBox).toEqual({ x: 40, y: 120, height: 237, width: 326 });
      expect(viewingArea2.id).toEqual('Name2');
      expect(viewingArea2.boundingBox).toEqual({ x: 612, y: 120, height: 266, width: 467 });
      expect(town.interactables.length).toBe(2);
    });
    describe('Updating interactable state in playerMovements', () => {
      beforeEach(async () => {
        town.initializeFromMap(testingMaps.twoConvOneViewing);
        playerTestData.moveTo(51, 121);
        expect(
          town.addConversationArea({
            id: 'Name1',
            topic: 'test',
            occupants: [],
            type: 'ViewingArea',
          }),
        ).toBe(true);
      });
      it('Adds a player to a new interactable and sets their conversation label, if they move into it', async () => {
        const newPlayer = mockPlayer(town.townID);
        const newPlayerObj = await town.addPlayer(newPlayer.userName, newPlayer.socket);
        newPlayer.moveTo(51, 121);

        // Check that the player's location was updated
        expect(newPlayerObj.location.interactableID).toEqual('Name1');

        // Check that a movement event was emitted with the correct label
        const lastEmittedMovement = getLastEmittedEvent(townEmitter, 'playerMoved');
        expect(lastEmittedMovement.location.interactableID).toEqual('Name1');

        // Check that the conversation area occupants was updated
        const occupants = town.getInteractable('Name1').occupantsByID;
        expectArraysToContainSameMembers(occupants, [newPlayerObj.id, player.id]);
      });
      it('Removes a player from their prior interactable and sets their conversation label, if they moved outside of it', () => {
        expect(player.location.interactableID).toEqual('Name1');
        playerTestData.moveTo(0, 0);
        expect(player.location.interactableID).toBeUndefined();
      });
    });
  });
  describe('Updating town settings', () => {
    it('Emits townSettingsUpdated events when friendlyName changes', async () => {
      const newFriendlyName = nanoid();
      town.friendlyName = newFriendlyName;
      expect(townEmitter.emit).toBeCalledWith('townSettingsUpdated', {
        friendlyName: newFriendlyName,
      });
    });
    it('Emits townSettingsUpdated events when isPubliclyListed changes', async () => {
      const expected = !town.isPubliclyListed;
      town.isPubliclyListed = expected;
      expect(townEmitter.emit).toBeCalledWith('townSettingsUpdated', {
        isPubliclyListed: expected,
      });
    });
  });
});
