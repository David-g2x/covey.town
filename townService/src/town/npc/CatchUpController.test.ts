import { mockDeep } from 'jest-mock-extended';
import { nanoid } from 'nanoid';
import InvalidParametersError from '../../lib/InvalidParametersError';
import Player from '../../lib/Player';
import TownsStore from '../../lib/TownsStore';
import { extractSessionToken, MockedPlayer, mockPlayer } from '../../TestUtils';
import { TownEmitter } from '../../types/CoveyTownSocket';
import Town from '../Town';
import { TownsController } from '../TownsController';
import { CatchUpController } from './CatchUpController';
import { TOWN_GUIDE_NPC_ID } from './NpcAreaConfig';

const TOPIC_SET_AT = 1730000000000;

describe('CatchUpController', () => {
  let controller: CatchUpController;
  let town: Town;
  let clock: number;
  let joined: MockedPlayer;
  let sessionToken: string;
  let player: Player;

  /** Joins a new player to a town */
  async function joinTown(townToJoin: Town): Promise<MockedPlayer> {
    const joining = mockPlayer(townToJoin.townID);
    await new TownsController().joinTown(joining.socket);
    return joining;
  }

  /** Walks the player to the middle of the area, then sets the area's topic */
  function startConversation(areaID: string, topic: string, walker = joined): boolean {
    const { x, y, width, height } = town.getInteractable(areaID).boundingBox;
    walker.moveTo(x + width / 2, y + height / 2);
    return town.addConversationArea({ id: areaID, topic, occupants: [], type: 'ConversationArea' });
  }

  beforeAll(() => {
    // Set the twilio tokens to dummy values so that the unit tests can run
    process.env.TWILIO_API_AUTH_TOKEN = 'testing';
    process.env.TWILIO_ACCOUNT_SID = 'ACtesting';
    process.env.TWILIO_API_KEY_SID = 'testing';
    process.env.TWILIO_API_KEY_SECRET = 'testing';
  });

  beforeEach(async () => {
    clock = TOPIC_SET_AT;
    jest.spyOn(Date, 'now').mockImplementation(() => clock);
    TownsStore.initializeTownsStore(() => mockDeep<TownEmitter>());
    // The default map is the real one, so the town gets the real area config
    town = await TownsStore.getInstance().createTown(`Town ${nanoid()}`, false);
    joined = await joinTown(town);
    sessionToken = extractSessionToken(joined);
    player = town.getPlayerBySessionToken(sessionToken) as Player;
    controller = new CatchUpController();
  });
  afterEach(() => {
    jest.restoreAllMocks();
  });

  describe('listConversationAreas', () => {
    it('Rejects a town that does not exist', async () => {
      await expect(
        controller.listConversationAreas(nanoid(), TOWN_GUIDE_NPC_ID, sessionToken),
      ).rejects.toThrowError(InvalidParametersError);
    });
    it('Rejects a session token that is not valid', async () => {
      await expect(
        controller.listConversationAreas(town.townID, TOWN_GUIDE_NPC_ID, nanoid()),
      ).rejects.toThrowError(InvalidParametersError);
    });
    it('Rejects the session token of a player in another town', async () => {
      const otherTown = await TownsStore.getInstance().createTown(`Town ${nanoid()}`, false);
      const otherToken = extractSessionToken(await joinTown(otherTown));
      await expect(
        controller.listConversationAreas(town.townID, TOWN_GUIDE_NPC_ID, otherToken),
      ).rejects.toThrowError(InvalidParametersError);
    });
    it('Rejects an NPC the town does not have', async () => {
      await expect(
        controller.listConversationAreas(town.townID, 'someone-else', sessionToken),
      ).rejects.toThrowError(InvalidParametersError);
    });
    it('Returns an empty list when no conversation is active', async () => {
      expect(
        await controller.listConversationAreas(town.townID, TOWN_GUIDE_NPC_ID, sessionToken),
      ).toEqual([]);
    });
    it('Lists a conversation once its topic is set, with its chat session', async () => {
      expect(startConversation('Foyer Table 1', 'Favorite movies')).toBe(true);
      clock += 5000;
      ['Hi all', 'Seen any good films?'].forEach(body =>
        town.captureStampedMessage('Foyer Table 1', {
          author: player.userName,
          playerID: player.id,
          body,
          timestamp: clock,
        }),
      );
      expect(
        await controller.listConversationAreas(town.townID, TOWN_GUIDE_NPC_ID, sessionToken),
      ).toEqual([
        {
          interactableID: 'Foyer Table 1',
          areaName: 'Foyer Table 1',
          topic: 'Favorite movies',
          occupantCount: 1,
          playerNames: [player.userName],
          topicSetAt: TOPIC_SET_AT,
          messageCount: 2,
        },
      ]);
    });
    it('Lists conversations anywhere in the town to a player who is in none of them', async () => {
      startConversation('Foyer Table 1', 'Upstairs');
      const outsider = await joinTown(town);
      const listed = await controller.listConversationAreas(
        town.townID,
        TOWN_GUIDE_NPC_ID,
        extractSessionToken(outsider),
      );
      expect(listed.map(conversation => conversation.topic)).toEqual(['Upstairs']);
    });
    it('No longer lists a conversation after its last player leaves', async () => {
      startConversation('Foyer Table 1', 'Favorite movies');
      joined.moveTo(0, 0);
      expect(
        await controller.listConversationAreas(town.townID, TOWN_GUIDE_NPC_ID, sessionToken),
      ).toEqual([]);
    });
    it("Does not list 'Tic Tac Toe 2', which the map wrongly makes a conversation area", async () => {
      expect(startConversation('Tic Tac Toe 2', 'Not really a game')).toBe(true);
      expect(
        await controller.listConversationAreas(town.townID, TOWN_GUIDE_NPC_ID, sessionToken),
      ).toEqual([]);
    });
  });
});
