import type { AreaConfigFile } from './NpcAreaConfig';

/*
 * Maps the interactable areas of one tilemap to human-readable zones, and says which zones
 * each NPC serves. The tilemap itself has no room concept, so this file is the only place
 * that knows a town has a 'Foyer' and a 'Basement'. Never edit the tilemap to add zones.
 *
 * This is a .ts module rather than .json because the server runs as native ESM, where Node
 * refuses to import JSON without an import assertion. Treat it as data all the same.
 *
 * 'town-guide' spawns in the Basement because that is where players spawn: the map's
 * 'Spawn Point' at (3111, 855) sits among Connect Four 1/2, Fish tank, Basement TV,
 * Tic Tac Toe 1 and Basement Dining Table 1. The Foyer tables are about 2000px west of it.
 *
 * Catch-up scope is deliberately data here, so changing it needs no code change: 'town-guide'
 * currently serves every zone, so catch-up covers the whole town. To restrict the guide to its
 * own room, set servesZones to ['Basement']. excludedAreas can hide an area from the guide.
 *
 * 'Basement Dining Table 2' was called 'Tic Tac Toe 2' in the starter map, although it was
 * always a conversation area (and was excluded for that reason). It was renamed to match what
 * it is, the same name testData/indoors.json already uses, so it is no longer excluded.
 *
 * mapFile is matched against the path a town was created from, by suffix. Any other map
 * (the synthetic maps in tests, testData/indoors.json) falls back to a single zone.
 */
const areaConfig: AreaConfigFile = {
  mapFile: 'frontend/public/assets/tilemaps/indoors.json',
  zones: [
    {
      name: 'Foyer',
      areas: [
        'Foyer Table 1',
        'Foyer Table 2',
        'Foyer Table 3',
        'Foyer Table 4',
        'Foyer Table 5',
        'Foyer Table 6',
        'Foyer Table 7',
      ],
    },
    {
      name: 'Basement',
      areas: [
        'Basement Dining Table 1',
        'Basement Dining Table 2',
        'Basement TV',
        'Connect Four 1',
        'Connect Four 2',
        'Fish tank',
        'Tic Tac Toe 1',
      ],
    },
  ],
  npcs: [
    {
      id: 'town-guide',
      spawnZone: 'Basement',
      servesZones: ['Foyer', 'Basement'],
    },
  ],
  excludedAreas: [],
};

export default areaConfig;
