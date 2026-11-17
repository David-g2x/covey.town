import { mock } from 'jest-mock-extended';
import Player from '../../lib/Player';
import { createPlayerForTesting } from '../../TestUtils';
import { BoundingBox, InteractableID, TownEmitter } from '../../types/CoveyTownSocket';
import ConversationArea from '../ConversationArea';
import { ConversationChatBufferView } from '../ConversationChatBuffer';
import ConnectFourGameArea from '../games/ConnectFourGameArea';
import InteractableArea from '../InteractableArea';
import ViewingArea from '../ViewingArea';
import listActiveConversationAreas from './ConversationAreaList';
import NpcAreaConfig from './NpcAreaConfig';

const areaBox: BoundingBox = { x: 0, y: 0, width: 100, height: 100 };

describe('listActiveConversationAreas', () => {
  const townEmitter = mock<TownEmitter>();
  let interactables: InteractableArea[];
  /** Live chat sessions by area: when the topic was set, and how many messages there are */
  let sessions: Map<InteractableID, { topicSetAt: number; messageCount: number }>;

  const conversationChatBuffer: ConversationChatBufferView = {
    sessionVersion: areaID => sessions.get(areaID)?.topicSetAt,
    hasSession: areaID => sessions.has(areaID),
    getWindow: () => undefined,
    topicSetAt: areaID => sessions.get(areaID)?.topicSetAt,
    messageCount: areaID => sessions.get(areaID)?.messageCount ?? 0,
  };

  /** 'guide' serves the Foyer and the Basement; 'attic-guide' serves only the Attic */
  const npcAreaConfig = new NpcAreaConfig({
    mapFile: 'maps/test.json',
    zones: [
      { name: 'Foyer', areas: ['Table 1', 'Table 2', 'TV'] },
      { name: 'Basement', areas: ['Basement Table', 'Connect Four 1', 'Broken Game'] },
      { name: 'Attic', areas: ['Attic Table'] },
    ],
    npcs: [
      { id: 'guide', spawnZone: 'Basement', servesZones: ['Foyer', 'Basement'] },
      { id: 'attic-guide', spawnZone: 'Attic', servesZones: ['Attic'] },
    ],
    excludedAreas: ['Broken Game'],
  });

  function list(npcID = 'guide') {
    return listActiveConversationAreas(
      { interactables, npcAreaConfig, conversationChatBuffer },
      npcID,
    );
  }

  /**
   * Adds a conversation area with a topic, `occupantCount` players and a live chat session
   * @returns the players in the area
   */
  function startConversation(
    id: string,
    topic: string,
    occupantCount: number,
    session = { topicSetAt: 1000, messageCount: 0 },
  ): Player[] {
    const area = new ConversationArea({ id, topic, occupants: [] }, areaBox, townEmitter);
    const occupants = Array.from({ length: occupantCount }, () => createPlayerForTesting());
    occupants.forEach(occupant => area.add(occupant));
    interactables.push(area);
    sessions.set(id, session);
    return occupants;
  }

  beforeEach(() => {
    interactables = [];
    sessions = new Map();
  });

  it('Returns an empty list when the town has no areas', () => {
    expect(list()).toEqual([]);
  });
  it('Describes an active conversation with its topic, players and chat session', () => {
    const [taylor, morgan] = startConversation('Table 1', 'Favorite movies', 2, {
      topicSetAt: 1730000000000,
      messageCount: 7,
    });
    expect(list()).toEqual([
      {
        interactableID: 'Table 1',
        areaName: 'Table 1',
        topic: 'Favorite movies',
        occupantCount: 2,
        playerNames: [taylor.userName, morgan.userName],
        topicSetAt: 1730000000000,
        messageCount: 7,
      },
    ]);
  });
  it('Lists a conversation in which nothing has been said yet', () => {
    startConversation('Table 1', 'Favorite movies', 1);
    expect(list()).toEqual([
      expect.objectContaining({ topic: 'Favorite movies', messageCount: 0 }),
    ]);
  });

  describe('areas that are left out', () => {
    it('Leaves out a conversation area with no topic', () => {
      const area = new ConversationArea({ id: 'Table 1', occupants: [] }, areaBox, townEmitter);
      area.add(createPlayerForTesting());
      interactables.push(area);
      sessions.set('Table 1', { topicSetAt: 1000, messageCount: 0 });
      expect(list()).toEqual([]);
    });
    it('Leaves out a conversation area with a topic but nobody in it', () => {
      startConversation('Table 1', 'Favorite movies', 0);
      expect(list()).toEqual([]);
    });
    it('Leaves out a conversation area with no live chat session', () => {
      startConversation('Table 1', 'Favorite movies', 2);
      sessions.delete('Table 1');
      expect(list()).toEqual([]);
    });
    it('Leaves out areas that are not conversation areas', () => {
      const tv = new ViewingArea(
        { id: 'TV', occupants: [], isPlaying: true, elapsedTimeSec: 0, video: 'https://x.test/v' },
        areaBox,
        townEmitter,
      );
      tv.add(createPlayerForTesting());
      const game = new ConnectFourGameArea('Connect Four 1', areaBox, townEmitter);
      game.add(createPlayerForTesting());
      interactables.push(tv, game);
      sessions.set('TV', { topicSetAt: 1000, messageCount: 3 });
      sessions.set('Connect Four 1', { topicSetAt: 1000, messageCount: 3 });
      expect(list()).toEqual([]);
    });
    it('Leaves out an area the config excludes', () => {
      startConversation('Broken Game', 'Not really a game', 2);
      expect(list()).toEqual([]);
    });
    it('Leaves out an area in a zone the guide does not serve', () => {
      startConversation('Attic Table', 'Secrets', 2);
      expect(list()).toEqual([]);
    });
    it('Leaves out an area the config does not know', () => {
      startConversation('Unknown Table', 'Hello', 2);
      expect(list()).toEqual([]);
    });
  });

  describe('the guide', () => {
    it('Lists only the areas served by the guide that was asked', () => {
      startConversation('Table 1', 'Downstairs', 1);
      startConversation('Attic Table', 'Upstairs', 1);
      expect(list('guide').map(conversation => conversation.areaName)).toEqual(['Table 1']);
      expect(list('attic-guide').map(conversation => conversation.areaName)).toEqual([
        'Attic Table',
      ]);
    });
    it('Throws for a guide the town does not have', () => {
      expect(() => list('nobody')).toThrowError(/Unknown NPC "nobody"/);
    });
  });

  describe('order', () => {
    it('Puts the conversation with the most occupants first', () => {
      startConversation('Table 1', 'Quiet', 1);
      startConversation('Basement Table', 'Busy', 3);
      startConversation('Table 2', 'Middle', 2);
      expect(list().map(conversation => conversation.areaName)).toEqual([
        'Basement Table',
        'Table 2',
        'Table 1',
      ]);
    });
    it('Orders conversations with the same number of occupants by area name', () => {
      startConversation('Table 2', 'Second', 1);
      startConversation('Basement Table', 'First', 1);
      startConversation('Table 1', 'Third', 1);
      expect(list().map(conversation => conversation.areaName)).toEqual([
        'Basement Table',
        'Table 1',
        'Table 2',
      ]);
    });
  });
});
