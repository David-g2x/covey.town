import Player from '../../lib/Player';
import {
  ActivitySummary,
  BoundingBox,
  GameKind,
  GameState,
  InteractableType,
  TownActivitySnapshot,
  XY,
} from '../../types/CoveyTownSocket';
import ConversationArea from '../ConversationArea';
import GameArea from '../games/GameArea';
import Game from '../games/Game';
import InteractableArea from '../InteractableArea';
import ViewingArea from '../ViewingArea';
import NpcAreaConfig, { TOWN_GUIDE_NPC_ID } from './NpcAreaConfig';

/** The parts of a `Town` a snapshot is built from */
export interface ActivitySnapshotSource {
  townID: string;
  players: Player[];
  interactables: InteractableArea[];
  npcAreaConfig: NpcAreaConfig;
}

/** A game can be joined while it has fewer players than this */
const GAME_SEATS = 2;

const gameKinds: Partial<Record<InteractableType, GameKind>> = {
  TicTacToeArea: 'TicTacToe',
  ConnectFourArea: 'ConnectFour',
};

type AnyGameArea = GameArea<Game<GameState, unknown>>;

function centerOf({ x, y, width, height }: BoundingBox): XY {
  return { x: x + width / 2, y: y + height / 2 };
}

function userNamesOf(players: Player[]): string[] {
  return players.map(player => player.userName);
}

/**
 * The part of an `ActivitySummary` that depends on the kind of area, or undefined if the area
 * has nothing going on. See "Inclusion rules" in docs/npc-backend-design.md.
 */
function describeArea(
  area: InteractableArea,
): Omit<ActivitySummary, 'interactableID' | 'areaName' | 'occupantCount' | 'location'> | undefined {
  if (area instanceof GameArea) {
    const { game } = area as AnyGameArea;
    const gameKind = gameKinds[area.toModel().type];
    if (!game || !gameKind) {
      return undefined;
    }
    const { state, players: playerIDs } = game.toModel();
    // A game keeps existing after its players leave, so its status alone does not make it live
    if (state.status === 'OVER' || playerIDs.length === 0) {
      return undefined;
    }
    // Occupants also include spectators, so only the people actually playing are named
    const players = area.occupants.filter(occupant => playerIDs.includes(occupant.id));
    return {
      kind: 'game',
      playerNames: userNamesOf(players),
      gameKind,
      gameStatus: state.status,
      hasOpenSeat: playerIDs.length < GAME_SEATS,
    };
  }
  if (area.occupants.length === 0) {
    return undefined;
  }
  if (area instanceof ConversationArea && area.topic) {
    return {
      kind: 'conversation',
      description: area.topic,
      playerNames: userNamesOf(area.occupants),
    };
  }
  if (area instanceof ViewingArea && area.video) {
    return { kind: 'video', description: area.video, playerNames: userNamesOf(area.occupants) };
  }
  return undefined;
}

/**
 * Builds a snapshot of every live activity the town guide may recommend.
 *
 * An area is included only if it is active (see `describeArea`) and the guide serves it, which
 * also leaves out the areas the town's config excludes. Activities are sorted by occupant count,
 * highest first, so `activities[0]` is the most popular; ties are ordered by area name so that
 * the order does not depend on the order of the tilemap.
 *
 * @param source the town to describe
 * @param now when the snapshot is taken, in epoch milliseconds
 */
export default function buildActivitySnapshot(
  source: ActivitySnapshotSource,
  now: number = Date.now(),
): TownActivitySnapshot {
  const servedAreas = new Set(source.npcAreaConfig.areasServedBy(TOWN_GUIDE_NPC_ID));
  const activities: ActivitySummary[] = [];
  source.interactables.forEach(area => {
    const zone = source.npcAreaConfig.zoneForArea(area.id);
    if (!servedAreas.has(area.id) || zone === undefined) {
      return;
    }
    const description = describeArea(area);
    if (description) {
      activities.push({
        interactableID: area.id,
        areaName: area.id,
        occupantCount: area.occupants.length,
        location: { zone, center: centerOf(area.boundingBox) },
        ...description,
      });
    }
  });
  activities.sort(
    (a, b) => b.occupantCount - a.occupantCount || a.areaName.localeCompare(b.areaName),
  );
  return {
    townID: source.townID,
    generatedAt: new Date(now).toISOString(),
    totalPlayers: source.players.length,
    activities,
  };
}
