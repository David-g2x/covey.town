import { ITiledMap } from '@jonbell/tiled-map-type-guard';
import * as fs from 'fs';
import { mock } from 'jest-mock-extended';
import { nanoid } from 'nanoid';
import Player from '../../lib/Player';
import { createPlayerForTesting } from '../../TestUtils';
import { BoundingBox, TownEmitter } from '../../types/CoveyTownSocket';
import ConversationArea from '../ConversationArea';
import ConnectFourGameArea from '../games/ConnectFourGameArea';
import TicTacToeGameArea from '../games/TicTacToeGameArea';
import InteractableArea from '../InteractableArea';
import Town from '../Town';
import ViewingArea from '../ViewingArea';
import buildActivitySnapshot from './ActivitySnapshot';
import NpcAreaConfig, { TOWN_GUIDE_NPC_ID } from './NpcAreaConfig';

const areaBox: BoundingBox = { x: 100, y: 200, width: 60, height: 40 };
const REAL_MAP_FILE = '../frontend/public/assets/tilemaps/indoors.json';

describe('buildActivitySnapshot', () => {
  const townEmitter = mock<TownEmitter>();
  let table: ConversationArea;
  let secondTable: ConversationArea;
  let brokenGame: ConversationArea;
  let tv: ViewingArea;
  let connectFour: ConnectFourGameArea;
  let ticTacToe: TicTacToeGameArea;
  let attic: ConversationArea;
  let interactables: InteractableArea[];
  let players: Player[];

  /** Foyer and Basement are served by the guide; Attic is not, and 'Broken Game' is excluded */
  const npcAreaConfig = new NpcAreaConfig({
    mapFile: 'maps/test.json',
    zones: [
      { name: 'Foyer', areas: ['Table 1', 'Table 2', 'TV'] },
      { name: 'Basement', areas: ['Connect Four 1', 'Tic Tac Toe 1', 'Broken Game'] },
      { name: 'Attic', areas: ['Attic Table'] },
    ],
    npcs: [{ id: TOWN_GUIDE_NPC_ID, spawnZone: 'Basement', servesZones: ['Foyer', 'Basement'] }],
    excludedAreas: ['Broken Game'],
  });

  function snapshot(now?: number) {
    return buildActivitySnapshot({ townID: 'town-1', players, interactables, npcAreaConfig }, now);
  }

  function newPlayers(count: number): Player[] {
    const created = Array.from({ length: count }, () => createPlayerForTesting());
    players.push(...created);
    return created;
  }

  /** Puts `count` new players in the area */
  function occupy(area: InteractableArea, count: number): Player[] {
    const created = newPlayers(count);
    created.forEach(player => area.add(player));
    return created;
  }

  /** Puts `count` new players in the game area and has them join its game */
  function joinGame(area: ConnectFourGameArea | TicTacToeGameArea, count: number): Player[] {
    const created = occupy(area, count);
    created.forEach(player => area.handleCommand({ type: 'JoinGame' }, player));
    return created;
  }

  beforeEach(() => {
    players = [];
    table = new ConversationArea({ id: 'Table 1', occupants: [] }, areaBox, townEmitter);
    secondTable = new ConversationArea({ id: 'Table 2', occupants: [] }, areaBox, townEmitter);
    brokenGame = new ConversationArea({ id: 'Broken Game', occupants: [] }, areaBox, townEmitter);
    attic = new ConversationArea({ id: 'Attic Table', occupants: [] }, areaBox, townEmitter);
    tv = new ViewingArea(
      { id: 'TV', occupants: [], isPlaying: false, elapsedTimeSec: 0 },
      areaBox,
      townEmitter,
    );
    connectFour = new ConnectFourGameArea('Connect Four 1', areaBox, townEmitter);
    ticTacToe = new TicTacToeGameArea('Tic Tac Toe 1', areaBox, townEmitter);
    interactables = [table, secondTable, brokenGame, attic, tv, connectFour, ticTacToe];
  });

  describe('the town', () => {
    it('Reports the town, the time and the number of players', () => {
      newPlayers(3);
      expect(snapshot(Date.UTC(2026, 10, 9, 12, 0, 0))).toEqual({
        townID: 'town-1',
        generatedAt: '2026-11-09T12:00:00.000Z',
        totalPlayers: 3,
        activities: [],
      });
    });
    it('Has no activities when no area is in use', () => {
      expect(snapshot().activities).toEqual([]);
    });
  });

  describe('conversation areas', () => {
    it('Includes one that has a topic and occupants', () => {
      table.topic = 'Favorite movies';
      const [alex, sam] = occupy(table, 2);
      expect(snapshot().activities).toEqual([
        {
          interactableID: 'Table 1',
          areaName: 'Table 1',
          kind: 'conversation',
          description: 'Favorite movies',
          occupantCount: 2,
          playerNames: [alex.userName, sam.userName],
          location: { zone: 'Foyer', center: { x: 130, y: 220 } },
        },
      ]);
    });
    it('Leaves out one with occupants but no topic', () => {
      occupy(table, 1);
      expect(snapshot().activities).toEqual([]);
    });
    it('Leaves out one with a topic but no occupants', () => {
      table.topic = 'Favorite movies';
      expect(snapshot().activities).toEqual([]);
    });
  });

  describe('viewing areas', () => {
    it('Includes one that has a video and occupants', () => {
      tv.updateModel({
        id: 'TV',
        occupants: [],
        type: 'ViewingArea',
        video: 'https://example.com/video',
        isPlaying: true,
        elapsedTimeSec: 0,
      });
      const [viewer] = occupy(tv, 1);
      expect(snapshot().activities).toEqual([
        {
          interactableID: 'TV',
          areaName: 'TV',
          kind: 'video',
          description: 'https://example.com/video',
          occupantCount: 1,
          playerNames: [viewer.userName],
          location: { zone: 'Foyer', center: { x: 130, y: 220 } },
        },
      ]);
    });
    it('Leaves out one with occupants but no video', () => {
      occupy(tv, 1);
      expect(snapshot().activities).toEqual([]);
    });
  });

  describe('game areas', () => {
    it('Includes a game waiting for a second player, with an open seat', () => {
      const [red] = joinGame(connectFour, 1);
      expect(snapshot().activities).toEqual([
        {
          interactableID: 'Connect Four 1',
          areaName: 'Connect Four 1',
          kind: 'game',
          occupantCount: 1,
          playerNames: [red.userName],
          gameKind: 'ConnectFour',
          gameStatus: 'WAITING_FOR_PLAYERS',
          hasOpenSeat: true,
          location: { zone: 'Basement', center: { x: 130, y: 220 } },
        },
      ]);
    });
    it('Reports a full game as having no open seat', () => {
      joinGame(ticTacToe, 2);
      expect(snapshot().activities).toEqual([
        expect.objectContaining({ gameKind: 'TicTacToe', hasOpenSeat: false }),
      ]);
    });
    it('Counts spectators as occupants but names only the players', () => {
      const [red, yellow] = joinGame(connectFour, 2);
      occupy(connectFour, 1);
      expect(snapshot().activities).toEqual([
        expect.objectContaining({
          occupantCount: 3,
          playerNames: [red.userName, yellow.userName],
        }),
      ]);
    });
    it('Leaves out an area where nobody has started a game', () => {
      occupy(connectFour, 2);
      expect(snapshot().activities).toEqual([]);
    });
    it('Leaves out a game whose players have all left', () => {
      const [red] = joinGame(connectFour, 1);
      connectFour.remove(red);
      expect(connectFour.game).toBeDefined();
      expect(snapshot().activities).toEqual([]);
    });
    it('Leaves out a game that is over', () => {
      const [red, yellow] = joinGame(connectFour, 2);
      const gameID = connectFour.game?.id ?? '';
      connectFour.handleCommand({ type: 'StartGame', gameID }, red);
      connectFour.handleCommand({ type: 'StartGame', gameID }, yellow);
      expect(snapshot().activities).toHaveLength(1);
      connectFour.handleCommand({ type: 'LeaveGame', gameID }, yellow);
      expect(connectFour.game?.state.status).toBe('OVER');
      expect(snapshot().activities).toEqual([]);
    });
  });

  describe('areas the guide may not mention', () => {
    it('Leaves out an area the config excludes', () => {
      brokenGame.topic = 'Not really a game';
      occupy(brokenGame, 2);
      expect(snapshot().activities).toEqual([]);
    });
    it('Leaves out an area in a zone the guide does not serve', () => {
      attic.topic = 'Secrets';
      occupy(attic, 2);
      expect(snapshot().activities).toEqual([]);
    });
    it('Leaves out an area the config does not know', () => {
      const unknown = new ConversationArea(
        { id: 'Unknown', topic: 'Hello', occupants: [] },
        areaBox,
        townEmitter,
      );
      interactables.push(unknown);
      occupy(unknown, 1);
      expect(snapshot().activities).toEqual([]);
    });
  });

  describe('order', () => {
    it('Puts the activity with the most occupants first', () => {
      table.topic = 'Quiet';
      occupy(table, 1);
      joinGame(connectFour, 2);
      occupy(connectFour, 1);
      secondTable.topic = 'Busy';
      occupy(secondTable, 2);
      expect(snapshot().activities.map(activity => activity.areaName)).toEqual([
        'Connect Four 1',
        'Table 2',
        'Table 1',
      ]);
    });
    it('Orders activities with the same number of occupants by area name', () => {
      secondTable.topic = 'Second';
      occupy(secondTable, 1);
      joinGame(connectFour, 1);
      table.topic = 'First';
      occupy(table, 1);
      expect(snapshot().activities.map(activity => activity.areaName)).toEqual([
        'Connect Four 1',
        'Table 1',
        'Table 2',
      ]);
    });
  });

  describe('a town created from the real map', () => {
    let town: Town;
    beforeEach(() => {
      town = new Town(nanoid(), false, 'real-town', mock<TownEmitter>());
      const map = ITiledMap.parse(JSON.parse(fs.readFileSync(REAL_MAP_FILE, 'utf-8')));
      town.initializeFromMap(map, REAL_MAP_FILE);
    });

    function startConversation(areaID: string, topic: string): Player {
      const area = town.getInteractable(areaID) as ConversationArea;
      const player = createPlayerForTesting();
      area.topic = topic;
      area.add(player);
      return player;
    }

    it('Has no activities while the town is empty', () => {
      expect(buildActivitySnapshot(town)).toEqual(
        expect.objectContaining({ townID: 'real-town', totalPlayers: 0, activities: [] }),
      );
    });
    it("Gives each activity its zone from the town's area config", () => {
      startConversation('Foyer Table 1', 'Upstairs');
      startConversation('Basement Dining Table 1', 'Downstairs');
      expect(
        buildActivitySnapshot(town).activities.map(activity => [
          activity.areaName,
          activity.location.zone,
        ]),
      ).toEqual([
        ['Basement Dining Table 1', 'Basement'],
        ['Foyer Table 1', 'Foyer'],
      ]);
    });
    it("Includes 'Basement Dining Table 2' (formerly 'Tic Tac Toe 2') as a Basement conversation", () => {
      startConversation('Basement Dining Table 2', 'Lunch plans');
      expect(
        buildActivitySnapshot(town).activities.map(activity => [
          activity.areaName,
          activity.location.zone,
        ]),
      ).toEqual([['Basement Dining Table 2', 'Basement']]);
    });
  });
});
