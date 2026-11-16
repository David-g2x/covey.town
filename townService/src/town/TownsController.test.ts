import assert from 'assert';
import { DeepMockProxy, mockDeep } from 'jest-mock-extended';
import { nanoid } from 'nanoid';
import { Town } from '../api/Model';
import {
  ConversationArea,
  Interactable,
  NpcModel,
  NpcConfig,
  NpcConfigInput,
  TownEmitter,
  ViewingArea,
} from '../types/CoveyTownSocket';
import { defaultNpcConfig } from './NpcConfig';
import TownsStore from '../lib/TownsStore';
import {
  createConversationForTesting,
  getLastEmittedEvent,
  extractSessionToken,
  mockPlayer,
  isViewingArea,
  isConversationArea,
  MockedPlayer,
} from '../TestUtils';
import { FALLBACK_ZONE_NAME, TOWN_GUIDE_NPC_ID } from './npc/NpcAreaConfig';
import { TownsController } from './TownsController';

type TestTownData = {
  friendlyName: string;
  townID: string;
  isPubliclyListed: boolean;
  townUpdatePassword: string;
};

function expectTownListMatches(towns: Town[], town: TestTownData) {
  const matching = towns.find(townInfo => townInfo.townID === town.townID);
  if (town.isPubliclyListed) {
    expect(matching).toBeDefined();
    assert(matching);
    expect(matching.friendlyName).toBe(town.friendlyName);
  } else {
    expect(matching).toBeUndefined();
  }
}

