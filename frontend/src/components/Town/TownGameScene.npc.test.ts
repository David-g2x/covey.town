import { mockDeep } from 'jest-mock-extended';
import npcAtlas from '../../../public/assets/npc/npc-atlas.json';
import TownController from '../../classes/TownController';
import { NpcModel, PlayerLocation } from '../../types/CoveyTownSocket';
import { APPEARANCE_ORDER, defaultNpcConfig } from './npc/npcDisplay';
import TownGameScene from './TownGameScene';

jest.mock('phaser', () => ({ Scene: class {} }));
jest.mock('./Interactable', () => ({ __esModule: true, default: class {} }));
jest.mock('./interactables/ConversationArea', () => ({ __esModule: true, default: class {} }));
jest.mock('./interactables/GameArea', () => ({ __esModule: true, default: class {} }));
jest.mock('./interactables/Transporter', () => ({ __esModule: true, default: class {} }));
jest.mock('./interactables/ViewingArea', () => ({ __esModule: true, default: class {} }));

describe('NPC world rendering', () => {
  /** Checks directional walking, idle frames, and fallback selection for an existing sprite. */
  it.each(APPEARANCE_ORDER)(
    'updates an existing %s sprite walking and standing in every direction',
    appearance => {
      const scene = new TownGameScene(mockDeep<TownController>());
      const sprite = {
        anims: { play: jest.fn(), stop: jest.fn() },
        setTexture: jest.fn(),
      };
      const label = { setText: jest.fn() };
      const hasFrame = jest.fn((frame: string) =>
        Object.prototype.hasOwnProperty.call(npcAtlas.frames, frame),
      );
      // Exercise the scene's actual update handler without starting a WebGL game.
      Object.assign(scene, {
        _npcSprite: sprite,
        _npcLabel: label,
        textures: { get: () => ({ has: hasFrame }) },
        tweens: { killTweensOf: jest.fn(), add: jest.fn() },
      });
      /** Sends a server snapshot through the scene's existing NPC update handler. */
      const update = (moving: boolean, rotation: PlayerLocation['rotation']) => {
        const npc: NpcModel = {
          ...defaultNpcConfig,
          appearance,
          id: 'town-guide',
          state: 'patrolling',
          location: { x: 3371, y: 831, moving, rotation },
        };
        Reflect.get(scene, '_onNpcUpdated')(npc);
      };
      const directions: PlayerLocation['rotation'][] = ['front', 'back', 'left', 'right'];
      directions.forEach(direction => {
        // Each assertion must be satisfied by this update, not an earlier direction.
        jest.clearAllMocks();
        update(true, direction);
        expect(hasFrame).toHaveBeenCalledWith(`${appearance}-front`);
        expect(sprite.anims.play).toHaveBeenCalledTimes(1);
        expect(sprite.anims.stop).not.toHaveBeenCalled();
        expect(sprite.setTexture).not.toHaveBeenCalled();
        expect(sprite.anims.play).toHaveBeenLastCalledWith(`${appearance}-${direction}-walk`, true);
        // Each assertion must be satisfied by this update, not an earlier direction.
        jest.clearAllMocks();
        update(false, direction);
        expect(sprite.anims.play).not.toHaveBeenCalled();
        expect(sprite.setTexture).toHaveBeenCalledTimes(1);
        expect(sprite.anims.stop).toHaveBeenCalledTimes(1);
        expect(sprite.setTexture).toHaveBeenLastCalledWith(
          'npc-atlas',
          `${appearance}-${direction}`,
        );
      });
      jest.clearAllMocks();
      hasFrame.mockReturnValue(false);
      update(false, 'left');
      expect(hasFrame).toHaveBeenCalledWith(`${appearance}-front`);
      expect(sprite.anims.stop).toHaveBeenCalledTimes(1);
      expect(sprite.anims.play).not.toHaveBeenCalled();
      expect(sprite.setTexture).toHaveBeenCalledTimes(1);
      expect(sprite.setTexture).toHaveBeenLastCalledWith(
        'npc-atlas',
        `${defaultNpcConfig.appearance}-left`,
      );
    },
  );
});
