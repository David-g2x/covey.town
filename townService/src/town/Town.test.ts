import { ITiledMap } from '@jonbell/tiled-map-type-guard';
import { DeepMockProxy, mockClear, mockDeep, mockReset } from 'jest-mock-extended';
import { nanoid } from 'nanoid';
import { performance } from 'perf_hooks';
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
  NpcModel,
  PlayerID,
  PlayerLocation,
  TownEmitter,
  ViewingArea as ViewingAreaModel,
} from '../types/CoveyTownSocket';
import ConversationArea from './ConversationArea';
import NpcPatrol, { defaultNpcWaypoints } from './NpcPatrol';
import Town from './Town';

// Use a controllable clock for timer tests.
jest.mock('perf_hooks', () => ({
  ...jest.requireActual('perf_hooks'),
  performance: { now: jest.fn() },
}));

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

  /** Checks how Town creates, reads, and updates its own NPC. */
  describe('NPC state management', () => {
    let npcData: NpcModel;

    /** Creates fresh example NPC data before each test. */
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
    });

    /** Checks that Town reports no NPC before initialization. */
    it('has no NPC before initialization', () => {
      expect(town.npc).toBeUndefined();
    });

    /** Checks that Town creates its NPC using the supplied data. */
    it('initializes its NPC with the supplied data', () => {
      town.initializeNpc(npcData);

      expect(town.npc).toEqual(npcData);
    });

    /** Checks that initialization cannot replace an existing NPC. */
    it('rejects duplicate initialization without changing its NPC', () => {
      town.initializeNpc(npcData);

      const replacement: NpcModel = {
        ...npcData,
        name: 'Replacement',
        location: { ...npcData.location, x: 999 },
      };

      expect(() => town.initializeNpc(replacement)).toThrow(
        'Owner has already created NPC for the town',
      );

      expect(town.npc).toEqual(npcData);
    });

    /** Checks that movement cannot be updated before the NPC exists. */
    it('rejects movement updates before initialization', () => {
      expect(() => town.updateNpcMovement(npcData.location, 'patrolling')).toThrow(
        'Town has not initialized NPC',
      );

      expect(town.npc).toBeUndefined();
    });

    /** Checks that appearance cannot be updated before the NPC exists. */
    it('rejects appearance updates before initialization', () => {
      expect(() => town.updateNpcAppearance('cozy-guide-male')).toThrow(
        'Town has not initialized NPC',
      );

      expect(town.npc).toBeUndefined();
    });

    /** Checks that Town updates movement while preserving other NPC fields. */
    it('updates its NPC movement and behavior', () => {
      town.initializeNpc(npcData);

      const location: PlayerLocation = {
        x: 150,
        y: 200,
        rotation: 'left',
        moving: false,
      };

      town.updateNpcMovement(location, 'facing-player');

      expect(town.npc).toEqual({
        ...npcData,
        location,
        state: 'facing-player',
      });
    });

    /** Checks that Town updates appearance while preserving other NPC fields. */
    it('updates its NPC appearance', () => {
      town.initializeNpc(npcData);

      town.updateNpcAppearance('cozy-guide-male');

      expect(town.npc).toEqual({
        ...npcData,
        appearance: 'cozy-guide-male',
      });
    });

    /** Checks that changing a returned copy cannot change Town's stored NPC. */
    it('returns a copy of its NPC data', () => {
      town.initializeNpc(npcData);

      const snapshot = town.npc;
      if (!snapshot) {
        throw new Error('Expected an initialized NPC');
      }

      snapshot.location.x = 999;
      snapshot.name = 'Changed';

      expect(town.npc).toEqual(npcData);
    });

    /** Checks that updating one town's NPC does not affect another town's NPC. */
    it('keeps NPC state separate between towns', () => {
      const otherTown = new Town(nanoid(), false, nanoid(), townEmitter);

      town.initializeNpc(npcData);
      otherTown.initializeNpc(npcData);

      town.updateNpcMovement({ x: 300, y: 200, rotation: 'right', moving: true }, 'patrolling');
      town.updateNpcAppearance('cozy-guide-male');

      expect(otherTown.npc).toEqual(npcData);
      expect(town.npc?.location.x).toBe(300);
      expect(town.npc?.appearance).toBe('cozy-guide-male');
    });

    /** Checks that initializing the NPC broadcasts its public starting data once. */
    it('broadcasts its NPC data after initialization', () => {
      town.initializeNpc(npcData);

      expect(townEmitter.emit).toHaveBeenCalledTimes(1);
      expect(townEmitter.emit).toHaveBeenCalledWith('npcUpdated', npcData);
    });

    /** Checks that movement broadcasts the updated location and activity state. */
    it('broadcasts its NPC data after movement updates', () => {
      town.initializeNpc(npcData);
      mockClear(townEmitter);

      const location: PlayerLocation = {
        x: 150,
        y: 250,
        rotation: 'left',
        moving: true,
      };

      town.updateNpcMovement(location, 'facing-player');

      expect(townEmitter.emit).toHaveBeenCalledTimes(1);
      expect(townEmitter.emit).toHaveBeenCalledWith('npcUpdated', {
        ...npcData,
        location,
        state: 'facing-player',
      });
    });

    /** Checks that appearance changes broadcast the complete updated NPC data. */
    it('broadcasts its NPC data after appearance updates', () => {
      town.initializeNpc(npcData);
      mockClear(townEmitter);

      town.updateNpcAppearance('cozy-guide-male');

      expect(townEmitter.emit).toHaveBeenCalledTimes(1);
      expect(townEmitter.emit).toHaveBeenCalledWith('npcUpdated', {
        ...npcData,
        appearance: 'cozy-guide-male',
      });
    });

    /** Checks that rejected initialization does not broadcast replacement data. */
    it('does not broadcast when duplicate initialization is rejected', () => {
      town.initializeNpc(npcData);
      mockClear(townEmitter);

      expect(() => town.initializeNpc(npcData)).toThrow(
        'Owner has already created NPC for the town',
      );

      expect(townEmitter.emit).not.toHaveBeenCalled();
    });

    /** Checks that updates do not broadcast when the town has no NPC. */
    it('does not broadcast updates before NPC initialization', () => {
      expect(() => town.updateNpcMovement(npcData.location, 'patrolling')).toThrow(
        'Town has not initialized NPC',
      );
      expect(() => town.updateNpcAppearance('cozy-guide-male')).toThrow(
        'Town has not initialized NPC',
      );

      expect(townEmitter.emit).not.toHaveBeenCalled();
    });

    /** Checks that broadcast data cannot change the NPC stored by Town. */
    it('broadcasts a copy of its NPC data', () => {
      town.initializeNpc(npcData);

      const snapshot = getLastEmittedEvent(townEmitter, 'npcUpdated');
      snapshot.name = 'Changed';
      snapshot.location.x = 999;

      expect(town.npc).toEqual(npcData);
    });

    /** Checks that private configuration is excluded from every NPC broadcast. */
    it('does not broadcast private NPC configuration', () => {
      const modelWithPrivateData = {
        ...npcData,
        domainContext: 'Private owner configuration',
      };

      town.initializeNpc(modelWithPrivateData);

      expect(getLastEmittedEvent(townEmitter, 'npcUpdated')).toEqual(npcData);

      town.updateNpcMovement(npcData.location, 'facing-player');

      expect(getLastEmittedEvent(townEmitter, 'npcUpdated')).toEqual({
        ...npcData,
        state: 'facing-player',
      });

      town.updateNpcAppearance('cozy-guide-male');

      expect(getLastEmittedEvent(townEmitter, 'npcUpdated')).toEqual({
        ...npcData,
        state: 'facing-player',
        appearance: 'cozy-guide-male',
      });
    });

    /** Checks that NPC broadcasts use only the emitter for the updated town. */
    it('keeps NPC broadcasts separate between towns', () => {
      const otherTownEmitter = mockDeep<TownEmitter>();
      const otherTown = new Town(nanoid(), false, nanoid(), otherTownEmitter);

      otherTown.initializeNpc(npcData);
      mockClear(otherTownEmitter);

      town.initializeNpc(npcData);
      town.updateNpcMovement({ x: 300, y: 200, rotation: 'right', moving: true }, 'patrolling');
      town.updateNpcAppearance('cozy-guide-male');

      expect(townEmitter.emit).toHaveBeenCalledTimes(3);
      expect(otherTownEmitter.emit).not.toHaveBeenCalled();
      expect(otherTown.npc).toEqual(npcData);
    });

    describe('NPC patrol', () => {
      beforeEach(() => {
        npcData.location = {
          ...defaultNpcWaypoints[0],
          rotation: 'front',
          moving: false,
        };
      });

      it('requires an NPC at the first checkpoint before preparing the patrol', () => {
        expect(() => town.initializeNpcPatrol()).toThrow('Town has not initialized NPC');
        expect(() => town.advanceNpcPatrol(100)).toThrow('Town has not initialized NPC patrol');

        town.initializeNpc({
          ...npcData,
          location: { ...npcData.location, x: 0 },
        });

        expect(() => town.initializeNpcPatrol()).toThrow(
          'NPC must spawn at the first patrol checkpoint',
        );
        expect(townEmitter.emit).toHaveBeenCalledTimes(1);
      });

      it('stores and broadcasts the location calculated by the patrol', () => {
        town.initializeNpc(npcData);
        town.initializeNpcPatrol();
        mockClear(townEmitter);

        const expected = new NpcPatrol(defaultNpcWaypoints, 65, 350);
        town.advanceNpcPatrol(1000);

        expect(town.npc).toEqual({
          ...npcData,
          location: expected.advance(1000),
        });
        expect(townEmitter.emit).toHaveBeenCalledTimes(1);
        expect(townEmitter.emit).toHaveBeenCalledWith('npcUpdated', town.npc);
      });

      it('does not broadcast unchanged positions or repeated checkpoint pauses', () => {
        town.initializeNpc(npcData);
        town.initializeNpcPatrol();
        mockClear(townEmitter);

        town.advanceNpcPatrol(0);
        expect(townEmitter.emit).not.toHaveBeenCalled();

        const start = defaultNpcWaypoints[0];
        const target = defaultNpcWaypoints[1];
        const travelMs = (Math.hypot(target.x - start.x, target.y - start.y) / 65) * 1000;

        town.advanceNpcPatrol(travelMs);
        expect(town.npc?.location).toEqual({
          ...target,
          rotation: 'right',
          moving: false,
        });
        expect(townEmitter.emit).toHaveBeenCalledTimes(1);

        mockClear(townEmitter);
        town.advanceNpcPatrol(100);
        expect(townEmitter.emit).not.toHaveBeenCalled();
      });

      it('preserves progress on repeated setup and keeps towns independent', () => {
        const otherEmitter = mockDeep<TownEmitter>();
        const otherTown = new Town(nanoid(), false, nanoid(), otherEmitter);

        town.initializeNpc(npcData);
        town.initializeNpcPatrol();
        otherTown.initializeNpc(npcData);
        otherTown.initializeNpcPatrol();
        mockClear(otherEmitter);

        town.advanceNpcPatrol(500);
        town.initializeNpcPatrol();
        town.advanceNpcPatrol(500);

        const expected = new NpcPatrol(defaultNpcWaypoints, 65, 350);
        const location = expected.advance(1000);
        expect(town.npc?.location.x).toBeCloseTo(location.x);
        expect(town.npc?.location.y).toBeCloseTo(location.y);
        expect(town.npc?.location.rotation).toBe(location.rotation);
        expect(town.npc?.location.moving).toBe(location.moving);
        expect(otherTown.npc).toEqual(npcData);
        expect(otherEmitter.emit).not.toHaveBeenCalled();
      });

      describe('patrol timer', () => {
        let clockMs: number;
        let clockSpy: jest.SpyInstance;

        beforeEach(() => {
          jest.useFakeTimers();
          clockMs = 0;
          clockSpy = jest.spyOn(performance, 'now').mockImplementation(() => clockMs);
          town.initializeNpc(npcData);
          mockClear(townEmitter);
        });

        afterEach(() => {
          town.stopNpcPatrol();
          clockSpy.mockRestore();
          jest.useRealTimers();
        });

        it('starts one timer and moves using actual elapsed time', () => {
          town.startNpcPatrol();
          town.startNpcPatrol();

          expect(jest.getTimerCount()).toBe(1);

          jest.advanceTimersByTime(99);
          expect(townEmitter.emit).not.toHaveBeenCalled();

          // Simulate a late callback: 250 ms passed instead of 100 ms.
          clockMs = 250;
          jest.advanceTimersByTime(1);

          const start = defaultNpcWaypoints[0];
          const location = town.npc?.location;
          if (!location) {
            throw new Error('Expected an initialized NPC location');
          }

          expect(Math.hypot(location.x - start.x, location.y - start.y)).toBeCloseTo(16.25);
          expect(townEmitter.emit).toHaveBeenCalledTimes(1);
        });

        it('clears the timer when the town closes', () => {
          town.startNpcPatrol();
          town.disconnectAllPlayers();

          expect(jest.getTimerCount()).toBe(0);
          expect(townEmitter.emit).toHaveBeenCalledWith('townClosing');

          const stopped = town.npc;
          mockClear(townEmitter);
          clockMs = 1000;
          jest.advanceTimersByTime(1000);

          expect(town.npc).toEqual(stopped);
          expect(townEmitter.emit).not.toHaveBeenCalled();
        });
      });
    });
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
        author: player.id,
        body: 'Test message',
        dateCreated: new Date(),
        sid: 'test message id',
      };

      chatHandler(chatMessage);

      const emittedMessage = getLastEmittedEvent(townEmitter, 'chatMessage');
      expect(emittedMessage).toEqual(chatMessage);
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
