import { Box } from '@chakra-ui/react';
import React from 'react';
import atlas from '../../../../public/assets/atlas/atlas.json';
import { NpcPersonality } from '../../../types/CoveyTownSocket';

/** Labels for the personality IDs, as shown on the town-creation form and in the chat header */
export const personalityLabels: Record<NpcPersonality, string> = {
  'friendly-helper': 'Friendly helper',
  'curious-explorer': 'Curious explorer',
  'witty-sidekick': 'Witty sidekick',
  'calm-mentor': 'Calm mentor',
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
