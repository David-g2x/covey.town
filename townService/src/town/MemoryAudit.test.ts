import { DeepMockProxy, mockDeep } from 'jest-mock-extended';
import { nanoid } from 'nanoid';
import { performance } from 'perf_hooks';
import Player from '../lib/Player';
import TownsStore from '../lib/TownsStore';
import AgoraVideo from '../lib/AgoraVideo';
import { CATCH_UP_COOLDOWN_MS } from '../llm/CatchUpLimits';
import CatchUpService from '../llm/CatchUpService';
import { getEventListener, MockedPlayer, mockPlayer } from '../TestUtils';
import { NpcModel, TownEmitter } from '../types/CoveyTownSocket';
import ConversationArea from './ConversationArea';
import { TOWN_GUIDE_NPC_ID } from './npc/NpcAreaConfig';
import { defaultNpcWaypoints } from './NpcPatrol';
import Town from './Town';
import ViewingArea from './ViewingArea';

// Town reads performance.now() for the patrol timer; a controllable clock keeps that deterministic.
jest.mock('perf_hooks', () => ({
  ...jest.requireActual('perf_hooks'),
  performance: { now: jest.fn() },
}));

// Town builds AgoraVideo unless VIDEO_PROVIDER says twilio, so this is the client to stub. Mocking
// TwilioVideo here did nothing after the Agora migration: the real AgoraVideo was used instead and
// the suite minted a token per player against whatever credentials happened to be in .env.
const mockAgoraVideo = mockDeep<AgoraVideo>();
jest.spyOn(AgoraVideo, 'getInstance').mockReturnValue(mockAgoraVideo);

/**
 * Task 4.8: checks that a town releases its per-player and per-town state when players leave and
 * when the town is deleted.
 *
 * Reachability is what matters here, not the heap. A `Town` is only reachable from
 * `TownsStore._towns`, and every other holder (`TownsController`, `NpcController`,
 * `CatchUpController`, `LLMRouter`) looks a town up per request and keeps no reference, so once
 * `deleteTown` drops it the whole object graph is collectable — with one exception. A live
 * `setInterval` is held by the event loop, and its callback closes over the `Town`, so a town whose
 * patrol timer is still running can never be collected. These tests therefore assert on the two
 * things that can actually outlive a town: timer count, and the structures that hold socket
 * objects.
 */
