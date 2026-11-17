import { Box, Flex } from '@chakra-ui/react';
import React from 'react';
import npcAtlas from '../../../../public/assets/npc/npc-atlas.json';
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

// /assets/npc/npc-atlas.png is the guide's sprite atlas, built by frontend/scripts/gen_npc_models.py.
// It holds Misa's 20 frames recolored for each character model, named `<appearance>-<misa frame>`
// (e.g. `cozy-guide-male-front-walk.000`). The scene walks the NPC with it, and the frames here
// are read from the same JSON, so the form and the game always show the same art.
const npcAtlasSize = npcAtlas.meta.size;
const npcFrames = npcAtlas.frames as Record<
  string,
  { frame: { x: number; y: number; w: number; h: number } }
>;

/** The front-facing frame of a character model; Sky Explorer · Female for an unknown ID */
function frontFrame(appearance: NpcAppearanceID) {
  return (npcFrames[`${appearance}-front`] ?? npcFrames[`${defaultNpcConfig.appearance}-front`])
    .frame;
}

// Every model's sprite is drawn in a box this size, so swapping models does not shift the layout
const spriteBox = APPEARANCE_ORDER.map(frontFrame).reduce(
  (box, f) => ({ w: Math.max(box.w, f.w), h: Math.max(box.h, f.h) }),
  { w: 0, h: 0 },
);

/** A character model's front-facing sprite, at `scale` times its pixel size (about 14x21) */
export function NpcModelSprite({
  appearance,
  scale = 1,
}: {
  appearance: NpcAppearanceID;
  scale?: number;
}): JSX.Element {
  const frame = frontFrame(appearance);
  return (
    <Flex
      aria-hidden
      data-appearance={appearance}
      flexShrink={0}
      align='flex-end'
      justify='center'
      width={`${spriteBox.w * scale}px`}
      height={`${spriteBox.h * scale}px`}>
      <Box
        width={`${frame.w * scale}px`}
        height={`${frame.h * scale}px`}
        backgroundImage="url('/assets/npc/npc-atlas.png')"
        backgroundRepeat='no-repeat'
        backgroundSize={`${npcAtlasSize.w * scale}px ${npcAtlasSize.h * scale}px`}
        backgroundPosition={`-${frame.x * scale}px -${frame.y * scale}px`}
        style={{ imageRendering: 'pixelated' }}
      />
    </Flex>
  );
}
