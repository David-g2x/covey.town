import { ChakraProvider } from '@chakra-ui/react';
import '@testing-library/jest-dom';
import { render } from '@testing-library/react';
import React from 'react';
import npcAtlas from '../../../../public/assets/npc/npc-atlas.json';
import { APPEARANCE_ORDER, defaultNpcConfig, NpcModelSprite } from './npcDisplay';
import { NpcAppearanceID } from '../../../types/CoveyTownSocket';

const frames = npcAtlas.frames as Record<
  string,
  { frame: { x: number; y: number; w: number; h: number } }
>;

describe('npc-atlas.json', () => {
  // TownGameScene draws `<appearance>-<direction>` and animates `<appearance>-<direction>-walk.00N`
  it.each(APPEARANCE_ORDER)('has the standing and walking frames for %s', appearance => {
    ['front', 'back', 'left', 'right'].forEach(direction => {
      expect(frames[`${appearance}-${direction}`]).toBeDefined();
      [0, 1, 2, 3].forEach(i =>
        expect(frames[`${appearance}-${direction}-walk.00${i}`]).toBeDefined(),
      );
    });
  });

  it('keeps every frame inside the image', () => {
    const { w, h } = npcAtlas.meta.size;
    Object.values(frames).forEach(({ frame }) => {
      expect(frame.x + frame.w).toBeLessThanOrEqual(w);
      expect(frame.y + frame.h).toBeLessThanOrEqual(h);
    });
  });
});

describe('NpcModelSprite', () => {
  const spriteFor = (appearance: NpcAppearanceID, scale = 1) => {
    const { container } = render(
      <ChakraProvider>
        <NpcModelSprite appearance={appearance} scale={scale} />
      </ChakraProvider>,
    );
    const wrapper = container.querySelector(`[data-appearance="${appearance}"]`) as HTMLElement;
    return wrapper.firstElementChild as HTMLElement;
  };

  it("shows the model's front frame from the NPC atlas", () => {
    const { frame } = frames['cozy-guide-male-front'];
    const sprite = spriteFor('cozy-guide-male', 2);
    const style = getComputedStyle(sprite);
    expect(style.backgroundImage).toContain('/assets/npc/npc-atlas.png');
    expect(style.backgroundPosition).toBe(`-${frame.x * 2}px -${frame.y * 2}px`);
    expect(style.width).toBe(`${frame.w * 2}px`);
  });

  it('shows the default model, without throwing, for an ID the atlas does not have', () => {
    const unknown = 'not-a-real-model' as NpcAppearanceID;
    const { frame } = frames[`${defaultNpcConfig.appearance}-front`];
    let sprite: HTMLElement | undefined;
    expect(() => {
      sprite = spriteFor(unknown, 2);
    }).not.toThrow();
    const style = getComputedStyle(sprite as HTMLElement);
    expect(style.backgroundImage).toContain('/assets/npc/npc-atlas.png');
    expect(style.backgroundPosition).toBe(`-${frame.x * 2}px -${frame.y * 2}px`);
    expect(style.width).toBe(`${frame.w * 2}px`);
  });
});