const broadcastEmitter = jest.fn();
describe('TownsController integration tests', () => {
  let controller: TownsController;

  const createdTownEmitters: Map<string, DeepMockProxy<TownEmitter>> = new Map();
  async function createTownForTesting(
    friendlyNameToUse?: string,
    isPublic = false,
    npcConfig?: NpcConfigInput,
  ): Promise<TestTownData> {
    const friendlyName =
      friendlyNameToUse !== undefined
        ? friendlyNameToUse
        : `${isPublic ? 'Public' : 'Private'}TestingTown=${nanoid()}`;
    const ret = await controller.createTown({
      friendlyName,
      isPubliclyListed: isPublic,
      mapFile: 'testData/indoors.json',
      npcConfig,
    });
    return {
      friendlyName,
      isPubliclyListed: isPublic,
      townID: ret.townID,
      townUpdatePassword: ret.townUpdatePassword,
    };
  }
  /**
   * Reads a town's stored NPC configuration straight from the store: it is deliberately not
   * exposed to clients, so there is no controller route that returns it.
   */
  function npcConfigOf(townID: string): NpcConfig {
    const town = TownsStore.getInstance().getTownByID(townID);
    if (!town) {
      throw new Error(`Expected a town with ID ${townID}`);
    }
    return town.npcConfig;
  }
  function getBroadcastEmitterForTownID(townID: string) {
    const ret = createdTownEmitters.get(townID);
    if (!ret) {
      throw new Error(`Could not find broadcast emitter for ${townID}`);
    }
    return ret;
  }

  beforeAll(() => {
    // Set the twilio tokens to dummy values so that the unit tests can run
    process.env.TWILIO_API_AUTH_TOKEN = 'testing';
    process.env.TWILIO_ACCOUNT_SID = 'ACtesting';
    process.env.TWILIO_API_KEY_SID = 'testing';
    process.env.TWILIO_API_KEY_SECRET = 'testing';
  });

  beforeEach(async () => {
    // Stop patrol timers before replacing the previous test's town store.
    createdTownEmitters.forEach((_emitter, townID) => {
      TownsStore.getInstance().getTownByID(townID)?.disconnectAllPlayers();
    });
    createdTownEmitters.clear();
    broadcastEmitter.mockImplementation((townID: string) => {
      const mockRoomEmitter = mockDeep<TownEmitter>();
      createdTownEmitters.set(townID, mockRoomEmitter);
      return mockRoomEmitter;
    });
    TownsStore.initializeTownsStore(broadcastEmitter);
    controller = new TownsController();
  });
  describe('createTown', () => {
    it('Allows for multiple towns with the same friendlyName', async () => {
      const firstTown = await createTownForTesting();
      const secondTown = await createTownForTesting(firstTown.friendlyName);
      expect(firstTown.townID).not.toBe(secondTown.townID);
    });
    it('Prohibits a blank friendlyName', async () => {
      await expect(createTownForTesting('')).rejects.toThrowError();
    });
    /** Checks that normal creation uses resolved settings and rejects a second guide. */
    it.each([
      undefined,
      {
        name: 'Alex',
        appearance: 'tech-friend-male' as const,
        personality: 'calm-mentor' as const,
      },
    ])('automatically creates one guide from resolved configuration %j', async npcConfig => {
      const { townID } = await createTownForTesting(undefined, false, npcConfig);
      const town = TownsStore.getInstance().getTownByID(townID);
      assert(town);
      try {
        expect(town.npc).toMatchObject({ id: 'town-guide', ...town.npcConfig });
        const snapshot = town.npc;
        assert(snapshot);
        expect(() => town.initializeNpc(snapshot)).toThrow('already been initialized');
        expect(town.npc).toEqual(snapshot);
      } finally {
        town.disconnectAllPlayers();
      }
    });
    describe('NPC area config', () => {
      it('Falls back to a single zone for a map that has no area config', async () => {
        // Towns in these tests are built from testData/indoors.json, which areaConfig.ts
        // does not describe: its areas differ from the real map's.
        const { townID } = await createTownForTesting();
        const town = TownsStore.getInstance().getTownByID(townID);
        assert(town);
        const config = town.npcAreaConfig;

        expect(config.isFallback).toBe(true);
        const mapAreas = town.interactables.map(eachInteractable => eachInteractable.id);
        expect(mapAreas.length).toBeGreaterThan(0);
        mapAreas.forEach(areaID => expect(config.zoneForArea(areaID)).toBe(FALLBACK_ZONE_NAME));
        expect([...config.areasServedBy(TOWN_GUIDE_NPC_ID)].sort()).toEqual([...mapAreas].sort());
      });
      it('Uses the real zones for a town built from the real indoors map', async () => {
        const ret = await controller.createTown({
          friendlyName: `RealMapTown=${nanoid()}`,
          isPubliclyListed: false,
          mapFile: '../frontend/public/assets/tilemaps/indoors.json',
        });
        const town = TownsStore.getInstance().getTownByID(ret.townID);
        assert(town);
        const config = town.npcAreaConfig;

        expect(config.isFallback).toBe(false);
        expect(config.zoneNames).toEqual(['Foyer', 'Basement']);
        expect(config.zoneForArea('Foyer Table 1')).toBe('Foyer');
        expect(config.zoneForArea('Basement TV')).toBe('Basement');
        expect(config.spawnZoneFor(TOWN_GUIDE_NPC_ID)).toBe('Basement');
        // Every area the town built from the map is one the guide can talk about, except
        // "Tic Tac Toe 2", which is excluded until the map's object type is fixed
        expect([...config.areasServedBy(TOWN_GUIDE_NPC_ID)].sort()).toEqual(
          town.interactables
            .map(eachInteractable => eachInteractable.id)
            .filter(areaID => areaID !== 'Tic Tac Toe 2')
            .sort(),
        );
        expect(config.zoneForArea('Tic Tac Toe 2')).toBe('Basement');
      });
    });
    describe('npcConfig', () => {
      it('Stores the default guide when no npcConfig is given', async () => {
        const town = await createTownForTesting();
        expect(npcConfigOf(town.townID)).toEqual(defaultNpcConfig);
      });
      it('Stores the default guide when npcConfig is empty', async () => {
        const town = await createTownForTesting(undefined, false, {});
        expect(npcConfigOf(town.townID)).toEqual(defaultNpcConfig);
      });
      it('Fills in the defaults for the fields a partial npcConfig leaves out', async () => {
        const town = await createTownForTesting(undefined, false, { name: 'Partial Guide' });
        expect(npcConfigOf(town.townID)).toEqual({
          name: 'Partial Guide',
          appearance: defaultNpcConfig.appearance,
          personality: defaultNpcConfig.personality,
        });
      });
      it('Stores a full npcConfig as given', async () => {
        const npcConfig: NpcConfig = {
          name: 'Full Guide',
          appearance: 'tech-friend-female',
          personality: 'calm-mentor',
        };
        const town = await createTownForTesting(undefined, false, npcConfig);
        expect(npcConfigOf(town.townID)).toEqual(npcConfig);
      });
      it('Keeps each townâ€™s guide separate from every other townâ€™s', async () => {
        const first = await createTownForTesting(undefined, false, { name: 'First Guide' });
        const second = await createTownForTesting(undefined, false, {
          name: 'Second Guide',
          personality: 'witty-sidekick',
        });
        const third = await createTownForTesting();

        expect(npcConfigOf(first.townID).name).toBe('First Guide');
        expect(npcConfigOf(first.townID).personality).toBe(defaultNpcConfig.personality);
        expect(npcConfigOf(second.townID).name).toBe('Second Guide');
        expect(npcConfigOf(second.townID).personality).toBe('witty-sidekick');
        expect(npcConfigOf(third.townID)).toEqual(defaultNpcConfig);
      });
      it('Does not let a caller change a stored guide by modifying the object it returns', async () => {
        const town = await createTownForTesting(undefined, false, { name: 'Original' });
        const config = npcConfigOf(town.townID);
        config.name = 'Mutated';
        expect(npcConfigOf(town.townID).name).toBe('Original');
      });
    });
  });

  describe('listTowns', () => {
    it('Lists public towns, but not private towns', async () => {
      const pubTown1 = await createTownForTesting(undefined, true);
      const privTown1 = await createTownForTesting(undefined, false);
      const pubTown2 = await createTownForTesting(undefined, true);
      const privTown2 = await createTownForTesting(undefined, false);

      const towns = await controller.listTowns();
      expectTownListMatches(towns, pubTown1);
      expectTownListMatches(towns, pubTown2);
      expectTownListMatches(towns, privTown1);
      expectTownListMatches(towns, privTown2);
    });
    it('Allows for multiple towns with the same friendlyName', async () => {
      const pubTown1 = await createTownForTesting(undefined, true);
      const privTown1 = await createTownForTesting(pubTown1.friendlyName, false);
      const pubTown2 = await createTownForTesting(pubTown1.friendlyName, true);
      const privTown2 = await createTownForTesting(pubTown1.friendlyName, false);

      const towns = await controller.listTowns();
      expectTownListMatches(towns, pubTown1);
      expectTownListMatches(towns, pubTown2);
      expectTownListMatches(towns, privTown1);
      expectTownListMatches(towns, privTown2);
    });
  });

  describe('deleteTown', () => {
    it('Throws an error if the password is invalid', async () => {
      const { townID } = await createTownForTesting(undefined, true);
      await expect(controller.deleteTown(townID, nanoid())).rejects.toThrowError();
    });
    it('Throws an error if the townID is invalid', async () => {
      const { townUpdatePassword } = await createTownForTesting(undefined, true);
      await expect(controller.deleteTown(nanoid(), townUpdatePassword)).rejects.toThrowError();
    });
    it('Deletes a town if given a valid password and town, no longer allowing it to be joined or listed', async () => {
      const { townID, townUpdatePassword } = await createTownForTesting(undefined, true);
      await controller.deleteTown(townID, townUpdatePassword);

      const { socket } = mockPlayer(townID);
      await controller.joinTown(socket);
      expect(socket.emit).not.toHaveBeenCalled();
      expect(socket.disconnect).toHaveBeenCalled();

      const listedTowns = await controller.listTowns();
      if (listedTowns.find(r => r.townID === townID)) {
        fail('Expected the deleted town to no longer be listed');
      }
    });
    it('Leaves no NPC config behind: the deleted town, and its guide, are gone from the store', async () => {
      const { townID, townUpdatePassword } = await createTownForTesting(undefined, true, {
        name: 'Doomed Guide',
        personality: 'calm-mentor',
      });
      expect(npcConfigOf(townID).name).toBe('Doomed Guide');

      await controller.deleteTown(townID, townUpdatePassword);

      expect(TownsStore.getInstance().getTownByID(townID)).toBeUndefined();
    });
    it('Informs all players when a town is destroyed using the broadcast emitter and then disconnects them', async () => {
      const town = await createTownForTesting();
      const players = await Promise.all(
        [...Array(10)].map(async () => {
          const player = mockPlayer(town.townID);
          await controller.joinTown(player.socket);
          return player;
        }),
      );
      const townEmitter = getBroadcastEmitterForTownID(town.townID);
      await controller.deleteTown(town.townID, town.townUpdatePassword);
      getLastEmittedEvent(townEmitter, 'townClosing');
      // extractLastCallToEmit will throw an error if no townClosing was emitted

      players.forEach(eachPlayer => expect(eachPlayer.socket.disconnect).toBeCalledWith(true));
    });
  });
  describe('updateTown', () => {
    it('Checks the password before updating any values', async () => {
      const pubTown1 = await createTownForTesting(undefined, true);
      expectTownListMatches(await controller.listTowns(), pubTown1);
      await expect(
        controller.updateTown(pubTown1.townID, `${pubTown1.townUpdatePassword}*`, {
          friendlyName: 'broken',
          isPubliclyListed: false,
        }),
      ).rejects.toThrowError();

      // Make sure name or vis didn't change
      expectTownListMatches(await controller.listTowns(), pubTown1);
    });
    it('Updates the friendlyName and visbility as requested', async () => {
      const pubTown1 = await createTownForTesting(undefined, false);
      expectTownListMatches(await controller.listTowns(), pubTown1);
      await controller.updateTown(pubTown1.townID, pubTown1.townUpdatePassword, {
        friendlyName: 'newName',
        isPubliclyListed: true,
      });
      pubTown1.friendlyName = 'newName';
      pubTown1.isPubliclyListed = true;
      expectTownListMatches(await controller.listTowns(), pubTown1);
    });
    it('Should fail if the townID does not exist', async () => {
      await expect(
        controller.updateTown(nanoid(), nanoid(), { friendlyName: 'test', isPubliclyListed: true }),
      ).rejects.toThrow();
    });
    describe('MASTER_TOWN_PASSWORD', () => {
      let originalMasterPassword: string | undefined;
      beforeEach(() => {
        originalMasterPassword = process.env.MASTER_TOWN_PASSWORD;
      });
      afterEach(() => {
        if (originalMasterPassword === undefined) {
          delete process.env.MASTER_TOWN_PASSWORD;
        } else {
          process.env.MASTER_TOWN_PASSWORD = originalMasterPassword;
        }
      });
      it('Accepts the master password in place of the town update password', async () => {
        const town = await createTownForTesting(undefined, false);
        const masterPassword = nanoid();
        process.env.MASTER_TOWN_PASSWORD = masterPassword;
        await controller.updateTown(town.townID, masterPassword, {
          friendlyName: 'masterName',
          isPubliclyListed: true,
        });
        town.friendlyName = 'masterName';
        town.isPubliclyListed = true;
        expectTownListMatches(await controller.listTowns(), town);
      });
      it('Still rejects a wrong password when a master password is set', async () => {
        const town = await createTownForTesting(undefined, true);
        process.env.MASTER_TOWN_PASSWORD = nanoid();
        await expect(
          controller.updateTown(town.townID, nanoid(), {
            friendlyName: 'broken',
            isPubliclyListed: false,
          }),
        ).rejects.toThrowError();
        expectTownListMatches(await controller.listTowns(), town);
      });
      it('Rejects an empty password when no master password is set', async () => {
        const town = await createTownForTesting(undefined, true);
        delete process.env.MASTER_TOWN_PASSWORD;
        await expect(
          controller.updateTown(town.townID, '', {
            friendlyName: 'broken',
            isPubliclyListed: false,
          }),
        ).rejects.toThrowError();
        expectTownListMatches(await controller.listTowns(), town);
      });
    });
  });

  describe('joinTown', () => {
    it('Disconnects the socket if the town does not exist', async () => {
      await createTownForTesting(undefined, true);
      const { socket } = mockPlayer(nanoid());
      await controller.joinTown(socket);
      expect(socket.emit).not.toHaveBeenCalled();
      expect(socket.disconnect).toHaveBeenCalled();
    });
    it('Admits a user to a valid public or private town and sends back initial data', async () => {
      const joinAndCheckInitialData = async (publiclyListed: boolean) => {
        const town = await createTownForTesting(undefined, publiclyListed);
        const player = mockPlayer(town.townID);
        await controller.joinTown(player.socket);
        expect(player.socket.emit).toHaveBeenCalled();
        expect(player.socket.disconnect).not.toHaveBeenCalled();

        const initialData = getLastEmittedEvent(player.socket, 'initialize');

        expect(initialData.friendlyName).toEqual(town.friendlyName);
        expect(initialData.isPubliclyListed).toEqual(publiclyListed);
        expect(initialData.interactables.length).toBeGreaterThan(0);
        expect(initialData.providerVideoToken).toBeDefined();
        expect(initialData.sessionToken).toBeDefined();
        expect(initialData.currentPlayers.length).toBe(1);
        expect(initialData.currentPlayers[0].userName).toEqual(player.userName);
        expect(initialData.currentPlayers[0].id).toEqual(initialData.userID);
      };
      await joinAndCheckInitialData(true);
      await joinAndCheckInitialData(false);
    });
    it('Includes active conversation areas in the initial join data', async () => {
      const town = await createTownForTesting(undefined, true);
      const player = mockPlayer(town.townID);
      await controller.joinTown(player.socket);
      const initialData = getLastEmittedEvent(player.socket, 'initialize');
      const conversationArea = createConversationForTesting({
        boundingBox: { x: 10, y: 10, width: 1, height: 1 },
        conversationID: initialData.interactables.find(eachInteractable =>
          isConversationArea(eachInteractable),
        )?.id,
      });
      await controller.createConversationArea(
        town.townID,
        extractSessionToken(player),
        conversationArea,
      );

      const player2 = mockPlayer(town.townID);
      await controller.joinTown(player2.socket);
      const initialData2 = getLastEmittedEvent(player2.socket, 'initialize');
      const createdArea = initialData2.interactables.find(
        eachInteractable => eachInteractable.id === conversationArea.id,
      ) as ConversationArea;
      expect(createdArea.topic).toEqual(conversationArea.topic);
      expect(initialData2.interactables.length).toEqual(initialData.interactables.length);
    });

    /** Checks the NPC data sent to players when they join a town. */
    describe('NPC initialization data', () => {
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

      /** Checks that joining players receive changes made before they joined. */
      it('Includes the latest NPC data in the initial join data', async () => {
        const townData = await createTownForTesting(undefined, false, {
          name: 'Owner Guide',
          appearance: 'cozy-guide-male',
          personality: 'calm-mentor',
        });
        const town = TownsStore.getInstance().getTownByID(townData.townID);
        assert(town);

        town.stopNpcPatrol();
        town.updateNpcMovement(npcData.location, npcData.state);

        const location: NpcModel['location'] = {
          x: 300,
          y: 250,
          rotation: 'left',
          moving: false,
        };

        town.updateNpcMovement(location, 'facing-player');

        const player = mockPlayer(town.townID);
        await controller.joinTown(player.socket);

        const initialData = getLastEmittedEvent(player.socket, 'initialize');

        expect(initialData.npc).toEqual({
          ...npcData,
          location,
          state: 'facing-player',
          name: 'Owner Guide',
          appearance: 'cozy-guide-male',
          personality: 'calm-mentor',
        });
      });

      /** Checks that joining players receive the guide initialized during town creation. */
      it('Includes the automatically initialized default guide', async () => {
        const townData = await createTownForTesting();
        const player = mockPlayer(townData.townID);

        await controller.joinTown(player.socket);

        const initialData = getLastEmittedEvent(player.socket, 'initialize');

        expect(initialData.npc).toMatchObject({ id: 'town-guide', ...defaultNpcConfig });
        expect(initialData.currentPlayers[0].id).toEqual(initialData.userID);
        expect(player.socket.disconnect).not.toHaveBeenCalled();
      });

      /** Checks that joining players receive only their own town's NPC data. */
      it('Keeps NPC join data separate between towns', async () => {
        const firstTownData = await createTownForTesting();
        const secondTownData = await createTownForTesting(undefined, false, {
          name: 'Second Guide',
          appearance: 'tech-friend-male',
          personality: 'witty-sidekick',
        });

        const firstTown = TownsStore.getInstance().getTownByID(firstTownData.townID);
        const secondTown = TownsStore.getInstance().getTownByID(secondTownData.townID);
        assert(firstTown);
        assert(secondTown);

        const secondNpcData: NpcModel = {
          ...npcData,
          id: 'town-guide',
          name: 'Second Guide',
          appearance: 'tech-friend-male',
          personality: 'witty-sidekick',
          location: { ...npcData.location, x: 400 },
        };

        firstTown.stopNpcPatrol();
        firstTown.updateNpcMovement(npcData.location, npcData.state);
        secondTown.stopNpcPatrol();
        secondTown.updateNpcMovement(secondNpcData.location, secondNpcData.state);

        const firstPlayer = mockPlayer(firstTown.townID);
        const secondPlayer = mockPlayer(secondTown.townID);

        await controller.joinTown(firstPlayer.socket);
        await controller.joinTown(secondPlayer.socket);

        expect(getLastEmittedEvent(firstPlayer.socket, 'initialize').npc).toEqual(npcData);
        expect(getLastEmittedEvent(secondPlayer.socket, 'initialize').npc).toEqual(secondNpcData);
      });

      /** Checks that only NpcModel fields are included in the join data. */
      it('Only includes NpcModel fields in the initial join data', async () => {
        const townData = await createTownForTesting();
        const town = TownsStore.getInstance().getTownByID(townData.townID);
        assert(town);

        const modelWithExtraData = {
          ...npcData,
          extraField: 'Unexpected extra value',
        };

        town.stopNpcPatrol();
        town.updateNpcMovement(modelWithExtraData.location, modelWithExtraData.state);

        const player = mockPlayer(town.townID);
        await controller.joinTown(player.socket);

        const initialData = getLastEmittedEvent(player.socket, 'initialize');

        expect(initialData.npc).toEqual(npcData);
        expect(initialData.npc).not.toHaveProperty('extraField');
      });
    });
  });
  describe('Interactables', () => {
    let testingTown: TestTownData;
    let player: MockedPlayer;
    let sessionToken: string;
    let interactables: Interactable[];
    beforeEach(async () => {
      testingTown = await createTownForTesting(undefined, true);
      player = mockPlayer(testingTown.townID);
      await controller.joinTown(player.socket);
      const initialData = getLastEmittedEvent(player.socket, 'initialize');
      sessionToken = initialData.sessionToken;
      interactables = initialData.interactables;
    });

    describe('Create Conversation Area', () => {
      it('Executes without error when creating a new conversation', async () => {
        await controller.createConversationArea(
          testingTown.townID,
          sessionToken,
          createConversationForTesting({
            conversationID: interactables.find(isConversationArea)?.id,
          }),
        );
      });
      it('Returns an error message if the town ID is invalid', async () => {
        await expect(
          controller.createConversationArea(nanoid(), sessionToken, createConversationForTesting()),
        ).rejects.toThrow();
      });
      it('Checks for a valid session token before creating a conversation area', async () => {
        const conversationArea = createConversationForTesting();
        const invalidSessionToken = nanoid();

        await expect(
          controller.createConversationArea(
            testingTown.townID,
            invalidSessionToken,
            conversationArea,
          ),
        ).rejects.toThrow();
      });
      it('Returns an error message if addConversation returns false', async () => {
        const conversationArea = createConversationForTesting();
        await expect(
          controller.createConversationArea(testingTown.townID, sessionToken, conversationArea),
        ).rejects.toThrow();
      });
    });

    describe('[T1] Create Viewing Area', () => {
      it('Executes without error when creating a new viewing area', async () => {
        const viewingArea = interactables.find(isViewingArea) as ViewingArea;
        if (!viewingArea) {
          fail('Expected at least one viewing area to be returned in the initial join data');
        } else {
          const newViewingArea: ViewingArea = {
            elapsedTimeSec: 100,
            id: viewingArea.id,
            video: nanoid(),
            isPlaying: true,
            occupants: [],
            type: 'ViewingArea',
          };
          await controller.createViewingArea(testingTown.townID, sessionToken, newViewingArea);
          // Check to see that the viewing area was successfully updated
          const townEmitter = getBroadcastEmitterForTownID(testingTown.townID);
          const updateMessage = getLastEmittedEvent(townEmitter, 'interactableUpdate');
          if (isViewingArea(updateMessage)) {
            expect(updateMessage).toEqual(newViewingArea);
          } else {
            fail('Expected an interactableUpdate to be dispatched with the new viewing area');
          }
        }
      });
      it('Returns an error message if the town ID is invalid', async () => {
        const viewingArea = interactables.find(isViewingArea) as ViewingArea;
        const newViewingArea: ViewingArea = {
          elapsedTimeSec: 100,
          id: viewingArea.id,
          video: nanoid(),
          isPlaying: true,
          occupants: [],
          type: 'ViewingArea',
        };
        await expect(
          controller.createViewingArea(nanoid(), sessionToken, newViewingArea),
        ).rejects.toThrow();
      });
      it('Checks for a valid session token before creating a viewing area', async () => {
        const invalidSessionToken = nanoid();
        const viewingArea = interactables.find(isViewingArea) as ViewingArea;
        const newViewingArea: ViewingArea = {
          elapsedTimeSec: 100,
          id: viewingArea.id,
          video: nanoid(),
          isPlaying: true,
          occupants: [],
          type: 'ViewingArea',
        };
        await expect(
          controller.createViewingArea(testingTown.townID, invalidSessionToken, newViewingArea),
        ).rejects.toThrow();
      });
      it('Returns an error message if addViewingArea returns false', async () => {
        const viewingArea = interactables.find(isViewingArea) as ViewingArea;
        viewingArea.id = nanoid();
        await expect(
          controller.createViewingArea(testingTown.townID, sessionToken, viewingArea),
        ).rejects.toThrow();
      });
    });
  });
});
