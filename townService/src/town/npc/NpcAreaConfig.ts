import type areaConfigType from './areaConfig.json';
import bundledAreaConfig from './areaConfigData.cjs';

// Keep the JSON in TypeScript's build inputs without a runtime JSON import.
const areaConfigJson: typeof areaConfigType = bundledAreaConfig;

/** A named group of interactable areas, e.g. all of the tables in the Foyer */
export interface NpcZoneConfig {
  /** Human-readable zone name, used for `ActivityLocation.zone` */
  name: string;
  /** IDs of the interactable areas in this zone; an ID is the tilemap object's name */
  areas: string[];
}

/** Which zones one NPC spawns in and serves */
export interface NpcAssignmentConfig {
  id: string;
  /** Zone the NPC spawns in and patrols; must be one of the configured zones */
  spawnZone: string;
  /** Zones whose areas this NPC may talk about; must all be configured zones */
  servesZones: string[];
}

/** The shape of `areaConfig.json` */
export interface AreaConfigFile {
  /** Free-text notes for whoever edits the file; ignored by the loader */
  notes?: string | string[];
  /** Tilemap this config describes, matched against a town's map path by suffix */
  mapFile: string;
  zones: NpcZoneConfig[];
  npcs: NpcAssignmentConfig[];
  /** Area IDs no NPC may ever list, even when their zone is served */
  excludedAreas: string[];
}

/** Zone name used when a map has no config of its own */
export const FALLBACK_ZONE_NAME = 'Town';

/** NPC that exists in every town: the single AI Town Guide */
export const TOWN_GUIDE_NPC_ID = 'town-guide';

function fail(message: string): never {
  throw new Error(`Invalid NPC area config: ${message}`);
}

function assertStringArray(value: unknown, field: string): string[] {
  if (!Array.isArray(value) || value.some(entry => typeof entry !== 'string')) {
    return fail(`${field} must be an array of strings`);
  }
  return value as string[];
}

/**
 * Validates a parsed config object, both on its own and against the areas a tilemap actually
 * contains.
 *
 * @param raw the parsed JSON
 * @param mapAreaIDs IDs of every interactable area the town built from its tilemap
 * @throws Error if the config is malformed, names an area the map does not have, puts one area
 *         in two zones, references an unknown zone, or repeats an NPC id
 * @returns the validated config
 */
export function validateAreaConfig(raw: unknown, mapAreaIDs: string[]): AreaConfigFile {
  if (typeof raw !== 'object' || raw === null || Array.isArray(raw)) {
    return fail('expected a JSON object');
  }
  const config = raw as Partial<AreaConfigFile>;
  if (typeof config.mapFile !== 'string' || config.mapFile.length === 0) {
    return fail('mapFile must be a non-empty string');
  }
  if (!Array.isArray(config.zones) || config.zones.length === 0) {
    return fail('zones must be a non-empty array');
  }
  if (!Array.isArray(config.npcs) || config.npcs.length === 0) {
    return fail('npcs must be a non-empty array');
  }
  const excludedAreas = assertStringArray(config.excludedAreas ?? [], 'excludedAreas');

  const knownAreas = new Set(mapAreaIDs);
  const zoneNames = new Set<string>();
  const areaToZone = new Map<string, string>();
  config.zones.forEach((zone, index) => {
    if (typeof zone?.name !== 'string' || zone.name.length === 0) {
      fail(`zones[${index}].name must be a non-empty string`);
    }
    if (zoneNames.has(zone.name)) {
      fail(`zone "${zone.name}" is defined twice`);
    }
    zoneNames.add(zone.name);
    assertStringArray(zone.areas, `zones[${index}].areas`).forEach(areaID => {
      if (!knownAreas.has(areaID)) {
        fail(
          `zone "${zone.name}" lists area "${areaID}", which the tilemap does not contain. ` +
            `Known areas: ${mapAreaIDs.join(', ')}`,
        );
      }
      const existingZone = areaToZone.get(areaID);
      if (existingZone !== undefined) {
        fail(`area "${areaID}" is in two zones: "${existingZone}" and "${zone.name}"`);
      }
      areaToZone.set(areaID, zone.name);
    });
  });

  const npcIDs = new Set<string>();
  config.npcs.forEach((npc, index) => {
    if (typeof npc?.id !== 'string' || npc.id.length === 0) {
      fail(`npcs[${index}].id must be a non-empty string`);
    }
    if (npcIDs.has(npc.id)) {
      fail(`npc id "${npc.id}" is used twice`);
    }
    npcIDs.add(npc.id);
    if (typeof npc.spawnZone !== 'string' || !zoneNames.has(npc.spawnZone)) {
      fail(`npc "${npc.id}" spawns in unknown zone "${npc.spawnZone}"`);
    }
    assertStringArray(npc.servesZones, `npcs[${index}].servesZones`).forEach(zoneName => {
      if (!zoneNames.has(zoneName)) {
        fail(`npc "${npc.id}" serves unknown zone "${zoneName}"`);
      }
    });
  });

  return {
    notes: config.notes,
    mapFile: config.mapFile,
    zones: config.zones,
    npcs: config.npcs,
    excludedAreas,
  };
}

