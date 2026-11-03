import * as fs from 'fs';
import { ITiledMap, ITiledMapObjectLayer } from '@jonbell/tiled-map-type-guard';
import areaConfigJson from './areaConfig.json';
import NpcAreaConfig, {
  AreaConfigFile,
  fallbackAreaConfig,
  FALLBACK_ZONE_NAME,
  loadAreaConfig,
  TOWN_GUIDE_NPC_ID,
  validateAreaConfig,
} from './NpcAreaConfig';

const REAL_MAP_FILE = '../frontend/public/assets/tilemaps/indoors.json';

/** The interactable area IDs of a tilemap, exactly as Town.initializeFromMap derives them */
function areaIDsOfMap(mapFile: string): string[] {
  const map = ITiledMap.parse(JSON.parse(fs.readFileSync(mapFile, 'utf-8')));
  const objectLayer = map.layers.find(
    eachLayer => eachLayer.name === 'Objects',
  ) as ITiledMapObjectLayer;
  return objectLayer.objects
    .filter(eachObject =>
      ['ConversationArea', 'ViewingArea', 'GameArea'].includes(eachObject.type ?? ''),
    )
    .map(eachObject => eachObject.name);
}

/** A small valid config, used as the starting point for the invalid variants below */
function validConfig(): AreaConfigFile {
  return {
    mapFile: 'maps/test.json',
    zones: [
      { name: 'North', areas: ['Area A', 'Area B'] },
      { name: 'South', areas: ['Area C'] },
    ],
    npcs: [{ id: 'guide', spawnZone: 'North', servesZones: ['North', 'South'] }],
    excludedAreas: [],
  };
}
const TEST_MAP_AREAS = ['Area A', 'Area B', 'Area C'];

