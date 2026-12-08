import { ITiledMap } from '@jonbell/tiled-map-type-guard';
import { DeepMockProxy, mockClear, mockDeep, mockReset } from 'jest-mock-extended';
import { nanoid } from 'nanoid';
import { performance } from 'perf_hooks';
import AgoraVideo from '../lib/AgoraVideo';
import Player from '../lib/Player';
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
import NpcPatrol, { defaultNpcWaypoints, NPC_PATROL_SPEED, NPC_PATROL_PAUSE_MS } from './NpcPatrol';
import { StampedChatMessage } from './ConversationChatBuffer';
import Town from './Town';

// Use a controllable clock for timer tests.
jest.mock('perf_hooks', () => ({
  ...jest.requireActual('perf_hooks'),
  performance: { now: jest.fn() },
}));

// Agora is the only video provider a Town builds, so this is the client to stub. Without it the
// suite mints a real token per player against whatever credentials happen to be in .env.
const mockAgoraVideo = mockDeep<AgoraVideo>();
jest.spyOn(AgoraVideo, 'getInstance').mockReturnValue(mockAgoraVideo);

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
    let runtimeData: Pick<NpcModel, 'id' | 'location' | 'state'>;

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
      runtimeData = { id: npcData.id, location: npcData.location, state: npcData.state };
    });

    /** Checks that Town reports no NPC before initialization. */
    it('has no NPC before initialization', () => {
      expect(town.npc).toBeUndefined();
    });

    /** Checks that Town creates its NPC using the supplied data. */
    it('initializes its NPC with the supplied data', () => {
      town.initializeNpc(runtimeData);

      expect(town.npc).toEqual(npcData);
    });

    it('uses owner-selected configuration even when initialization contains conflicting fields', () => {
      const selectedConfig = {
        name: 'Owner Guide',
        appearance: 'cozy-guide-male' as const,
        personality: 'calm-mentor' as const,
      };
      const configuredTown = new Town(nanoid(), false, nanoid(), townEmitter, selectedConfig);
      const initialization = { ...npcData, internalOnly: 'secret' };
      configuredTown.initializeNpc(initialization);

      expect(configuredTown.npc).toEqual({ ...npcData, ...selectedConfig });
      expect(getLastEmittedEvent(townEmitter, 'npcUpdated')).toEqual({
        ...npcData,
        ...selectedConfig,
      });
      const location: PlayerLocation = { ...npcData.location, x: 250, moving: true };
      configuredTown.updateNpcMovement(location, 'facing-player');
      expect(getLastEmittedEvent(townEmitter, 'npcUpdated')).toEqual({
        ...npcData,
        ...selectedConfig,
        location,
        state: 'facing-player',
      });
      initialization.location.x = 999;
      initialization.id = 'changed-id';
      selectedConfig.name = 'Changed outside town';
      expect(configuredTown.npc).toEqual({
        ...npcData,
        location: { ...npcData.location, x: 250, moving: true },
        state: 'facing-player',
        name: 'Owner Guide',
        appearance: 'cozy-guide-male',
        personality: 'calm-mentor',
      });
    });

    /** Checks that initialization cannot replace an existing NPC. */
    it('rejects duplicate initialization without changing its NPC', () => {
      town.initializeNpc(runtimeData);

      const replacement: NpcModel = {
        ...npcData,
        name: 'Replacement',
        location: { ...npcData.location, x: 999 },
      };

      expect(() => town.initializeNpc(replacement)).toThrow(
        'NPC has already been initialized for this town',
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

    /** Checks that Town updates movement while preserving other NPC fields. */
    it('updates its NPC movement and behavior', () => {
      town.initializeNpc(runtimeData);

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
      location.x = 999;
      expect(town.npc?.location.x).toBe(150);
    });

    /** Checks that changing a returned copy cannot change Town's stored NPC. */
    it('returns a copy of its NPC data', () => {
      town.initializeNpc(runtimeData);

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

      town.initializeNpc(runtimeData);
      otherTown.initializeNpc(runtimeData);

      town.updateNpcMovement({ x: 300, y: 200, rotation: 'right', moving: true }, 'patrolling');

      expect(otherTown.npc).toEqual(npcData);
      expect(town.npc?.location.x).toBe(300);
      expect(town.npc?.appearance).toBe(npcData.appearance);
    });

    /** Checks that initializing the NPC broadcasts its public starting data once. */
    it('broadcasts its NPC data after initialization', () => {
      town.initializeNpc(runtimeData);

      expect(townEmitter.emit).toHaveBeenCalledTimes(1);
      expect(townEmitter.emit).toHaveBeenCalledWith('npcUpdated', npcData);
    });

    /** Checks that movement broadcasts the updated location and activity state. */
    it('broadcasts its NPC data after movement updates', () => {
      town.initializeNpc(runtimeData);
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

    /** Checks that rejected initialization does not broadcast replacement data. */
    it('does not broadcast when duplicate initialization is rejected', () => {
      town.initializeNpc(runtimeData);
      mockClear(townEmitter);

      expect(() => town.initializeNpc(runtimeData)).toThrow(
        'NPC has already been initialized for this town',
      );

      expect(townEmitter.emit).not.toHaveBeenCalled();
    });

    /** Checks that updates do not broadcast when the town has no NPC. */
    it('does not broadcast updates before NPC initialization', () => {
      expect(() => town.updateNpcMovement(npcData.location, 'patrolling')).toThrow(
        'Town has not initialized NPC',
      );

      expect(townEmitter.emit).not.toHaveBeenCalled();
    });

    /** Checks that broadcast data cannot change the NPC stored by Town. */
    it('broadcasts a copy of its NPC data', () => {
      town.initializeNpc(runtimeData);

      const snapshot = getLastEmittedEvent(townEmitter, 'npcUpdated');
      snapshot.name = 'Changed';
      snapshot.location.x = 999;

      expect(town.npc).toEqual(npcData);
    });

    /** Checks that only NpcModel fields are included in every NPC broadcast. */
    it('only broadcasts NpcModel fields', () => {
      const modelWithExtraData = {
        ...npcData,
        extraField: 'Unexpected extra value',
      };

      town.initializeNpc(modelWithExtraData);

      expect(getLastEmittedEvent(townEmitter, 'npcUpdated')).toEqual(npcData);

      town.updateNpcMovement(npcData.location, 'facing-player');

      expect(getLastEmittedEvent(townEmitter, 'npcUpdated')).toEqual({
        ...npcData,
        state: 'facing-player',
      });
    });

    /** Checks that NPC broadcasts use only the emitter for the updated town. */
    it('keeps NPC broadcasts separate between towns', () => {
      const otherTownEmitter = mockDeep<TownEmitter>();
      const otherConfig = {
        name: 'Other Guide',
        appearance: 'tech-friend-male' as const,
        personality: 'witty-sidekick' as const,
      };
      const otherTown = new Town(nanoid(), false, nanoid(), otherTownEmitter, otherConfig);

      otherTown.initializeNpc(runtimeData);
      mockClear(otherTownEmitter);

      town.initializeNpc(runtimeData);
      town.updateNpcMovement({ x: 300, y: 200, rotation: 'right', moving: true }, 'patrolling');

      expect(townEmitter.emit).toHaveBeenCalledTimes(2);
      expect(otherTownEmitter.emit).not.toHaveBeenCalled();
      expect(otherTown.npc).toEqual({ ...npcData, ...otherConfig });
    });

    describe('NPC patrol', () => {
      beforeEach(() => {
        npcData.location = {
          ...defaultNpcWaypoints[0],
          rotation: 'front',
          moving: false,
        };
        runtimeData.location = npcData.location;
      });

      it('requires an NPC at the first checkpoint before preparing the patrol', () => {
        expect(() => town.initializeNpcPatrol()).toThrow('Town has not initialized NPC');
        expect(() => town.advanceNpcPatrol(100)).toThrow('Town has not initialized NPC patrol');

        town.initializeNpc({
          ...runtimeData,
          location: { ...runtimeData.location, x: 0 },
        });

        expect(() => town.initializeNpcPatrol()).toThrow(
          'NPC must spawn at the first patrol checkpoint',
        );
        expect(townEmitter.emit).toHaveBeenCalledTimes(1);
      });

      it('stores and broadcasts the configured snapshot calculated by the patrol', () => {
        const config = {
          name: 'Patrol Guide',
          appearance: 'cozy-guide-male' as const,
          personality: 'calm-mentor' as const,
        };
        town = new Town(nanoid(), false, nanoid(), townEmitter, config);
        town.initializeNpc(runtimeData);
        town.initializeNpcPatrol();
        mockClear(townEmitter);

        const expected = new NpcPatrol(defaultNpcWaypoints, NPC_PATROL_SPEED, NPC_PATROL_PAUSE_MS);
        town.advanceNpcPatrol(1000);

        expect(town.npc).toEqual({
          ...npcData,
          ...config,
          location: expected.advance(1000),
        });
        expect(townEmitter.emit).toHaveBeenCalledTimes(1);
        expect(townEmitter.emit).toHaveBeenCalledWith('npcUpdated', town.npc);
      });

      it('resets activity and broadcasts even when the patrol position is unchanged', () => {
        town.initializeNpc(runtimeData);
        town.initializeNpcPatrol();
        town.updateNpcMovement(npcData.location, 'facing-player');
        mockClear(townEmitter);

        town.advanceNpcPatrol(0);

        expect(town.npc).toEqual({ ...npcData, state: 'patrolling' });
        expect(townEmitter.emit).toHaveBeenCalledTimes(1);
        expect(townEmitter.emit).toHaveBeenCalledWith('npcUpdated', town.npc);
      });

      it('does not broadcast unchanged positions or repeated checkpoint pauses', () => {
        town.initializeNpc(runtimeData);
        town.initializeNpcPatrol();
        mockClear(townEmitter);

        town.advanceNpcPatrol(0);
        expect(townEmitter.emit).not.toHaveBeenCalled();

        const start = defaultNpcWaypoints[0];
        const target = defaultNpcWaypoints[1];
        const travelMs =
          (Math.hypot(target.x - start.x, target.y - start.y) / NPC_PATROL_SPEED) * 1000;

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

        town.initializeNpc(runtimeData);
        town.initializeNpcPatrol();
        otherTown.initializeNpc(runtimeData);
        otherTown.initializeNpcPatrol();
        mockClear(otherEmitter);

        town.advanceNpcPatrol(500);
        town.initializeNpcPatrol();
        town.advanceNpcPatrol(500);

        const expected = new NpcPatrol(defaultNpcWaypoints, NPC_PATROL_SPEED, NPC_PATROL_PAUSE_MS);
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
          // doNotFake performance: Node >= 20 makes the global read-only, so letting
          // @sinonjs/fake-timers hijack it throws. This test fakes the clock with the spy below.
          jest.useFakeTimers({ doNotFake: ['performance'] });
          clockMs = 0;
          clockSpy = jest.spyOn(performance, 'now').mockImplementation(() => clockMs);
          town.initializeNpc(runtimeData);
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
      mockAgoraVideo.getTokenForTown.mockClear();
      const newPlayerObj = await town.addPlayer(newPlayer.userName, newPlayer.socket);

      expect(mockAgoraVideo.getTokenForTown).toBeCalledTimes(1);
      expect(mockAgoraVideo.getTokenForTown).toBeCalledWith(town.townID, newPlayerObj.id);
    });
    it('should report the video provider public app ID, so the browser is never configured separately', () => {
      mockAgoraVideo.publicAppId.mockReturnValue('an-app-id');
      expect(town.videoAppId).toEqual('an-app-id');
    });
    it('should use Agora whatever VIDEO_PROVIDER says, because there is no other provider', async () => {
      // Guards the removal of the provider fallback: a stale VIDEO_PROVIDER left in someone's .env
      // or in a deployment's config must not leave a town unable to mint a token. The value is
      // deliberately arbitrary -- nothing is meant to read it, so any value must behave the same.
      const oldProvider = process.env.VIDEO_PROVIDER;
      process.env.VIDEO_PROVIDER = 'some-decommissioned-provider';
      try {
        const staleConfigTown = new Town(nanoid(), false, nanoid(), townEmitter);
        const newPlayer = mockPlayer(staleConfigTown.townID);
        mockAgoraVideo.getTokenForTown.mockClear();

        const newPlayerObj = await staleConfigTown.addPlayer(newPlayer.userName, newPlayer.socket);

        expect(mockAgoraVideo.getTokenForTown).toBeCalledTimes(1);
        expect(mockAgoraVideo.getTokenForTown).toBeCalledWith(
          staleConfigTown.townID,
          newPlayerObj.id,
        );
      } finally {
        process.env.VIDEO_PROVIDER = oldProvider;
      }
    });
    describe('[T1] videoTokenRequested callback', () => {
      // Agora enforces the token for the whole session and disconnects a client whose token
      // expires, so a renewal path is what keeps video alive past MAX_ALLOWED_SESSION_DURATION.
      const tokenAtJoin = 'the-token-from-join';
      const renewedToken = 'the-renewed-token';
      let renew: () => void;

      beforeEach(() => {
        renew = getEventListener(playerTestData.socket, 'videoTokenRequested');
        // The token this player holds is pinned rather than read, because `mockAgoraVideo` is a
        // module-level mock whose resolved value leaks between tests: the outer beforeEach's
        // `addPlayer` may already have minted whatever these tests are about to assert on. Without
        // this line, dropping `newPlayer.videoToken = token` from the handler breaks nothing and
        // the storage test passes anyway -- measured, not assumed.
        player.videoToken = tokenAtJoin;
        mockAgoraVideo.getTokenForTown.mockClear();
        mockAgoraVideo.getTokenForTown.mockResolvedValue(renewedToken);
        playerTestData.socket.emit.mockClear();
        mockReset(townEmitter);
      });

      afterEach(() => {
        // Put the shared mock back: a resolved -- or worse, rejected -- value left behind here is
        // consumed by the outer beforeEach's `addPlayer` for every test that follows.
        mockAgoraVideo.getTokenForTown.mockReset();
      });

      it('mints the new token for the same town and player as the original', async () => {
        renew();
        await Promise.resolve();

        expect(mockAgoraVideo.getTokenForTown).toBeCalledTimes(1);
        // The request carries no arguments, so these two can only have come from the socket's
        // own town and player. That is what stops a client renewing somebody else's token.
        expect(mockAgoraVideo.getTokenForTown).toBeCalledWith(town.townID, player.id);
      });

      it('sends the new token to that one player, and never to the town', async () => {
        renew();
        await Promise.resolve();
        await Promise.resolve();

        expect(playerTestData.socket.emit).toBeCalledWith('videoTokenRenewed', renewedToken);
        // A token is minted per player. Broadcasting one would hand every other player in the
        // town a token that publishes under this player's identity.
        expect(townEmitter.emit).not.toBeCalled();
      });

      it("replaces the player's stored token, so a later read does not serve the expired one", async () => {
        renew();
        await Promise.resolve();
        await Promise.resolve();

        expect(player.videoToken).toEqual(renewedToken);
        expect(player.videoToken).not.toEqual(tokenAtJoin);
      });

      it('survives a failed renewal without taking the socket down', async () => {
        mockAgoraVideo.getTokenForTown.mockRejectedValue(new Error('Agora is down'));

        expect(() => renew()).not.toThrowError();
        await Promise.resolve();
        await Promise.resolve();
        await Promise.resolve();

        // The player keeps the town and the token they already had; only video expires, which is
        // exactly what happened on every session before renewal existed.
        expect(playerTestData.socket.emit).not.toBeCalledWith(
          'videoTokenRenewed',
          expect.anything(),
        );
        expect(player.videoToken).toEqual(tokenAtJoin);
        expect(playerTestData.socket.disconnect).not.toBeCalled();
      });
    });
    it('should register callbacks for all client-to-server events', () => {
      const expectedEvents: ClientEventTypes[] = [
        'disconnect',
        'chatMessage',
        'playerMovement',
        'interactableUpdate',
        'videoTokenRequested',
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
          mockAgoraVideo.getTokenForTown.mockClear();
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

      // The server forwards its own stamped copy, so the time is the server's
      const emittedMessage = getLastEmittedEvent(townEmitter, 'chatMessage');
      expect(emittedMessage).toEqual({
        ...chatMessage,
        dateCreated: expect.any(Date),
        interactableID: undefined,
      });
    });
    describe('Conversation area chat routing', () => {
      // player (from the outer beforeEach) is in "Name1"; secondPlayer is in "Name2";
      // outsider is not in any conversation area.
      // The server forwards its own stamped copy of each message, so messages are matched by sid.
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
      /** What an area's chat buffer holds, read as someone who was never in the area */
      const buffered = (areaID: string) =>
        town.conversationChatBuffer.getWindow(areaID, nanoid(), Date.now() + 1000)?.messages ?? [];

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
      it('Keeps each area private from other areas', () => {
        const toName1 = makeMessage('hi Name1', 'Name1');
        const toName2 = makeMessage('hi Name2', 'Name2');
        chatAs.player(toName1);
        chatAs.second(toName2);
        expect(chatEmitsTo(playerTestData, toName2)).toBe(false);
        expect(chatEmitsTo(secondPlayerTestData, toName1)).toBe(false);
      });
      it('Never stores area messages in the town-wide log', () => {
        chatAs.player(makeMessage('hi Name1', 'Name1'));
        chatAs.second(makeMessage('hi Name2', 'Name2'));
        expect(town.getChatMessages(undefined)).toEqual([]);
        expect(town.getChatMessages('Name1')).toEqual([]);
        expect(town.getChatMessages('Name2')).toEqual([]);
      });
      describe('Area history for late joiners', () => {
        it('Gives a player who walks in late the whole conversation so far, oldest first', async () => {
          const first = makeMessage('first', 'Name1');
          const second = makeMessage('second', 'Name1');
          chatAs.player(first);
          chatAs.player(second);

          const lateJoiner = mockPlayer(town.townID);
          const latePlayer = await town.addPlayer(lateJoiner.userName, lateJoiner.socket);
          lateJoiner.moveTo(50, 130); // Inside of "Name1"

          const history = town.getChatMessages('Name1', latePlayer);
          expect(history.map(eachMessage => eachMessage.body)).toEqual(['first', 'second']);
          expect(sids(history)).toEqual([first.sid, second.sid]);
          history.forEach(eachMessage => {
            expect(eachMessage.author).toEqual(player.userName);
            expect(eachMessage.interactableID).toEqual('Name1');
            expect(eachMessage.dateCreated).toBeInstanceOf(Date);
          });
        });
        it('Includes only that area, not other areas', () => {
          chatAs.player(makeMessage('hi Name1', 'Name1'));
          chatAs.second(makeMessage('hi Name2', 'Name2'));
          expect(
            town.getChatMessages('Name1', player).map(eachMessage => eachMessage.body),
          ).toEqual(['hi Name1']);
        });
        it('Returns nothing to players outside the area, or with no requester', () => {
          chatAs.player(makeMessage('private', 'Name1'));
          expect(town.getChatMessages('Name1', outsiderTestData.player)).toEqual([]);
          expect(town.getChatMessages('Name1', secondPlayerTestData.player)).toEqual([]);
          expect(town.getChatMessages('Name1')).toEqual([]);
        });
        it('Starts empty again once the session ends', () => {
          chatAs.player(makeMessage('old session', 'Name1'));
          playerTestData.moveTo(-1, -1); // Last occupant leaves "Name1", ending its session
          playerTestData.moveTo(45, 122); // Comes back
          expect(town.getChatMessages('Name1', player)).toEqual([]);
        });
      });
      it('Still broadcasts and logs town-wide messages', () => {
        const message = makeMessage('hi town');
        chatAs.outsider(message);
        expect(sids(townBroadcasts())).toEqual([message.sid]);
        expect(sids(town.getChatMessages(undefined))).toEqual([message.sid]);
      });
      it('Rejects area messages from players who are not occupants of that area', () => {
        const fromOutsider = makeMessage('sneaky', 'Name1');
        const fromOtherArea = makeMessage('also sneaky', 'Name1');
        chatAs.outsider(fromOutsider);
        chatAs.second(fromOtherArea);

        expect(chatEmitsTo(playerTestData, fromOutsider)).toBe(false);
        expect(chatEmitsTo(playerTestData, fromOtherArea)).toBe(false);
        expect(townBroadcasts()).toEqual([]);
        expect(town.getChatMessages(undefined)).toEqual([]);
        expect(buffered('Name1')).toEqual([]);
      });
      it('Rejects area messages when the sender is listed as an occupant but is not located there', () => {
        // Simulate the occupants list and the server-tracked location disagreeing
        player.location.interactableID = 'Name2';
        const message = makeMessage('out of sync', 'Name1');
        chatAs.player(message);
        expect(chatEmitsTo(playerTestData, message)).toBe(false);
        expect(buffered('Name1')).toEqual([]);
      });
      it('Stops delivering to a player once they leave the area', async () => {
        playerTestData.moveTo(-1, -1); // Leave "Name1"
        const companion = mockPlayer(town.townID);
        await town.addPlayer(companion.userName, companion.socket);
        companion.moveTo(700, 210); // Join "Name2"
        const message = makeMessage('after leaving', 'Name2');
        getEventListener(companion.socket, 'chatMessage')(message);
        expect(chatEmitsTo(companion, message)).toBe(true);
        expect(chatEmitsTo(secondPlayerTestData, message)).toBe(true);
        expect(chatEmitsTo(playerTestData, message)).toBe(false);
      });
      it('Logs and broadcasts messages for non-conversation interactables town-wide', () => {
        const message = makeMessage('hi viewing area', 'Name3');
        chatAs.outsider(message);
        expect(sids(town.getChatMessages('Name3'))).toEqual([message.sid]);
        expect(sids(townBroadcasts())).toEqual([message.sid]);
      });
      describe('Buffer capture', () => {
        it('Captures area messages in that area buffer, with the sender player ID', () => {
          const message = makeMessage('hi Name1', 'Name1');
          chatAs.player(message);
          expect(buffered('Name1')).toEqual([
            {
              author: player.userName,
              playerID: player.id,
              body: 'hi Name1',
              timestamp: expect.any(Number),
              sid: message.sid,
            },
          ]);
          expect(buffered('Name2')).toEqual([]);
        });
        it('Does not capture town-wide or viewing-area messages in any area buffer', () => {
          chatAs.outsider(makeMessage('hi town'));
          chatAs.outsider(makeMessage('hi viewing area', 'Name3'));
          expect(town.conversationChatBuffer.messageCount('Name1')).toBe(0);
          expect(town.conversationChatBuffer.messageCount('Name2')).toBe(0);
          expect(town.conversationChatBuffer.messageCount('Name3')).toBe(0);
        });
        it('Still delivers, without throwing, when the area has occupants but no session', () => {
          // Leaving ends "Name1"'s session; putting the player back without setting a new topic
          // leaves the area occupied but with no session to capture into
          playerTestData.moveTo(-1, -1);
          expect(town.conversationChatBuffer.hasSession('Name1')).toBe(false);
          const area = town.getInteractable('Name1') as ConversationArea;
          area.add(player);
          player.location.interactableID = 'Name1';

          const message = makeMessage('no session', 'Name1');
          expect(() => chatAs.player(message)).not.toThrow();
          expect(chatEmitsTo(playerTestData, message)).toBe(true);
          expect(town.conversationChatBuffer.messageCount('Name1')).toBe(0);
        });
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
          stamped: { author: string; time: number },
          sender: Player,
          [before, after]: [number, number],
        ) => {
          expect(stamped.author).toEqual(sender.userName);
          expect(stamped.time).not.toEqual(spoofedDate.getTime());
          expect(stamped.time).toBeGreaterThanOrEqual(before);
          expect(stamped.time).toBeLessThanOrEqual(after);
        };
        const ofChat = (chat: ChatMessage) => ({
          author: chat.author,
          time: new Date(chat.dateCreated).getTime(),
        });

        it('Overwrites a spoofed author and time on area messages, in what is delivered and buffered', () => {
          const message = spoof('who am I?', 'Name1');
          const before = Date.now();
          chatAs.player(message);
          const after = Date.now();

          const delivered = chatPayloadsTo(playerTestData).find(m => m.sid === message.sid);
          expect(delivered).toBeDefined();
          expect(delivered?.body).toEqual('who am I?');
          expect(delivered?.dateCreated).toBeInstanceOf(Date);
          expectServerStamped(ofChat(delivered as ChatMessage), player, [before, after]);

          const [captured] = buffered('Name1');
          expectServerStamped({ author: captured.author, time: captured.timestamp }, player, [
            before,
            after,
          ]);
          // The buffer and the delivered copy agree on when the message was sent
          expect(captured.timestamp).toEqual(ofChat(delivered as ChatMessage).time);
        });
        it('Overwrites a spoofed author and time on town-wide messages', () => {
          const message = spoof('town spoof');
          const before = Date.now();
          chatAs.outsider(message);
          const after = Date.now();

          const outsider = outsiderTestData.player as Player;
          expectServerStamped(ofChat(town.getChatMessages(undefined)[0]), outsider, [
            before,
            after,
          ]);
          expectServerStamped(ofChat(townBroadcasts()[0]), outsider, [before, after]);
        });
        it('Stamps with the town clock, so buffered times line up with entry times', async () => {
          const clockTown = new Town(nanoid(), false, nanoid(), townEmitter, undefined, () => 5000);
          clockTown.initializeFromMap(testingMaps.twoConvOneViewing);
          const sender = mockPlayer(clockTown.townID);
          await clockTown.addPlayer(sender.userName, sender.socket);
          sender.moveTo(45, 122); // Inside of "Name1"
          expect(
            clockTown.addConversationArea({
              id: 'Name1',
              topic: 'clocked',
              occupants: [],
              type: 'ConversationArea',
            }),
          ).toBe(true);

          getEventListener(sender.socket, 'chatMessage')(spoof('tick', 'Name1'));
          const delivered = sender.socket.emit.mock.calls.find(
            ([eventName]) => eventName === 'chatMessage',
          )?.[1] as ChatMessage;
          expect(new Date(delivered.dateCreated).getTime()).toBe(5000);
          expect(
            clockTown.conversationChatBuffer.getWindow('Name1', nanoid(), 5000)?.messages,
          ).toEqual([expect.objectContaining({ body: 'tick', timestamp: 5000 })]);
        });
        it("Does not modify the client's original message object", () => {
          const message = spoof('original', 'Name1');
          chatAs.player(message);
          expect(message.author).toEqual('definitely-not-me');
          expect(message.dateCreated).toBe(spoofedDate);
        });
        it('Does not store or forward extra client-supplied properties', () => {
          const message = { ...spoof('extra'), isModerator: true } as ChatMessage;
          chatAs.outsider(message);
          const [stored] = town.getChatMessages(undefined);
          expect(Object.keys(stored).sort()).toEqual(
            ['author', 'body', 'dateCreated', 'interactableID', 'sid'].sort(),
          );
          expect(townBroadcasts()[0]).not.toHaveProperty('isModerator');
        });
        it('Generates a sid when the client does not send one', () => {
          const message = { ...spoof('no id'), sid: undefined } as unknown as ChatMessage;
          chatAs.outsider(message);
          const [stored] = town.getChatMessages(undefined);
          expect(typeof stored.sid).toBe('string');
          expect(stored.sid.length).toBeGreaterThan(0);
        });
        it('Rejects malformed messages whose body is not a string', () => {
          const message = {
            ...spoof('x', 'Name1'),
            body: { evil: true },
          } as unknown as ChatMessage;
          chatAs.player(message);
          chatAs.outsider({ ...message, interactableID: undefined });
          expect(chatPayloadsTo(playerTestData)).toEqual([]);
          expect(townBroadcasts()).toEqual([]);
          expect(town.getChatMessages(undefined)).toEqual([]);
          expect(buffered('Name1')).toEqual([]);
        });
        it('Still rejects a spoofed message sent from outside the area', () => {
          const message = spoof('pretending to be inside', 'Name1');
          chatAs.outsider(message);
          expect(chatEmitsTo(playerTestData, message)).toBe(false);
          expect(buffered('Name1')).toEqual([]);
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
  describe('conversationChatBuffer lifecycle', () => {
    const bufferEmitter: DeepMockProxy<TownEmitter> = mockDeep<TownEmitter>();
    let bufferTown: Town;
    let clockTime: number;
    let alice: MockedPlayer;
    let bob: MockedPlayer;
    let alicePlayer: Player;
    let bobPlayer: Player;
    const insideName1 = { x: 45, y: 122 };
    const insideName3 = { x: 200, y: 600 };
    const outsideAreas = { x: -1, y: -1 };

    /** The areas the town announced it had cleared the chat of, in order */
    function clearedAreas(): string[] {
      return bufferEmitter.emit.mock.calls
        .filter(eachCall => eachCall[0] === 'conversationAreaChatCleared')
        .map(eachCall => eachCall[1] as string);
    }

    async function addPlayerTo(targetTown: Town): Promise<[MockedPlayer, Player]> {
      const mocked = mockPlayer(targetTown.townID);
      const added = await targetTown.addPlayer(mocked.userName, mocked.socket);
      mocked.player = added;
      mocked.moveTo(outsideAreas.x, outsideAreas.y);
      return [mocked, added];
    }

    function startConversation(): void {
      expect(
        bufferTown.addConversationArea({
          id: 'Name1',
          topic: 'a topic',
          occupants: [],
          type: 'ConversationArea',
        }),
      ).toBe(true);
    }

    function addViewingArea(): void {
      bufferTown.addViewingArea({
        id: 'Name3',
        isPlaying: true,
        elapsedTimeSec: 0,
        video: 'test',
        occupants: [],
        type: 'ViewingArea',
      });
    }

    beforeEach(async () => {
      mockReset(bufferEmitter);
      clockTime = 1000;
      bufferTown = new Town(nanoid(), false, nanoid(), bufferEmitter, undefined, () => clockTime);
      bufferTown.initializeFromMap(testingMaps.twoConvOneViewing);
      [alice, alicePlayer] = await addPlayerTo(bufferTown);
      [bob, bobPlayer] = await addPlayerTo(bufferTown);
    });

    it('Starts a session when a topic is set, recording topicSetAt from the clock', () => {
      alice.moveTo(insideName1.x, insideName1.y);
      startConversation();
      expect(bufferTown.conversationChatBuffer.hasSession('Name1')).toBe(true);
      expect(bufferTown.conversationChatBuffer.topicSetAt('Name1')).toBe(1000);
    });
    it('Gives a player who was already inside an empty window: they missed nothing', () => {
      alice.moveTo(insideName1.x, insideName1.y);
      clockTime = 1500;
      startConversation();

      expect(bufferTown.conversationChatBuffer.getWindow('Name1', alicePlayer.id, 2000)).toEqual({
        start: 1500,
        end: 1500,
        messages: [],
      });
    });
    it('Records an entry time when a player walks in', () => {
      alice.moveTo(insideName1.x, insideName1.y);
      startConversation();
      clockTime = 1800;
      bob.moveTo(insideName1.x, insideName1.y);

      expect(bufferTown.conversationChatBuffer.getWindow('Name1', bobPlayer.id, 2500)?.end).toBe(
        1800,
      );
    });
    it('Records an exit, so a later window runs to now instead of the entry time', () => {
      alice.moveTo(insideName1.x, insideName1.y);
      startConversation();
      clockTime = 1800;
      bob.moveTo(insideName1.x, insideName1.y);
      bob.moveTo(outsideAreas.x, outsideAreas.y);

      expect(bufferTown.conversationChatBuffer.getWindow('Name1', bobPlayer.id, 2500)?.end).toBe(
        2500,
      );
    });
    it('Keeps the latest entry when a player re-enters', () => {
      alice.moveTo(insideName1.x, insideName1.y);
      startConversation();
      clockTime = 1200;
      bob.moveTo(insideName1.x, insideName1.y);
      bob.moveTo(outsideAreas.x, outsideAreas.y);
      clockTime = 1900;
      bob.moveTo(insideName1.x, insideName1.y);

      expect(bufferTown.conversationChatBuffer.getWindow('Name1', bobPlayer.id, 2500)?.end).toBe(
        1900,
      );
    });
    it('Clears the area and announces it exactly once when the last player leaves', () => {
      alice.moveTo(insideName1.x, insideName1.y);
      startConversation();
      bob.moveTo(insideName1.x, insideName1.y);

      bob.moveTo(outsideAreas.x, outsideAreas.y);
      expect(bufferTown.conversationChatBuffer.hasSession('Name1')).toBe(true);
      expect(clearedAreas()).toEqual([]);

      alice.moveTo(outsideAreas.x, outsideAreas.y);
      expect(bufferTown.conversationChatBuffer.hasSession('Name1')).toBe(false);
      expect(clearedAreas()).toEqual(['Name1']);
    });
    it('Clears the area when the last player disconnects rather than walking out', () => {
      alice.moveTo(insideName1.x, insideName1.y);
      startConversation();
      getEventListener(alice.socket, 'disconnect')('unknown');

      expect(bufferTown.conversationChatBuffer.hasSession('Name1')).toBe(false);
      expect(clearedAreas()).toEqual(['Name1']);
    });
    it('Starts the next session empty, with no memory of the previous one', () => {
      alice.moveTo(insideName1.x, insideName1.y);
      startConversation();
      expect(
        bufferTown.captureStampedMessage('Name1', {
          author: alice.userName,
          playerID: alicePlayer.id,
          body: 'from the first session',
          timestamp: 1100,
        }),
      ).toBe(true);
      expect(bufferTown.conversationChatBuffer.messageCount('Name1')).toBe(1);

      alice.moveTo(outsideAreas.x, outsideAreas.y);
      clockTime = 3000;
      alice.moveTo(insideName1.x, insideName1.y);
      startConversation();

      expect(bufferTown.conversationChatBuffer.topicSetAt('Name1')).toBe(3000);
      expect(bufferTown.conversationChatBuffer.messageCount('Name1')).toBe(0);
    });
    it('Does not start a session for a viewing area', () => {
      // Alice has to be standing in the bounds *before* the area is added: addPlayersWithinBounds
      // is the only way into an area that has no occupants, because _updatePlayerLocation admits
      // a player only to an area that is already isActive.
      alice.moveTo(insideName3.x, insideName3.y);
      addViewingArea();
      expect(bufferTown.getInteractable('Name3').occupantsByID).toContain(alicePlayer.id);

      expect(bufferTown.conversationChatBuffer.hasSession('Name3')).toBe(false);
    });
    it('Does not announce a clear when a viewing area empties', () => {
      alice.moveTo(insideName3.x, insideName3.y);
      addViewingArea();
      expect(bufferTown.getInteractable('Name3').occupantsByID).toContain(alicePlayer.id);

      alice.moveTo(outsideAreas.x, outsideAreas.y);
      expect(bufferTown.getInteractable('Name3').occupantsByID).toEqual([]);
      expect(clearedAreas()).toEqual([]);
    });
    describe('captureStampedMessage', () => {
      function stamped(body: string, at = 1100): StampedChatMessage {
        return { author: alice.userName, playerID: alicePlayer.id, body, timestamp: at };
      }

      it('Keeps a message for an area with a live session, and puts it in the window', () => {
        alice.moveTo(insideName1.x, insideName1.y);
        startConversation();

        expect(bufferTown.captureStampedMessage('Name1', stamped('kept'))).toBe(true);
        expect(bufferTown.conversationChatBuffer.messageCount('Name1')).toBe(1);
        expect(
          bufferTown.conversationChatBuffer
            .getWindow('Name1', bobPlayer.id, 2000)
            ?.messages.map(eachMessage => eachMessage.body),
        ).toEqual(['kept']);
      });
      it.each([
        ['a conversation area whose topic was never set', 'Name2'],
        ['a viewing area', 'Name3'],
        ['an area that does not exist', 'No Such Area'],
      ])('Drops a message for %s, without throwing', (_name, areaID) => {
        alice.moveTo(insideName1.x, insideName1.y);
        startConversation();

        expect(bufferTown.captureStampedMessage(areaID, stamped('dropped'))).toBe(false);
        expect(bufferTown.conversationChatBuffer.messageCount(areaID)).toBe(0);
      });
      it('Drops a message for an area whose session was cleared when it emptied', () => {
        alice.moveTo(insideName1.x, insideName1.y);
        startConversation();
        alice.moveTo(outsideAreas.x, outsideAreas.y);
        expect(bufferTown.conversationChatBuffer.hasSession('Name1')).toBe(false);

        expect(bufferTown.captureStampedMessage('Name1', stamped('too late'))).toBe(false);
        expect(bufferTown.conversationChatBuffer.messageCount('Name1')).toBe(0);
      });
    });
    it('Starts no session for a topic set on an empty area, which nobody can ever join', () => {
      // addConversationArea succeeds here, but _updatePlayerLocation only admits players to an
      // area that already has occupants, so this area stays empty and no exit would ever clear
      // a session for it.
      expect(
        bufferTown.addConversationArea({
          id: 'Name2',
          topic: 'nobody is here',
          occupants: [],
          type: 'ConversationArea',
        }),
      ).toBe(true);
      expect(bufferTown.conversationChatBuffer.hasSession('Name2')).toBe(false);
    });
    it('Keeps two conversation areas independent', () => {
      alice.moveTo(insideName1.x, insideName1.y);
      bob.moveTo(700, 150); // inside "Name2"
      startConversation();
      clockTime = 1400;
      expect(
        bufferTown.addConversationArea({
          id: 'Name2',
          topic: 'another topic',
          occupants: [],
          type: 'ConversationArea',
        }),
      ).toBe(true);

      expect(bufferTown.conversationChatBuffer.topicSetAt('Name1')).toBe(1000);
      expect(bufferTown.conversationChatBuffer.topicSetAt('Name2')).toBe(1400);

      alice.moveTo(outsideAreas.x, outsideAreas.y);
      expect(clearedAreas()).toEqual(['Name1']);
      expect(bufferTown.conversationChatBuffer.hasSession('Name2')).toBe(true);
    });
  });

  describe('NPC chat sessions (Task 3.7)', () => {
    const npcStart = defaultNpcWaypoints[0];
    /** 50px from the NPC: inside the 96px radius */
    const nearNpc = { x: npcStart.x + 50, y: npcStart.y };
    /** 200px from the NPC: outside the radius even with the tolerance */
    const farFromNpc = { x: npcStart.x + 200, y: npcStart.y };
    const runtimeNpc: Pick<NpcModel, 'id' | 'location' | 'state'> = {
      id: 'town-guide',
      location: { ...npcStart, rotation: 'front', moving: false },
      state: 'patrolling',
    };

    let alice: MockedPlayer;
    let bob: MockedPlayer;
    let alicePlayer: Player;
    let bobPlayer: Player;
    let clockMs: number;
    let clockSpy: jest.SpyInstance;

    /** Invokes a client-to-server NPC chat event as if that player's client had sent it */
    function chatStarted(who: MockedPlayer, npcID = runtimeNpc.id): void {
      getEventListener(who.socket, 'npcChatStarted')(npcID);
    }
    function chatEnded(who: MockedPlayer, npcID = runtimeNpc.id): void {
      getEventListener(who.socket, 'npcChatEnded')(npcID);
    }

    /** The npcIDs this player's own socket was told to close, in order */
    function closedFor(who: MockedPlayer): string[] {
      return who.socket.emit.mock.calls
        .filter(eachCall => eachCall[0] === 'npcChatClosed')
        .map(eachCall => eachCall[1] as string);
    }

    /** The NPC states broadcast to the town, in order */
    function broadcastStates(): string[] {
      return townEmitter.emit.mock.calls
        .filter(eachCall => eachCall[0] === 'npcUpdated')
        .map(eachCall => (eachCall[1] as NpcModel).state);
    }

    beforeEach(async () => {
      jest.useFakeTimers({ doNotFake: ['performance'] });
      clockMs = 0;
      clockSpy = jest.spyOn(performance, 'now').mockImplementation(() => clockMs);

      alice = mockPlayer(town.townID);
      alicePlayer = await town.addPlayer(alice.userName, alice.socket);
      alice.player = alicePlayer;
      bob = mockPlayer(town.townID);
      bobPlayer = await town.addPlayer(bob.userName, bob.socket);
      bob.player = bobPlayer;

      town.initializeNpc(runtimeNpc);
      mockReset(townEmitter);
      alice.socket.emit.mockClear();
      bob.socket.emit.mockClear();
    });

    afterEach(() => {
      town.stopNpcPatrol();
      clockSpy.mockRestore();
      jest.useRealTimers();
    });

    /** Moves a player without going through the socket, so no proximity check runs */
    function placeOutsideSocket(who: Player, at: { x: number; y: number }): void {
      who.location = { ...at, rotation: 'front', moving: false };
    }

    describe('starting a chat', () => {
      it('hands off to the earliest remaining chatter rather than the latest arrival', async () => {
        const carol = mockPlayer(town.townID);
        carol.player = await town.addPlayer(carol.userName, carol.socket);
        alice.moveTo(npcStart.x + 50, npcStart.y);
        bob.moveTo(npcStart.x, npcStart.y - 50);
        carol.moveTo(npcStart.x - 50, npcStart.y);
        chatStarted(alice);
        chatStarted(bob);
        chatStarted(carol);
        expect(town.npc?.location.rotation).toBe('right');
        chatEnded(alice);
        expect(town.npc?.location.rotation).toBe('back');
        chatEnded(bob);
        expect(town.npc?.location.rotation).toBe('left');
      });

      it.each(['left', 'right', 'front', 'back'] as PlayerLocation['rotation'][])(
        'preserves the NPC direction %s at identical coordinates',
        rotation => {
          town.updateNpcMovement({ ...runtimeNpc.location, rotation }, 'patrolling');
          alice.moveTo(npcStart.x, npcStart.y);
          mockReset(townEmitter);
          chatStarted(alice);
          expect(town.npc?.location).toEqual({ ...runtimeNpc.location, rotation });
          expect(broadcastStates()).toEqual(['facing-player']);
        },
      );

      it.each(['walk away', 'disconnect'])(
        'hands off facing when the target leaves by %s',
        reason => {
          alice.moveTo(npcStart.x + 50, npcStart.y);
          bob.moveTo(npcStart.x, npcStart.y - 50);
          chatStarted(alice);
          chatStarted(bob);
          expect(town.npc?.location.rotation).toBe('right');
          expect(town.npcChatterIDs.has(bobPlayer.id)).toBe(true);
          mockReset(townEmitter);
          const bobLocation = { ...bobPlayer.location };
          if (reason === 'walk away') alice.moveTo(farFromNpc.x, farFromNpc.y);
          else getEventListener(alice.socket, 'disconnect')('transport close');
          expect(town.npcChatterIDs.has(alicePlayer.id)).toBe(false);
          expect(town.npc?.location).toEqual({
            ...runtimeNpc.location,
            rotation: 'back',
            moving: false,
          });
          expect(bobPlayer.location).toEqual(bobLocation);
          expect(town.npc?.state).toBe('facing-player');
          expect(broadcastStates()).toEqual(['facing-player']);
          expect(getLastEmittedEvent(townEmitter, 'npcUpdated')).toEqual(town.npc);
        },
      );
      it.each([
        [50, 0, 'right'],
        [-50, 0, 'left'],
        [0, 50, 'front'],
        [0, -50, 'back'],
        [30, 30, 'right'],
        [-30, -30, 'left'],
        [20, 40, 'front'],
        [-40, 20, 'left'],
        [20, -40, 'back'],
        [0, 0, 'front'],
      ])('faces the first chatter at offset %s,%s without moving', (dx, dy, rotation) => {
        alice.moveTo(npcStart.x + Number(dx), npcStart.y + Number(dy));
        const playerLocation = { ...alicePlayer.location };
        chatStarted(alice);
        expect(town.npc?.location).toEqual({ ...runtimeNpc.location, rotation, moving: false });
        expect(alicePlayer.location).toEqual(playerLocation);
        expect(getLastEmittedEvent(townEmitter, 'npcUpdated')).toEqual(town.npc);
      });

      it('tracks only the first chatter, suppresses unchanged facing, and hands off in join order', () => {
        alice.moveTo(npcStart.x + 50, npcStart.y);
        bob.moveTo(npcStart.x, npcStart.y - 50);
        chatStarted(alice);
        mockReset(townEmitter);
        chatStarted(bob);
        chatStarted(alice);
        bob.moveTo(npcStart.x - 40, npcStart.y);
        expect(town.npc?.location.rotation).toBe('right');
        expect(broadcastStates()).toEqual([]);
        bob.moveTo(npcStart.x, npcStart.y - 50);
        alice.moveTo(npcStart.x + 40, npcStart.y);
        expect(broadcastStates()).toEqual([]);
        alice.moveTo(npcStart.x - 40, npcStart.y);
        expect(town.npc?.location.rotation).toBe('left');
        expect(broadcastStates()).toEqual(['facing-player']);
        chatEnded(alice);
        expect(town.npc?.location.rotation).toBe('back');
        expect(town.npc?.state).toBe('facing-player');
        chatEnded(bob);
        expect(town.npc?.state).toBe('patrolling');
      });

      it('Pauses the patrol and broadcasts facing-player when a nearby player starts', () => {
        town.startNpcPatrol();
        expect(jest.getTimerCount()).toBe(1);
        alice.moveTo(nearNpc.x, nearNpc.y);
        mockReset(townEmitter);

        chatStarted(alice);

        expect(town.npcChatterIDs.has(alicePlayer.id)).toBe(true);
        expect(jest.getTimerCount()).toBe(0);
        expect(town.npc?.state).toBe('facing-player');
        expect(town.npc?.location.moving).toBe(false);
        expect(broadcastStates()).toEqual(['facing-player']);
        expect(closedFor(alice)).toEqual([]);
      });
      it('Rejects a player who is out of range and tells them to close', () => {
        town.startNpcPatrol();
        alice.moveTo(farFromNpc.x, farFromNpc.y);
        mockReset(townEmitter);
        alice.socket.emit.mockClear();

        chatStarted(alice);

        expect(town.npcChatterIDs.size).toBe(0);
        expect(closedFor(alice)).toEqual([runtimeNpc.id]);
        // The NPC keeps patrolling: no pause, no state change
        expect(jest.getTimerCount()).toBe(1);
        expect(town.npc?.state).toBe('patrolling');
        expect(broadcastStates()).toEqual([]);
      });
      it('Rejects an ID that is not this town’s NPC', () => {
        town.startNpcPatrol();
        alice.moveTo(nearNpc.x, nearNpc.y);
        mockReset(townEmitter);
        alice.socket.emit.mockClear();

        chatStarted(alice, 'some-other-npc');

        expect(town.npcChatterIDs.size).toBe(0);
        expect(closedFor(alice)).toEqual(['some-other-npc']);
        expect(jest.getTimerCount()).toBe(1);
        expect(town.npc?.state).toBe('patrolling');
        expect(broadcastStates()).toEqual([]);
      });
      it('Does nothing for a town that has no NPC', async () => {
        const npcLessTown = new Town(nanoid(), false, nanoid(), townEmitter);
        const carol = mockPlayer(npcLessTown.townID);
        await npcLessTown.addPlayer(carol.userName, carol.socket);
        mockReset(townEmitter);
        carol.socket.emit.mockClear();

        getEventListener(carol.socket, 'npcChatStarted')(runtimeNpc.id);

        expect(npcLessTown.npcChatterIDs.size).toBe(0);
        expect(closedFor(carol)).toEqual([runtimeNpc.id]);
        expect(npcLessTown.npc).toBeUndefined();
        expect(broadcastStates()).toEqual([]);
      });
      it('Ignores a second start from the same player, keeping one session', () => {
        town.startNpcPatrol();
        alice.moveTo(nearNpc.x, nearNpc.y);
        chatStarted(alice);
        mockReset(townEmitter);

        chatStarted(alice);

        expect(town.npcChatterIDs.size).toBe(1);
        expect(broadcastStates()).toEqual([]);
      });
      it('Does not start the patrol timer when it was never running', () => {
        alice.moveTo(nearNpc.x, nearNpc.y);
        chatStarted(alice);
        expect(jest.getTimerCount()).toBe(0);

        chatEnded(alice);

        expect(town.npcChatterIDs.size).toBe(0);
        expect(town.npc?.state).toBe('patrolling');
        expect(jest.getTimerCount()).toBe(0);
      });
    });

    describe('walking away', () => {
      beforeEach(() => {
        town.startNpcPatrol();
        alice.moveTo(nearNpc.x, nearNpc.y);
        chatStarted(alice);
        mockReset(townEmitter);
        alice.socket.emit.mockClear();
      });

      it('Closes the chat and resumes the patrol when the player leaves the radius', () => {
        alice.moveTo(farFromNpc.x, farFromNpc.y);

        expect(town.npcChatterIDs.size).toBe(0);
        expect(closedFor(alice)).toEqual([runtimeNpc.id]);
        expect(town.npc?.state).toBe('patrolling');
        expect(jest.getTimerCount()).toBe(1);
      });
      it('Keeps the chat open while the player moves around inside the radius', () => {
        alice.moveTo(nearNpc.x + 10, nearNpc.y + 10);

        expect(town.npcChatterIDs.has(alicePlayer.id)).toBe(true);
        expect(closedFor(alice)).toEqual([]);
        expect(town.npc?.state).toBe('facing-player');
        expect(jest.getTimerCount()).toBe(0);
      });
      it('Closes only once, even if the player keeps walking away', () => {
        alice.moveTo(farFromNpc.x, farFromNpc.y);
        alice.moveTo(farFromNpc.x + 100, farFromNpc.y);

        expect(closedFor(alice)).toEqual([runtimeNpc.id]);
      });
      it('Leaves a player who was never chatting alone', () => {
        bob.socket.emit.mockClear();
        bob.moveTo(farFromNpc.x, farFromNpc.y);

        expect(closedFor(bob)).toEqual([]);
        // alice is still chatting, so the NPC stays stopped
        expect(town.npc?.state).toBe('facing-player');
        expect(jest.getTimerCount()).toBe(0);
      });
    });

    describe('turn counts (Task 4.3)', () => {
      function useTurns(who: Player, count: number): void {
        for (let i = 0; i < count; i++) {
          expect(town.takeNpcTurn(who.id)).toBeDefined();
        }
      }

      beforeEach(() => {
        alice.moveTo(nearNpc.x, nearNpc.y);
        bob.moveTo(nearNpc.x, nearNpc.y);
      });

      it('Gives a player all their turns when their chat starts', () => {
        useTurns(alicePlayer, 3);
        chatStarted(alice);
        expect(town.npcTurnsUsed(alicePlayer.id)).toBe(0);
      });

      it('Keeps the count when a player who is already chatting starts again', () => {
        chatStarted(alice);
        useTurns(alicePlayer, 3);
        chatStarted(alice);
        expect(town.npcTurnsUsed(alicePlayer.id)).toBe(3);
      });

      it.each(['npcChatEnded', 'walk away', 'disconnect'])(
        'Starts the count over when the chat ends (%s)',
        how => {
          chatStarted(alice);
          useTurns(alicePlayer, 3);
          if (how === 'npcChatEnded') chatEnded(alice);
          else if (how === 'walk away') alice.moveTo(farFromNpc.x, farFromNpc.y);
          else getEventListener(alice.socket, 'disconnect')('transport close');
          expect(town.npcTurnsUsed(alicePlayer.id)).toBe(0);
        },
      );

      it('Counts each player separately', () => {
        chatStarted(alice);
        chatStarted(bob);
        useTurns(alicePlayer, 8);
        expect(town.takeNpcTurn(alicePlayer.id)).toBeUndefined();
        expect(town.takeNpcTurn(bobPlayer.id)).toBeDefined();
        chatEnded(bob);
        expect(town.npcTurnsUsed(alicePlayer.id)).toBe(8);
      });

      it('Forgets every count when the town closes', () => {
        chatStarted(alice);
        useTurns(alicePlayer, 2);
        town.disconnectAllPlayers();
        expect(town.npcTurnsUsed(alicePlayer.id)).toBe(0);
      });
    });

    describe('ending a chat', () => {
      beforeEach(() => {
        town.startNpcPatrol();
        alice.moveTo(nearNpc.x, nearNpc.y);
        chatStarted(alice);
        mockReset(townEmitter);
        alice.socket.emit.mockClear();
      });

      it('Resumes the patrol on npcChatEnded, with no npcChatClosed echoed back', () => {
        chatEnded(alice);

        expect(town.npcChatterIDs.size).toBe(0);
        expect(town.npc?.state).toBe('patrolling');
        expect(broadcastStates()).toEqual(['patrolling']);
        expect(jest.getTimerCount()).toBe(1);
        expect(closedFor(alice)).toEqual([]);
      });
      it('Ends the chat whatever NPC ID the client names', () => {
        chatEnded(alice, 'some-other-npc');

        expect(town.npcChatterIDs.size).toBe(0);
        expect(town.npc?.state).toBe('patrolling');
      });
      it('Resumes the patrol when the chatting player disconnects, with no emit to them', () => {
        getEventListener(alice.socket, 'disconnect')('unknown');

        expect(town.npcChatterIDs.size).toBe(0);
        expect(town.npc?.state).toBe('patrolling');
        expect(jest.getTimerCount()).toBe(1);
        expect(closedFor(alice)).toEqual([]);
      });
      it('Drops a chatting player who starts again from out of range, resuming the patrol', () => {
        // Their window is open and the server has them in _npcChatters; a start request from out
        // of range must release the NPC, not just tell them to close.
        placeOutsideSocket(alicePlayer, farFromNpc);

        chatStarted(alice);

        expect(town.npcChatterIDs.size).toBe(0);
        expect(closedFor(alice)).toEqual([runtimeNpc.id]);
        expect(town.npc?.state).toBe('patrolling');
        expect(jest.getTimerCount()).toBe(1);
      });
      it('Releases the NPC even when removing the player throws', () => {
        // _removePlayer calls the interactable exit hooks with no try/catch. The NPC has to be
        // released before it runs, or a throw in a hook would leave this player in _npcChatters
        // with nothing able to remove them, stopping the NPC until the town closes.
        const removeSpy = jest
          .spyOn(town as unknown as { _removePlayer: (player: Player) => void }, '_removePlayer')
          .mockImplementation(() => {
            throw new Error('an exit hook threw');
          });

        expect(() => getEventListener(alice.socket, 'disconnect')('unknown')).toThrowError(
          'an exit hook threw',
        );

        expect(town.npcChatterIDs.size).toBe(0);
        expect(town.npc?.state).toBe('patrolling');
        expect(jest.getTimerCount()).toBe(1);
        removeSpy.mockRestore();
      });
      it('Ignores npcChatEnded from a player who was not chatting', () => {
        chatEnded(bob);

        expect(town.npcChatterIDs.has(alicePlayer.id)).toBe(true);
        expect(town.npc?.state).toBe('facing-player');
        expect(jest.getTimerCount()).toBe(0);
      });
    });

    describe('two players chatting', () => {
      beforeEach(() => {
        town.startNpcPatrol();
        alice.moveTo(nearNpc.x, nearNpc.y);
        bob.moveTo(nearNpc.x, nearNpc.y + 20);
        chatStarted(alice);
        chatStarted(bob);
        mockReset(townEmitter);
      });

      it('Stops the NPC once, not once per chatter', () => {
        expect(town.npcChatterIDs.size).toBe(2);
        expect(jest.getTimerCount()).toBe(0);
      });
      it('Stays paused while one of them is still chatting', () => {
        chatEnded(alice);

        expect(town.npcChatterIDs.size).toBe(1);
        expect(town.npc?.state).toBe('facing-player');
        expect(broadcastStates()).toEqual([]);
        expect(jest.getTimerCount()).toBe(0);
      });
      it('Resumes once both have left', () => {
        chatEnded(alice);
        bob.moveTo(farFromNpc.x, farFromNpc.y);

        expect(town.npcChatterIDs.size).toBe(0);
        expect(town.npc?.state).toBe('patrolling');
        expect(broadcastStates()).toEqual(['patrolling']);
        expect(jest.getTimerCount()).toBe(1);
      });
    });

    describe('resuming the route', () => {
      it('Continues from where the patrol stopped rather than restarting it', () => {
        town.startNpcPatrol();
        // Walk the route for 400ms of patrol time before anyone interrupts
        clockMs = 400;
        jest.advanceTimersByTime(100);
        const pausedAt = town.npc?.location;
        if (!pausedAt) {
          throw new Error('Expected an initialized NPC location');
        }
        expect(Math.hypot(pausedAt.x - npcStart.x, pausedAt.y - npcStart.y)).toBeGreaterThan(20);

        placeOutsideSocket(alicePlayer, { x: pausedAt.x, y: pausedAt.y });
        chatStarted(alice);
        expect(town.npc?.location.x).toBeCloseTo(pausedAt.x);
        expect(town.npc?.location.y).toBeCloseTo(pausedAt.y);

        // Time passes while the NPC is stopped; it must not be credited to the route
        clockMs = 5000;
        chatEnded(alice);
        expect(town.npc?.location.x).toBeCloseTo(pausedAt.x);
        expect(town.npc?.location.y).toBeCloseTo(pausedAt.y);

        // The next tick continues from the pause point, by one tick's worth of travel
        clockMs = 5100;
        jest.advanceTimersByTime(100);
        const resumed = town.npc?.location;
        if (!resumed) {
          throw new Error('Expected an initialized NPC location');
        }
        const stepped = Math.hypot(resumed.x - pausedAt.x, resumed.y - pausedAt.y);
        expect(stepped).toBeCloseTo((NPC_PATROL_SPEED * 100) / 1000);
        // and it did NOT jump back to the start
        expect(Math.hypot(resumed.x - npcStart.x, resumed.y - npcStart.y)).toBeGreaterThan(
          Math.hypot(pausedAt.x - npcStart.x, pausedAt.y - npcStart.y) - 1,
        );
      });
    });

    describe('town shutdown', () => {
      it('Clears the chatters and does not restart the patrol', () => {
        town.startNpcPatrol();
        alice.moveTo(nearNpc.x, nearNpc.y);
        chatStarted(alice);
        expect(jest.getTimerCount()).toBe(0);

        town.disconnectAllPlayers();

        expect(town.npcChatterIDs.size).toBe(0);
        expect(jest.getTimerCount()).toBe(0);

        // Each socket's disconnect handler still fires; none of them may restart the timer
        getEventListener(alice.socket, 'disconnect')('unknown');
        expect(jest.getTimerCount()).toBe(0);
      });
    });
  });
});
