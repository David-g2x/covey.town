import { NpcAppearanceID, NpcConfig, NpcConfigInput } from '../types/CoveyTownSocket';

/**
 * The default AI Town Guide. Used when a town is created without an `npcConfig` (the
 * "Customize AI Town Guide" toggle is off), and for any individual field a request leaves out.
 *
 * `shared/` is types-only, so this runtime object lives here and is the single source of
 * these values on the server.
 */
export const defaultNpcConfig: Readonly<NpcConfig> = Object.freeze({
  name: 'Jane Doe',
  appearance: 'sky-explorer-female',
  personality: 'friendly-helper',
});

/**
 * Merges an owner-supplied NPC configuration over a base configuration.
 *
 * A field that is absent, or explicitly set to `undefined`, keeps the value from `base`:
 * a request body may carry `{ name: undefined }`, and that must not erase an existing name.
 *
 * @param input the requested changes, or undefined to take `base` unchanged
 * @param base the configuration to merge over; the defaults when not given
 * @returns a new, fully-populated config; neither argument is modified
 */
export function resolveNpcConfig(
  input?: NpcConfigInput,
  base: Readonly<NpcConfig> = defaultNpcConfig,
): NpcConfig {
  const resolved: NpcConfig = { ...base };
  if (input?.name !== undefined) {
    resolved.name = input.name;
  }
  if (input?.appearance !== undefined) {
    resolved.appearance = input.appearance;
  }
  if (input?.personality !== undefined) {
    resolved.personality = input.personality;
  }
  return resolved;
}

// A Record, so the compiler flags this list if an ID is added to or removed from NpcAppearanceID
const appearanceIDs: Record<NpcAppearanceID, true> = {
  'sky-explorer-male': true,
  'cozy-guide-male': true,
  'tech-friend-male': true,
  'sky-explorer-female': true,
  'cozy-guide-female': true,
  'tech-friend-female': true,
};

/**
 * Checks a character model ID that did not come through request validation, such as the
 * NPC_DEMO_APPEARANCE environment variable.
 *
 * @param value the text to check; surrounding whitespace is ignored
 * @returns the ID, or undefined if `value` is not one of the NpcAppearanceIDs
 */
export function parseNpcAppearance(value: string | undefined): NpcAppearanceID | undefined {
  const trimmed = value?.trim();
  return trimmed && Object.prototype.hasOwnProperty.call(appearanceIDs, trimmed)
    ? (trimmed as NpcAppearanceID)
    : undefined;
}