describe('NpcAreaConfig', () => {
  describe('validateAreaConfig', () => {
    it('Accepts a valid config', () => {
      expect(validateAreaConfig(validConfig(), TEST_MAP_AREAS)).toEqual(validConfig());
    });
    it.each([
      ['a string', 'not a config'],
      ['null', null],
      ['an array', []],
    ])('Rejects malformed JSON: %s', (_label, raw) => {
      expect(() => validateAreaConfig(raw, TEST_MAP_AREAS)).toThrowError(/expected a JSON object/);
    });
    it('Rejects a config with no mapFile', () => {
      expect(() =>
        validateAreaConfig({ ...validConfig(), mapFile: '' }, TEST_MAP_AREAS),
      ).toThrowError(/mapFile/);
    });
    it('Rejects a config with no zones', () => {
      expect(() =>
        validateAreaConfig({ ...validConfig(), zones: [] }, TEST_MAP_AREAS),
      ).toThrowError(/zones must be a non-empty array/);
    });
    it('Rejects a config with no npcs', () => {
      expect(() => validateAreaConfig({ ...validConfig(), npcs: [] }, TEST_MAP_AREAS)).toThrowError(
        /npcs must be a non-empty array/,
      );
    });
    it('Rejects a zone naming an area the tilemap does not contain', () => {
      const config = validConfig();
      config.zones[0].areas.push('Nowhere');
      expect(() => validateAreaConfig(config, TEST_MAP_AREAS)).toThrowError(
        /lists area "Nowhere", which the tilemap does not contain/,
      );
    });
    it('Rejects an area that is in two zones', () => {
      const config = validConfig();
      config.zones[1].areas.push('Area A');
      expect(() => validateAreaConfig(config, TEST_MAP_AREAS)).toThrowError(
        /area "Area A" is in two zones: "North" and "South"/,
      );
    });
    it('Rejects two zones with the same name', () => {
      const config = validConfig();
      config.zones.push({ name: 'North', areas: [] });
      expect(() => validateAreaConfig(config, TEST_MAP_AREAS)).toThrowError(
        /zone "North" is defined twice/,
      );
    });
    it('Rejects an NPC that spawns in an unknown zone', () => {
      const config = validConfig();
      config.npcs[0].spawnZone = 'Atlantis';
      expect(() => validateAreaConfig(config, TEST_MAP_AREAS)).toThrowError(
        /spawns in unknown zone "Atlantis"/,
      );
    });
    it('Rejects an NPC that serves an unknown zone', () => {
      const config = validConfig();
      config.npcs[0].servesZones.push('Atlantis');
      expect(() => validateAreaConfig(config, TEST_MAP_AREAS)).toThrowError(
        /serves unknown zone "Atlantis"/,
      );
    });
    it('Rejects two NPCs sharing an id', () => {
      const config = validConfig();
      config.npcs.push({ id: 'guide', spawnZone: 'South', servesZones: ['South'] });
      expect(() => validateAreaConfig(config, TEST_MAP_AREAS)).toThrowError(
        /npc id "guide" is used twice/,
      );
    });
    it('Rejects areas that are not strings', () => {
      const config = validConfig();
      (config.zones[0].areas as unknown[]).push(7);
      expect(() => validateAreaConfig(config, TEST_MAP_AREAS)).toThrowError(
        /zones\[0\].areas must be an array of strings/,
      );
    });
    it('Allows a config whose zones cover only some of the map', () => {
      const config = validConfig();
      config.zones = [{ name: 'North', areas: ['Area A'] }];
      config.npcs = [{ id: 'guide', spawnZone: 'North', servesZones: ['North'] }];
      expect(() => validateAreaConfig(config, TEST_MAP_AREAS)).not.toThrow();
    });
  });

  describe('the bundled areaConfig.json', () => {
    it('Describes exactly the interactable areas of the real indoors map', () => {
      const mapAreas = areaIDsOfMap(REAL_MAP_FILE);
      const config = validateAreaConfig(areaConfigJson, mapAreas);
      const zonedAreas = config.zones.flatMap(zone => zone.areas);
      expect([...zonedAreas].sort()).toEqual([...mapAreas].sort());
    });
    it('Puts the Foyer tables and the basement areas in their own zones', () => {
      const config = loadAreaConfig(REAL_MAP_FILE, areaIDsOfMap(REAL_MAP_FILE), () => {});
      expect(config.zoneNames).toEqual(['Foyer', 'Basement']);
      expect(config.zoneForArea('Foyer Table 1')).toBe('Foyer');
      expect(config.zoneForArea('Foyer Table 7')).toBe('Foyer');
      expect(config.zoneForArea('Basement TV')).toBe('Basement');
      expect(config.zoneForArea('Connect Four 2')).toBe('Basement');
    });
    it('Gives the town guide a Basement spawn, where the map spawns players', () => {
      const config = loadAreaConfig(REAL_MAP_FILE, areaIDsOfMap(REAL_MAP_FILE), () => {});
      expect(config.npcIDs).toEqual([TOWN_GUIDE_NPC_ID]);
      expect(config.spawnZoneFor(TOWN_GUIDE_NPC_ID)).toBe('Basement');
    });
    it('Lets the guide talk about every area in the town except the excluded one', () => {
      const mapAreas = areaIDsOfMap(REAL_MAP_FILE);
      const config = loadAreaConfig(REAL_MAP_FILE, mapAreas, () => {});
      expect([...config.areasServedBy(TOWN_GUIDE_NPC_ID)].sort()).toEqual(
        mapAreas.filter(areaID => areaID !== 'Tic Tac Toe 2').sort(),
      );
    });
    it('Excludes "Tic Tac Toe 2" from what the guide may mention, but still zones it', () => {
      expect(areaConfigJson.excludedAreas).toEqual(['Tic Tac Toe 2']);
      const config = loadAreaConfig(REAL_MAP_FILE, areaIDsOfMap(REAL_MAP_FILE), () => {});
      expect(config.areasServedBy(TOWN_GUIDE_NPC_ID)).not.toContain('Tic Tac Toe 2');
      // still zoned, so validation stays honest about what the map contains
      expect(config.zoneForArea('Tic Tac Toe 2')).toBe('Basement');
    });
  });

  describe('lookups', () => {
    const config = new NpcAreaConfig(validConfig());

    it('zoneForArea returns the zone of a configured area', () => {
      expect(config.zoneForArea('Area A')).toBe('North');
      expect(config.zoneForArea('Area C')).toBe('South');
    });
    it('zoneForArea returns undefined for an area in no zone', () => {
      expect(config.zoneForArea('Area Z')).toBeUndefined();
    });
    it('areasServedBy returns the areas of every zone the NPC serves', () => {
      expect(config.areasServedBy('guide')).toEqual(['Area A', 'Area B', 'Area C']);
    });
    it('areasServedBy leaves out zones the NPC does not serve', () => {
      const northOnly = new NpcAreaConfig({
        ...validConfig(),
        npcs: [{ id: 'guide', spawnZone: 'North', servesZones: ['North'] }],
      });
      expect(northOnly.areasServedBy('guide')).toEqual(['Area A', 'Area B']);
    });
    it('areasServedBy leaves out excluded areas, even in a served zone', () => {
      const withExclusion = new NpcAreaConfig({ ...validConfig(), excludedAreas: ['Area B'] });
      expect(withExclusion.areasServedBy('guide')).toEqual(['Area A', 'Area C']);
    });
    it('spawnZoneFor returns the NPC spawn zone', () => {
      expect(config.spawnZoneFor('guide')).toBe('North');
    });
    it.each(['areasServedBy', 'spawnZoneFor'] as const)('%s throws for an unknown NPC', method => {
      expect(() => config[method]('ghost')).toThrowError(/Unknown NPC "ghost"/);
    });
  });

  describe('loadAreaConfig', () => {
    it('Falls back to one zone for a map with no config', () => {
      const config = loadAreaConfig('testData/indoors.json', ['Only Area']);
      expect(config.isFallback).toBe(true);
      expect(config.zoneNames).toEqual([FALLBACK_ZONE_NAME]);
      expect(config.zoneForArea('Only Area')).toBe(FALLBACK_ZONE_NAME);
      expect(config.areasServedBy(TOWN_GUIDE_NPC_ID)).toEqual(['Only Area']);
      expect(config.spawnZoneFor(TOWN_GUIDE_NPC_ID)).toBe(FALLBACK_ZONE_NAME);
    });
    it('Falls back for a map built in memory, with no path at all', () => {
      expect(loadAreaConfig(undefined, ['A']).isFallback).toBe(true);
    });
    it('Uses the real config when the path matches, with or without a leading ../', () => {
      const mapAreas = areaIDsOfMap(REAL_MAP_FILE);
      expect(loadAreaConfig(REAL_MAP_FILE, mapAreas, () => {}).isFallback).toBe(false);
      expect(
        loadAreaConfig('frontend/public/assets/tilemaps/indoors.json', mapAreas, () => {})
          .isFallback,
      ).toBe(false);
    });
    it('Does not match a different map that happens to end in indoors.json', () => {
      expect(loadAreaConfig('testData/indoors.json', ['A']).isFallback).toBe(true);
    });
    it('Warns about map areas that no zone places', () => {
      const warn = jest.fn();
      loadAreaConfig(REAL_MAP_FILE, [...areaIDsOfMap(REAL_MAP_FILE), 'Unzoned Area'], warn);
      expect(warn).toHaveBeenCalledWith(expect.stringContaining('Unzoned Area'));
    });
    it('Does not warn when every map area is zoned', () => {
      const warn = jest.fn();
      loadAreaConfig(REAL_MAP_FILE, areaIDsOfMap(REAL_MAP_FILE), warn);
      expect(warn).not.toHaveBeenCalled();
    });
    it('Throws when the config disagrees with the map it describes', () => {
      expect(() => loadAreaConfig(REAL_MAP_FILE, ['Foyer Table 1'], () => {})).toThrowError(
        /which the tilemap does not contain/,
      );
    });
  });

  describe('fallbackAreaConfig', () => {
    it('Serves every area it is given', () => {
      const config = fallbackAreaConfig(['A', 'B']);
      expect(config.areasServedBy(TOWN_GUIDE_NPC_ID)).toEqual(['A', 'B']);
    });
    it('Handles a town with no areas', () => {
      const config = fallbackAreaConfig([]);
      expect(config.areasServedBy(TOWN_GUIDE_NPC_ID)).toEqual([]);
      expect(config.zoneForArea('anything')).toBeUndefined();
    });
  });
});