/**
 * A town's resolved area-to-zone map, and the lookups the NPC code needs.
 *
 * Built once per town, right after the town reads its tilemap, so that a broken config stops
 * town creation instead of failing later inside a guide conversation.
 */
export default class NpcAreaConfig {
  private readonly _config: AreaConfigFile;

  /** True when this town's map had no config and every area was put in one zone */
  public readonly isFallback: boolean;

  private readonly _areaToZone: Map<string, string>;

  private readonly _excludedAreas: Set<string>;

  constructor(config: AreaConfigFile, isFallback = false) {
    this._config = config;
    this.isFallback = isFallback;
    this._excludedAreas = new Set(config.excludedAreas);
    this._areaToZone = new Map();
    config.zones.forEach(zone =>
      zone.areas.forEach(areaID => this._areaToZone.set(areaID, zone.name)),
    );
  }

  /** Every configured zone name, in file order */
  public get zoneNames(): string[] {
    return this._config.zones.map(zone => zone.name);
  }

  /** Every configured NPC id, in file order */
  public get npcIDs(): string[] {
    return this._config.npcs.map(npc => npc.id);
  }

  /**
   * @param areaID an interactable area ID
   * @returns the zone that area belongs to, or undefined if the config does not place it
   */
  public zoneForArea(areaID: string): string | undefined {
    return this._areaToZone.get(areaID);
  }

  /**
   * The areas an NPC may talk about: every area of every zone it serves, minus the areas the
   * config excludes outright.
   *
   * @param npcID id of a configured NPC
   * @throws Error if there is no such NPC
   */
  public areasServedBy(npcID: string): string[] {
    const npc = this._npc(npcID);
    const served = new Set(npc.servesZones);
    return this._config.zones
      .filter(zone => served.has(zone.name))
      .flatMap(zone => zone.areas)
      .filter(areaID => !this._excludedAreas.has(areaID));
  }

  /**
   * @param npcID id of a configured NPC
   * @returns the zone that NPC spawns in and patrols
   * @throws Error if there is no such NPC
   */
  public spawnZoneFor(npcID: string): string {
    return this._npc(npcID).spawnZone;
  }

  private _npc(npcID: string): NpcAssignmentConfig {
    const npc = this._config.npcs.find(eachNpc => eachNpc.id === npcID);
    if (!npc) {
      throw new Error(
        `Unknown NPC "${npcID}"; this town's config defines: ${this.npcIDs.join(', ')}`,
      );
    }
    return npc;
  }
}

/**
 * Config for a map that `areaConfig.json` does not describe: one zone holding every area,
 * served by the town guide. Lets a town be created from any tilemap without a config.
 */
export function fallbackAreaConfig(mapAreaIDs: string[]): NpcAreaConfig {
  return new NpcAreaConfig(
    {
      mapFile: '',
      zones: [{ name: FALLBACK_ZONE_NAME, areas: [...mapAreaIDs] }],
      npcs: [
        {
          id: TOWN_GUIDE_NPC_ID,
          spawnZone: FALLBACK_ZONE_NAME,
          servesZones: [FALLBACK_ZONE_NAME],
        },
      ],
      excludedAreas: [],
    },
    true,
  );
}

/** Default destination for the loader's warnings */
function logAreaConfigWarning(message: string): void {
  // eslint-disable-next-line no-console
  console.warn(message);
}

/** Compares map paths by suffix, so that `../frontend/...` matches `frontend/...` */
function mapFileMatches(townMapFile: string, configMapFile: string): boolean {
  const normalize = (path: string) => path.replace(/\\/g, '/').replace(/^(\.{1,2}\/)+/, '');
  const town = normalize(townMapFile);
  const configured = normalize(configMapFile);
  return town === configured || town.endsWith(`/${configured}`);
}

/**
 * Loads the area config for a town.
 *
 * @param mapFile path the town's tilemap was read from, or undefined for a map built in memory
 * @param mapAreaIDs IDs of every interactable area the town built from that map
 * @param warn where to report areas the config does not place; defaults to the server log
 * @throws Error if the bundled config describes this map but is invalid
 * @returns the configured zones for a described map, otherwise the single-zone fallback
 */
export function loadAreaConfig(
  mapFile: string | undefined,
  mapAreaIDs: string[],
  warn: (message: string) => void = logAreaConfigWarning,
): NpcAreaConfig {
  if (mapFile === undefined || !mapFileMatches(mapFile, areaConfigJson.mapFile)) {
    return fallbackAreaConfig(mapAreaIDs);
  }
  const config = validateAreaConfig(areaConfigJson, mapAreaIDs);
  const resolved = new NpcAreaConfig(config);

  const unzoned = mapAreaIDs.filter(areaID => resolved.zoneForArea(areaID) === undefined);
  if (unzoned.length > 0) {
    warn(
      `NPC area config (${config.mapFile}) does not place these areas in any zone, so the ` +
        `guide will not mention them: ${unzoned.join(', ')}`,
    );
  }
  const missingExclusions = config.excludedAreas.filter(areaID => !mapAreaIDs.includes(areaID));
  if (missingExclusions.length > 0) {
    warn(
      `NPC area config (${config.mapFile}) excludes areas the tilemap does not contain, which ` +
        `is probably a typo: ${missingExclusions.join(', ')}`,
    );
  }
  return resolved;
}
