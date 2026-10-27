import { NpcConfig, NpcConfigInput } from '../types/CoveyTownSocket';

/**
 * The default AI Town Guide. Used when a town is created without an `npcConfig` (the
 * "Add an AI Town Guide" toggle is off), and for any individual field a request leaves out.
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
  if (input?.domainContext !== undefined) {
    resolved.domainContext = input.domainContext;
  }
  return resolved;
}
