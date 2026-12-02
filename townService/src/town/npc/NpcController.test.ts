import { mockDeep } from 'jest-mock-extended';
import { nanoid } from 'nanoid';
import InvalidParametersError from '../../lib/InvalidParametersError';
import Player from '../../lib/Player';
import TownsStore from '../../lib/TownsStore';
import { ChatMessage, StreamReply } from '../../llm/ClaudeClient';
import { FALLBACK_MESSAGE } from '../../llm/LLMRouter';
import { TOWN_QUIET_MESSAGE } from '../../llm/RecommendationService';
import { extractSessionToken, mockPlayer } from '../../TestUtils';
import { TownEmitter } from '../../types/CoveyTownSocket';
import ConversationArea from '../ConversationArea';
import Town from '../Town';
import { TownsController } from '../TownsController';
import { TOWN_GUIDE_NPC_ID } from './NpcAreaConfig';
import { MAX_NPC_TURNS, TURN_LIMIT_MESSAGE } from './NpcTurnLimiter';
import { NpcController } from './NpcController';

const REPLY = 'Foyer Table 1 in the Foyer is talking about music right now!';

describe('NpcController', () => {
  let controller: NpcController;
  let town: Town;
  let sessionToken: string;
  let player: Player;
  let calls: { system: string; messages: ChatMessage[] }[];

  const streamReply: StreamReply = async function* fakeReply(system, messages) {
    calls.push({ system, messages });
    yield REPLY;
  };

  /** Joins a new player to the town, returning their session token */
  async function joinTown(townID: string): Promise<string> {
    const joining = mockPlayer(townID);
    await new TownsController().joinTown(joining.socket);
    return extractSessionToken(joining);
  }

  beforeAll(() => {
    // Set the twilio tokens to dummy values so that the unit tests can run
    process.env.TWILIO_API_AUTH_TOKEN = 'testing';
    process.env.TWILIO_ACCOUNT_SID = 'ACtesting';
    process.env.TWILIO_API_KEY_SID = 'testing';
    process.env.TWILIO_API_KEY_SECRET = 'testing';
  });

  beforeEach(async () => {
    calls = [];
    TownsStore.initializeTownsStore(() => mockDeep<TownEmitter>());
    town = await TownsStore.getInstance().createTown(`Town ${nanoid()}`, false, undefined, {
      name: 'Pixel',
    });
    sessionToken = await joinTown(town.townID);
    player = town.getPlayerBySessionToken(sessionToken) as Player;
    controller = new NpcController(streamReply);
  });

  describe('recommendActivity', () => {
    function startMusicConversation() {
      const table = town.getInteractable('Foyer Table 1') as ConversationArea;
      table.topic = 'Music';
      table.add(player);
    }

    it('Rejects a town that does not exist', async () => {
      await expect(
        controller.recommendActivity(nanoid(), TOWN_GUIDE_NPC_ID, sessionToken, {}),
      ).rejects.toThrowError(InvalidParametersError);
    });
    it('Rejects a session token that is not valid', async () => {
      await expect(
        controller.recommendActivity(town.townID, TOWN_GUIDE_NPC_ID, nanoid(), {}),
      ).rejects.toThrowError(InvalidParametersError);
    });
    it('Rejects the session token of a player in another town', async () => {
      const otherTown = await TownsStore.getInstance().createTown(`Town ${nanoid()}`, false);
      const otherToken = await joinTown(otherTown.townID);
      await expect(
        controller.recommendActivity(town.townID, TOWN_GUIDE_NPC_ID, otherToken, {}),
      ).rejects.toThrowError(InvalidParametersError);
    });
    it('Rejects an NPC the town does not have', async () => {
      await expect(
        controller.recommendActivity(town.townID, 'someone-else', sessionToken, {}),
      ).rejects.toThrowError(InvalidParametersError);
    });
    it('Does not call the LLM for a rejected request', async () => {
      startMusicConversation();
      await expect(
        controller.recommendActivity(town.townID, TOWN_GUIDE_NPC_ID, nanoid(), {}),
      ).rejects.toThrowError(InvalidParametersError);
      expect(calls).toHaveLength(0);
    });
    it('Says the town is quiet when nothing is happening', async () => {
      expect(
        await controller.recommendActivity(town.townID, TOWN_GUIDE_NPC_ID, sessionToken, {
          interests: 'music',
        }),
      ).toEqual({ status: 'town_quiet', text: TOWN_QUIET_MESSAGE });
    });
    it("Recommends a live activity in the town, worded by the town's guide", async () => {
      startMusicConversation();
      const response = await controller.recommendActivity(
        town.townID,
        TOWN_GUIDE_NPC_ID,
        sessionToken,
        { interests: 'I like music' },
      );
      expect(response).toEqual({
        status: 'ok',
        text: REPLY,
        activity: expect.objectContaining({
          interactableID: 'Foyer Table 1',
          kind: 'conversation',
          description: 'Music',
          playerNames: [player.userName],
          location: expect.objectContaining({ zone: 'Foyer' }),
        }),
      });
      expect(calls).toHaveLength(1);
      expect(calls[0].system).toContain('"Pixel"');
      expect(calls[0].messages).toEqual([{ role: 'user', content: 'I like music' }]);
    });
    describe('turn cap', () => {
      const ask = () =>
        controller.recommendActivity(town.townID, TOWN_GUIDE_NPC_ID, sessionToken, {
          interests: 'music',
        });

      it(`Answers ${MAX_NPC_TURNS} requests, then says the conversation is over`, async () => {
        startMusicConversation();
        for (let i = 0; i < MAX_NPC_TURNS; i++) {
          // eslint-disable-next-line no-await-in-loop
          expect((await ask()).status).toBe('ok');
        }
        expect(await ask()).toEqual({ status: 'turn_limit', text: TURN_LIMIT_MESSAGE });
        expect(calls).toHaveLength(MAX_NPC_TURNS);
      });

      it('Shares the count with free chat', async () => {
        for (let i = 0; i < MAX_NPC_TURNS - 1; i++) {
          town.takeNpcTurn(player.id);
        }
        expect((await ask()).status).toBe('town_quiet');
        expect((await ask()).status).toBe('turn_limit');
      });

      it('Gives the turn back when the guide is unavailable', async () => {
        startMusicConversation();
        // eslint-disable-next-line require-yield
        controller = new NpcController(async function* failing() {
          throw new Error('Claude is down');
        });
        jest.spyOn(console, 'error').mockImplementation(() => {});
        expect(await ask()).toEqual({ status: 'llm_unavailable', text: FALLBACK_MESSAGE });
        expect(town.npcTurnsUsed(player.id)).toBe(0);
      });

      it('Does not take a turn for a rejected request', async () => {
        await expect(
          controller.recommendActivity(town.townID, 'not-an-npc', sessionToken, {}),
        ).rejects.toThrow(InvalidParametersError);
        expect(town.npcTurnsUsed(player.id)).toBe(0);
      });
    });
  });
});
