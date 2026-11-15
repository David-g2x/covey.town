import { Box } from '@chakra-ui/react';
import React from 'react';
import atlas from '../../../../public/assets/atlas/atlas.json';
import { NpcAppearanceID, NpcConfig, NpcPersonality } from '../../../types/CoveyTownSocket';

/**
 * The default AI Town Guide, mirroring `defaultNpcConfig` in townService/src/town/NpcConfig.ts
 * (the server falls back to the same values for anything the form leaves out).
 */
export const defaultNpcConfig: Readonly<NpcConfig> = Object.freeze({
  name: 'Jane Doe',
  appearance: 'sky-explorer-female',
  personality: 'friendly-helper',
});

/** NpcConfig.name is limited to 24 characters by the server's request validation */
export const NPC_NAME_MAX_LENGTH = 24;

/** Labels for the personality IDs, as shown on the town-creation form and in the chat header */
export const personalityLabels: Record<NpcPersonality, string> = {
  'friendly-helper': 'Friendly Helper',
  'curious-explorer': 'Curious Explorer',
  'witty-sidekick': 'Witty Sidekick',
  'calm-mentor': 'Calm Mentor',
};

/** Personality IDs in the order the "Personality Type" dropdown lists them */
export const PERSONALITY_ORDER: NpcPersonality[] = [
  'friendly-helper',
  'curious-explorer',
  'witty-sidekick',
  'calm-mentor',
];

/** Copy for the character-select preview card, one entry per personality */
export interface PersonalityProfile {
  tagline: string;
  /** Builds the blurb under the tagline from the guide's name */
  describe: (name: string) => string;
  traits: string[];
}

export const personalityProfiles: Record<NpcPersonality, PersonalityProfile> = {
  'friendly-helper': {
    tagline: 'Warm, patient, and always ready to lend a hand.',
    describe: name =>
      `${name} welcomes new visitors, answers questions clearly, and gently points people in the right direction.`,
    traits: ['Helpful', 'Upbeat', 'Patient'],
  },
  'curious-explorer': {
    tagline: "Excited about everything that's happening around town.",
    describe: name =>
      `${name} keeps up with what's going on, asks visitors what they're into, and loves showing them something new.`,
    traits: ['Curious', 'Energetic', 'Social'],
  },
  'witty-sidekick': {
    tagline: 'Quick with a joke and always ready to keep things lively.',
    describe: name =>
      `${name} keeps things light with playful banter, but never lets the humor get in the way of being helpful.`,
    traits: ['Playful', 'Clever', 'Helpful'],
  },
  'calm-mentor': {
    tagline: 'Thoughtful, reassuring, and happy to explain things.',
    describe: name =>
      `${name} offers clear, unhurried guidance and helps visitors feel at ease as they find their way.`,
    traits: ['Calm', 'Clear', 'Patient'],
  },
};

/** Character models in the design's picker order, which is also their order on the sprite sheet */
export const APPEARANCE_ORDER: NpcAppearanceID[] = [
  'sky-explorer-male',
  'cozy-guide-male',
  'tech-friend-male',
  'sky-explorer-female',
  'cozy-guide-female',
  'tech-friend-female',
];

/** Labels for the character models, as shown under each card of the picker */
export const appearanceLabels: Record<NpcAppearanceID, string> = {
  'sky-explorer-male': 'Sky Explorer · Male',
  'cozy-guide-male': 'Cozy Guide · Male',
  'tech-friend-male': 'Tech Friend · Male',
  'sky-explorer-female': 'Sky Explorer · Female',
  'cozy-guide-female': 'Cozy Guide · Female',
  'tech-friend-female': 'Tech Friend · Female',
};

// The "misa-front" frame of /assets/atlas/atlas.png, which the scene also draws the NPC with
// until the appearance IDs have their own sprites. Read from the atlas the scene loads, so the
// avatar stays in step if the atlas is repacked.
const atlasSize = atlas.meta.size;
const misaFrontFrame = atlas.frames['misa-front'].frame;

/** The NPC's sprite, cut out of the town's texture atlas */
export function NpcAvatar({ scale = 1 }: { scale?: number }): JSX.Element {
  return (
    <Box
      aria-hidden
      flexShrink={0}
      width={`${misaFrontFrame.w * scale}px`}
      height={`${misaFrontFrame.h * scale}px`}
      backgroundImage="url('/assets/atlas/atlas.png')"
      backgroundRepeat='no-repeat'
      backgroundSize={`${atlasSize.w * scale}px ${atlasSize.h * scale}px`}
      backgroundPosition={`-${misaFrontFrame.x * scale}px -${misaFrontFrame.y * scale}px`}
      style={{ imageRendering: 'pixelated' }}
    />
  );
}