describe('Memory audit (Task 4.8)', () => {
  const townEmitter: DeepMockProxy<TownEmitter> = mockDeep<TownEmitter>();
  const runtimeNpc: Pick<NpcModel, 'id' | 'location' | 'state'> = {
    id: 'town-guide',
    location: { ...defaultNpcWaypoints[0], rotation: 'front', moving: false },
    state: 'patrolling',
  };
  let clockSpy: jest.SpyInstance;

  beforeEach(() => {
    jest.useFakeTimers({ doNotFake: ['performance'] });
    clockSpy = jest.spyOn(performance, 'now').mockImplementation(() => 0);
  });

  afterEach(() => {
    clockSpy.mockRestore();
    jest.useRealTimers();
  });

  /** Adds a player to a town and returns both the mock and the Player the town created */
  async function join(town: Town): Promise<[MockedPlayer, Player]> {
    const mocked = mockPlayer(town.townID);
    const added = await town.addPlayer(mocked.userName, mocked.socket);
    mocked.player = added;
    return [mocked, added];
  }

  /** Fires a player's socket disconnect handler, the way socket.io would */
  function disconnect(who: MockedPlayer): void {
    getEventListener(who.socket, 'disconnect')('transport close');
  }

  describe('per-player state after every player disconnects', () => {
    it('Empties the players list and both socket structures', async () => {
      const town = new Town(nanoid(), false, nanoid(), townEmitter);
      const joined = await Promise.all([join(town), join(town), join(town)]);
      expect(town.players).toHaveLength(3);
      expect(town.socketBookkeepingSizes).toEqual({
        connectedSockets: 3,
        socketsByPlayerID: 3,
      });

      joined.forEach(([mocked]) => disconnect(mocked));

      expect(town.players).toEqual([]);
      expect(town.occupancy).toBe(0);
      expect(town.socketBookkeepingSizes).toEqual({
        connectedSockets: 0,
        socketsByPlayerID: 0,
      });
    });
    it('Releases a chatting player from the NPC and restores the patrol', async () => {
      const town = new Town(nanoid(), false, nanoid(), townEmitter);
      const [alice, alicePlayer] = await join(town);
      town.initializeNpc(runtimeNpc);
      town.startNpcPatrol();
      alice.moveTo(runtimeNpc.location.x + 20, runtimeNpc.location.y);
      getEventListener(alice.socket, 'npcChatStarted')(runtimeNpc.id);
      expect(town.npcChatterIDs.has(alicePlayer.id)).toBe(true);

      disconnect(alice);

      expect(town.npcChatterIDs.size).toBe(0);
      expect(town.socketBookkeepingSizes.connectedSockets).toBe(0);
      expect(jest.getTimerCount()).toBe(1); // patrol restarted
      town.stopNpcPatrol();
    });
    it('Empties the per-area occupants and clears that area chat session', async () => {
      // Built through the store so the town gets the real tilemap's interactables
      TownsStore.initializeTownsStore((() => mockDeep<TownEmitter>()) as never);
      const town = await TownsStore.getInstance().createTown(`audit-${nanoid()}`, false);
      const [alice] = await join(town);
      const area = town.interactables.find(each => each instanceof ConversationArea);
      if (!area) {
        throw new Error('Expected the test map to contain a conversation area');
      }

      alice.moveTo(area.boundingBox.x + 1, area.boundingBox.y + 1);
      expect(
        town.addConversationArea({
          id: area.id,
          topic: 'something',
          occupants: [],
          type: 'ConversationArea',
        }),
      ).toBe(true);
      expect(area.occupantsByID).toHaveLength(1);
      expect(town.conversationChatBuffer.hasSession(area.id)).toBe(true);

      disconnect(alice);

      expect(area.occupantsByID).toEqual([]);
      expect(town.conversationChatBuffer.hasSession(area.id)).toBe(false);
      expect(town.conversationChatBuffer.messageCount(area.id)).toBe(0);
      expect(town.players).toEqual([]);
    });
    it('Starts no chat session for a non-conversation area, which nothing could clear', async () => {
      // addConversationArea casts to ConversationArea without checking. Before the instanceof
      // guard, an id naming a viewing area started a session that _onInteractableExit ignores,
      // so it was held for the life of the town.
      TownsStore.initializeTownsStore((() => mockDeep<TownEmitter>()) as never);
      const town = await TownsStore.getInstance().createTown(`audit-${nanoid()}`, false);
      const [alice] = await join(town);
      const viewingArea = town.interactables.find(each => each instanceof ViewingArea);
      if (!viewingArea) {
        throw new Error('Expected the test map to contain a viewing area');
      }
      alice.moveTo(viewingArea.boundingBox.x + 1, viewingArea.boundingBox.y + 1);

      expect(
        town.addConversationArea({
          id: viewingArea.id,
          topic: 'not a conversation area',
          occupants: [],
          type: 'ConversationArea',
        }),
      ).toBe(false);

      expect(town.conversationChatBuffer.hasSession(viewingArea.id)).toBe(false);
      disconnect(alice);
      expect(town.conversationChatBuffer.hasSession(viewingArea.id)).toBe(false);
    });
    it('Drops the socket bookkeeping even when removing the player throws', async () => {
      // The disconnect handler's try/finally: _removePlayer calls the interactable exit hooks
      // with no try/catch of their own, and the two socket structures hold the socket object and,
      // through its listeners' closures, this Town. An entry left behind could never be removed.
      const town = new Town(nanoid(), false, nanoid(), townEmitter);
      const [alice] = await join(town);
      const removeSpy = jest
        .spyOn(town as unknown as { _removePlayer: (player: Player) => void }, '_removePlayer')
        .mockImplementation(() => {
          throw new Error('an exit hook threw');
        });

      expect(() => disconnect(alice)).toThrowError('an exit hook threw');

      expect(town.socketBookkeepingSizes).toEqual({
        connectedSockets: 0,
        socketsByPlayerID: 0,
      });
      removeSpy.mockRestore();
    });
  });

  describe('per-town state after the town is deleted', () => {
    const broadcastEmitter = jest.fn();

    beforeEach(() => {
      process.env.TWILIO_API_AUTH_TOKEN = 'testing';
      process.env.TWILIO_ACCOUNT_SID = 'ACtesting';
      process.env.TWILIO_API_KEY_SID = 'testing';
      process.env.TWILIO_API_KEY_SECRET = 'testing';
      broadcastEmitter.mockImplementation(() => mockDeep<TownEmitter>());
      TownsStore.initializeTownsStore(broadcastEmitter as never);
    });

    it('Leaves no patrol timer and no town in the store', async () => {
      const store = TownsStore.getInstance();
      // createTown gives every town a guide and starts its patrol, so there is a live interval
      // from the moment the town exists: no manual initializeNpc/startNpcPatrol here.
      const town = await store.createTown(`audit-${nanoid()}`, true);
      await join(town);
      expect(town.npc?.id).toBe(TOWN_GUIDE_NPC_ID);
      expect(jest.getTimerCount()).toBe(1);

      expect(store.deleteTown(town.townID, town.townUpdatePassword)).toBe(true);

      // The only thing that can keep a deleted town alive: the event loop holding its interval
      expect(jest.getTimerCount()).toBe(0);
      expect(store.getTownByID(town.townID)).toBeUndefined();
      expect(store.getTowns().find(each => each.townID === town.townID)).toBeUndefined();
      expect(town.npcChatterIDs.size).toBe(0);
    });
    it('Stops a patrol that a chat had paused, rather than leaving it to restart', async () => {
      const store = TownsStore.getInstance();
      const town = await store.createTown(`audit-${nanoid()}`, true);
      const [alice] = await join(town);
      const npcAt = town.npc?.location;
      if (!npcAt) {
        throw new Error('Expected createTown to have initialized a guide');
      }
      alice.moveTo(npcAt.x + 20, npcAt.y);
      getEventListener(alice.socket, 'npcChatStarted')(runtimeNpc.id);
      expect(jest.getTimerCount()).toBe(0);

      expect(store.deleteTown(town.townID, town.townUpdatePassword)).toBe(true);
      // Each socket's disconnect handler still runs; none of them may revive the timer
      disconnect(alice);

      expect(jest.getTimerCount()).toBe(0);
      expect(store.getTownByID(town.townID)).toBeUndefined();
    });

    it('Prunes an expired catch-up cooldown entry on the next request in that town', async () => {
      // CatchUpService is held as a module-level instance in CatchUpController, so its per-town
      // rate-limit map is the one piece of state that outlives every request. The map itself is
      // keyed by the town in a WeakMap, so deleting the town releases it; this covers the other
      // half, that a player's entry inside it does not survive their cooldown.
      const store = TownsStore.getInstance();
      const town = await store.createTown(`audit-cooldown-${nanoid()}`, false);
      const [, alicePlayer] = await join(town);
      const [, bobPlayer] = await join(town);
      const service = new CatchUpService();
      const area = town.interactables.find(each => each instanceof ConversationArea);
      if (!area) {
        throw new Error('Expected the test map to contain a conversation area');
      }
      // No topic was ever set here, so every request answers 'no_active_area' without calling
      // the LLM. The cooldown is reserved before that check, which is what this test is about.
      const request = { interactableID: area.id };
      const startedAt = 1_000_000;

      expect(service.cooldownEntryCount(town)).toBe(0);
      const first = await service.summarize(town, TOWN_GUIDE_NPC_ID, alicePlayer.id, request, {
        now: startedAt,
      });
      expect(first.status).toBe('no_active_area');
      expect(service.cooldownEntryCount(town)).toBe(1);
      await service.summarize(town, TOWN_GUIDE_NPC_ID, bobPlayer.id, request, { now: startedAt });
      expect(service.cooldownEntryCount(town)).toBe(2);

      // Inside the cooldown nothing is released, and a repeat is turned away
      const repeat = await service.summarize(town, TOWN_GUIDE_NPC_ID, alicePlayer.id, request, {
        now: startedAt + 1000,
      });
      expect(repeat.status).toBe('rate_limited');
      expect(service.cooldownEntryCount(town)).toBe(2);

      // Once the cooldown has passed, the next request in this town prunes both stale entries
      // and reserves only for its own caller: bob's entry is gone without bob doing anything
      await service.summarize(town, TOWN_GUIDE_NPC_ID, alicePlayer.id, request, {
        now: startedAt + CATCH_UP_COOLDOWN_MS,
      });
      expect(service.cooldownEntryCount(town)).toBe(1);

      expect(store.deleteTown(town.townID, town.townUpdatePassword)).toBe(true);
    });

    it('Leaves nothing behind after many create/join/delete cycles', async () => {
      const store = TownsStore.getInstance();
      // Each createTown reads and parses the tilemap, builds the interactables, spawns the guide
      // and starts its patrol, which costs roughly 0.3s. 200 of those overran the suite, so the
      // default is a number that still shows accumulation would be visible while keeping
      // `npm test` quick. Set MEMORY_AUDIT_TOWNS=200 to run the longer sweep.
      const townCount = Number(process.env.MEMORY_AUDIT_TOWNS ?? 50);
      const townIDs: string[] = [];

      for (let i = 0; i < townCount; i++) {
        // Sequential on purpose: each town is created, used and deleted before the next one
        // eslint-disable-next-line no-await-in-loop
        const town = await store.createTown(`audit-loop-${i}-${nanoid()}`, true);
        townIDs.push(town.townID);
        // eslint-disable-next-line no-await-in-loop
        const [mocked] = await join(town);
        // createTown already started this town's patrol
        disconnect(mocked);
        expect(store.deleteTown(town.townID, town.townUpdatePassword)).toBe(true);
      }

      expect(townIDs).toHaveLength(townCount);
      // No timer survives any of the townCount towns
      expect(jest.getTimerCount()).toBe(0);
      // No town is reachable from the store, which is the only thing that holds one
      expect(store.getTowns()).toEqual([]);
      townIDs.forEach(townID => expect(store.getTownByID(townID)).toBeUndefined());
      // The only module-level per-town map is CatchUpService._requests, a WeakMap keyed by the town,
      // so it can't keep a deleted town alive (its pruning is covered by the test above). Everything
      // else at module level is a constant. If a strong per-town map is ever added, this is the test
      // that should start asserting it is empty here.
      // Allow for MEMORY_AUDIT_TOWNS=200, which takes a little over a minute.
    }, 180000);
  });
});
