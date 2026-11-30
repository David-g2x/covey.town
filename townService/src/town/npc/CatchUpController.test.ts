import { mockDeep } from 'jest-mock-extended';
import { nanoid } from 'nanoid';
import axios from 'axios';
import Express from 'express';
import { AddressInfo } from 'net';
import { RegisterRoutes } from '../../../generated/routes';
import errorHandler from '../../lib/errorHandler';
import * as claudeClient from '../../llm/ClaudeClient';
import InvalidParametersError from '../../lib/InvalidParametersError';
import Player from '../../lib/Player';
import TownsStore from '../../lib/TownsStore';
import { extractSessionToken, getEventListener, MockedPlayer, mockPlayer } from '../../TestUtils';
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
    town.disconnectAllPlayers();
    jest.restoreAllMocks();
  });

  describe('catchUp', () => {
    const body = { interactableID: 'Foyer Table 1' };
    it.each(['town', 'token', 'npc', 'other-town'])(
      'Rejects an invalid %s without calling Claude',
      async invalid => {
        const llm = jest.spyOn(claudeClient, 'streamClaudeReply');
        let token = sessionToken;
        if (invalid === 'other-town') {
          const otherTown = await TownsStore.getInstance().createTown('Other', false);
          token = extractSessionToken(await joinTown(otherTown));
          otherTown.disconnectAllPlayers();
        }
        await expect(
          controller.catchUp(
            invalid === 'town' ? 'missing' : town.townID,
            invalid === 'npc' ? 'missing' : TOWN_GUIDE_NPC_ID,
            invalid === 'token' ? 'bad-token' : token,
            body,
          ),
        ).rejects.toThrow(InvalidParametersError);
        expect(llm).not.toHaveBeenCalled();
      },
    );

    it('Authenticates outside-area requests, uses server-stamped chat, and shares cooldown across controllers', async () => {
      startConversation(body.interactableID, 'Demo');
      clock += 1000;
      // Exercise the real socket handler: client author/date fields must not be trusted.
      getEventListener(
        joined.socket,
        'chatMessage',
      )({
        interactableID: body.interactableID,
        author: 'Spoofed',
        body: 'Maybe a demo?',
        sid: 'fake',
        dateCreated: new Date(0),
      });
      const outsider = await joinTown(town);
      const outsiderToken = extractSessionToken(outsider);
      const llm = jest
        .spyOn(claudeClient, 'streamClaudeReply')
        .mockImplementation(async function* reply() {
          yield JSON.stringify({
            summary: `${player.userName} suggested a demo.`,
            bullets: [
              {
                kind: 'point',
                text: 'A demo was suggested.',
                raisedBy: [player.userName],
              },
            ],
          });
        });
      const response = await controller.catchUp(
        town.townID,
        TOWN_GUIDE_NPC_ID,
        outsiderToken,
        body,
      );
      expect(response).toMatchObject({ status: 'ok', windowStart: TOPIC_SET_AT, windowEnd: clock });
      const transcript = JSON.parse(llm.mock.calls[0][1][0].content);
      expect(transcript.messages).toEqual([{ author: player.userName, body: 'Maybe a demo?' }]);
      expect(
        await new CatchUpController().catchUp(town.townID, TOWN_GUIDE_NPC_ID, outsiderToken, body),
      ).toMatchObject({ status: 'rate_limited', retryAfterSec: 30, bullets: [] });
      expect(llm).toHaveBeenCalledTimes(1);
    });

    it('Serves the generated HTTP route and validates authentication and request structure', async () => {
      const app = Express();
      app.use(Express.json());
      RegisterRoutes(app);
      app.use(errorHandler);
      const server = app.listen(0, '127.0.0.1');
      await new Promise<void>(resolve => {
        server.once('listening', resolve);
      });
      const url = `http://127.0.0.1:${(server.address() as AddressInfo).port}/towns/${
        town.townID
      }/npcs/${TOWN_GUIDE_NPC_ID}/catchUp`;
      const llm = jest.spyOn(claudeClient, 'streamClaudeReply');
      try {
        const post = (data: unknown, token?: string) =>
          axios.post(url, data, {
            headers: token ? { 'X-Session-Token': token } : {},
            validateStatus: () => true,
          });
        expect((await post(body)).status).toBe(422);
        expect((await post(body, 'bad-token')).status).toBe(400);
        expect((await post({}, sessionToken)).status).toBe(422);
        expect((await post({ ...body, playerID: 'forged' }, sessionToken)).status).toBe(422);
        const response = await post(body, sessionToken);
        expect(response.status).toBe(200);
        expect(response.data).toEqual({
          status: 'no_active_area',
          interactableID: body.interactableID,
          bullets: [],
          retryAfterSec: 30,
        });
        expect(llm).not.toHaveBeenCalled();
        startConversation(body.interactableID, 'Demo');
        town.captureStampedMessage(body.interactableID, {
          author: player.userName,
          playerID: player.id,
          body: 'Maybe a demo?',
          timestamp: clock,
        });
        const outsider = await joinTown(town);
        llm.mockImplementation(async function* reply() {
          yield JSON.stringify({
            summary: `${player.userName} suggested a demo.`,
            bullets: [
              { kind: 'point', text: 'A demo was suggested.', raisedBy: [player.userName] },
            ],
          });
        });
        const success = await post(body, extractSessionToken(outsider));
        expect(success.status).toBe(200);
        expect(success.data).toMatchObject({
          status: 'ok',
          summary: `${player.userName} suggested a demo.`,
          windowStart: TOPIC_SET_AT,
        });
        expect(llm).toHaveBeenCalledTimes(1);
      } finally {
        await new Promise<void>((resolve, reject) => {
          server.close(error => (error ? reject(error) : resolve()));
        });
      }
    });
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
    it("Lists 'Basement Dining Table 2' (formerly 'Tic Tac Toe 2') for catch-up", async () => {
      expect(startConversation('Basement Dining Table 2', 'Lunch plans')).toBe(true);
      expect(
        await controller.listConversationAreas(town.townID, TOWN_GUIDE_NPC_ID, sessionToken),
      ).toEqual([
        expect.objectContaining({
          interactableID: 'Basement Dining Table 2',
          topic: 'Lunch plans',
        }),
      ]);
    });
  });
});
