import { mockDeep } from 'jest-mock-extended';
import npcAtlas from '../../../public/assets/npc/npc-atlas.json';
import TownController from '../../classes/TownController';
import { NpcModel, PlayerLocation } from '../../types/CoveyTownSocket';
import { APPEARANCE_ORDER, defaultNpcConfig } from './npc/npcDisplay';
import TownGameScene from './TownGameScene';

jest.mock('phaser', () => ({ Scene: class {}, Input: { Keyboard: { KeyCodes: { E: 69 } } } }));
jest.mock('./Interactable', () => ({ __esModule: true, default: class {} }));
jest.mock('./interactables/ConversationArea', () => ({ __esModule: true, default: class {} }));
jest.mock('./interactables/GameArea', () => ({ __esModule: true, default: class {} }));
jest.mock('./interactables/Transporter', () => ({ __esModule: true, default: class {} }));
jest.mock('./interactables/ViewingArea', () => ({ __esModule: true, default: class {} }));

describe('NPC world rendering', () => {
  describe('local chat facing', () => {
    /** Creates a moving player and a nearby NPC without starting a Phaser game. */
    function setup(dx = 50, dy = 0) {
      const controller = mockDeep<TownController>();
      Object.assign(controller, {
        paused: false,
        npcChatOpen: false,
        isNearNpc: true,
        npc: {
          ...defaultNpcConfig,
          id: 'guide',
          state: 'patrolling',
          location: { x: 100 + dx, y: 100 + dy, rotation: 'front', moving: false },
        },
      });
      const velocity = {
        x: 10,
        y: 0,
        clone: () => ({ x: velocity.x, y: velocity.y }),
        normalize: () => velocity,
        scale: () => velocity,
      };
      const body = {
        velocity,
        x: 100,
        y: 100,
        setVelocity: jest.fn(() => {
          velocity.x = 0;
          velocity.y = 0;
        }),
        setVelocityX: jest.fn((x: number) => {
          velocity.x = x;
        }),
        setVelocityY: jest.fn((y: number) => {
          velocity.y = y;
        }),
      };
      const sprite = {
        x: 100,
        y: 100,
        body,
        getCenter: () => ({ x: 100, y: 100 }),
        getBounds: () => ({ centerX: 100, centerY: 100 }),
        anims: { stop: jest.fn(), play: jest.fn() },
        setTexture: jest.fn(),
      };
      Object.assign(controller.ourPlayer, {
        gameObjects: { sprite, label: { setX: jest.fn(), setY: jest.fn() } },
      });
      controller.openNpcChat.mockImplementation(() => {
        Object.assign(controller, { npcChatOpen: true });
        return true;
      });
      const scene = new TownGameScene(controller);
      Object.assign(scene, {
        _lastLocation: { x: 1, y: 2, rotation: 'back', moving: true },
        _cursors: [{}],
        _players: [],
      });
      return { controller, scene, sprite, body };
    }

    it.each([
      [50, 0, 'right'],
      [-50, 0, 'left'],
      [0, 50, 'front'],
      [0, -50, 'back'],
      [30, 30, 'right'],
      [-30, -30, 'left'],
      [20, 40, 'front'],
      [-40, 20, 'left'],
      [20, -40, 'back'],
      [0, 0, 'back'],
    ])(
      'stands facing offset %s,%s and emits current coordinates before opening',
      (dx, dy, rotation) => {
        const { scene, controller, sprite, body } = setup(Number(dx), Number(dy));
        Reflect.get(scene, '_tryOpenNpcChat')();
        expect(sprite.x).toBe(100);
        expect(sprite.y).toBe(100);
        expect(body.setVelocity).toHaveBeenCalledWith(0);
        expect(body.velocity.x).toBe(0);
        expect(body.velocity.y).toBe(0);
        expect(sprite.anims.stop).toHaveBeenCalledTimes(1);
        expect(sprite.setTexture).toHaveBeenCalledWith('atlas', `misa-${rotation}`);
        expect(controller.emitMovement).toHaveBeenCalledWith({
          x: 100,
          y: 100,
          rotation,
          moving: false,
        });
        expect(controller.emitMovement.mock.invocationCallOrder[0]).toBeLessThan(
          controller.openNpcChat.mock.invocationCallOrder[0],
        );
        Reflect.get(scene, '_tryOpenNpcChat')();
        expect(controller.emitMovement).toHaveBeenCalledTimes(1);
        expect(controller.openNpcChat).toHaveBeenCalledTimes(1);
        expect(sprite.setTexture).toHaveBeenCalledTimes(1);
        expect(body.setVelocity).toHaveBeenCalledTimes(1);
      },
    );

    it('preserves the opening standing direction on an idle update', () => {
      const { scene, controller, sprite } = setup();
      Reflect.get(scene, '_tryOpenNpcChat')();
      controller.emitMovement.mockClear();
      sprite.setTexture.mockClear();
      scene.update();
      expect(controller.emitMovement).not.toHaveBeenCalled();
      expect(sprite.setTexture).not.toHaveBeenCalled();
      expect(Reflect.get(scene, '_lastLocation')).toEqual({
        x: 100,
        y: 100,
        rotation: 'right',
        moving: false,
      });
    });

    it('lets held movement take over immediately and never turns again while chatting', () => {
      const { scene, controller, sprite, body } = setup();
      Object.assign(scene, { _cursors: [{ left: { isDown: true } }] });
      Reflect.get(scene, '_tryOpenNpcChat')();
      scene.update();
      expect(body.setVelocityX).toHaveBeenCalledWith(-175);
      expect(controller.emitMovement).toHaveBeenLastCalledWith({
        x: 100,
        y: 100,
        rotation: 'left',
        moving: true,
      });
      body.setVelocityX.mockClear();
      sprite.setTexture.mockClear();
      sprite.anims.play.mockClear();
      scene.update();
      expect(body.setVelocityX).toHaveBeenCalledTimes(1);
      expect(body.velocity.x).toBe(-175);
      expect(sprite.anims.play).toHaveBeenCalledWith('misa-left-walk', true);
      expect(sprite.setTexture).not.toHaveBeenCalled();
    });

    it.each(['typing', 'outside range', 'scene paused', 'controller paused'])(
      'ignores opening when %s with other opening conditions valid',
      condition => {
        const { scene, controller } = setup();
        let input: HTMLInputElement | undefined;
        if (condition === 'typing') {
          input = document.createElement('input');
          document.body.appendChild(input);
          input.focus();
          expect(document.activeElement).toBe(input);
        } else if (condition === 'outside range') Object.assign(controller, { isNearNpc: false });
        else if (condition === 'scene paused') Object.assign(scene, { _paused: true });
        else Object.assign(controller, { paused: true });
        try {
          Reflect.get(scene, '_tryOpenNpcChat')();
          expect(controller.emitMovement).not.toHaveBeenCalled();
          expect(controller.openNpcChat).not.toHaveBeenCalled();
        } finally {
          input?.remove();
        }
      },
    );

    it.each(['E', 'prompt'])('opens through the actual %s binding', path => {
      const { scene, controller } = setup();
      const on = jest.fn();
      if (path === 'E') {
        const addKey = jest.fn(() => ({ on }));
        Object.assign(scene, { input: { keyboard: { addKey } } });
        Reflect.get(scene, '_bindNpcChatKey').call(scene);
        expect(addKey).toHaveBeenCalledWith(69, false);
        expect(on.mock.calls[0][0]).toBe('down');
      } else {
        const display = {
          setScale: jest.fn().mockReturnThis(),
          setDepth: jest.fn().mockReturnThis(),
          setOrigin: jest.fn().mockReturnThis(),
          setInteractive: jest.fn().mockReturnThis(),
          on: on.mockReturnThis(),
          setVisible: jest.fn(),
          setText: jest.fn(),
          getBounds: () => ({ centerX: 150, centerY: 100 }),
          anims: { stop: jest.fn() },
          setTexture: jest.fn(),
        };
        Object.assign(scene, {
          add: { sprite: () => display, text: () => display },
          textures: { get: () => ({ has: () => true }) },
          tweens: { killTweensOf: jest.fn(), add: jest.fn() },
        });
        Reflect.get(scene, '_onNpcUpdated')(controller.npc);
        expect(on.mock.calls[0][0]).toBe('pointerdown');
      }
      on.mock.calls[0][1]();
      expect(controller.openNpcChat).toHaveBeenCalledTimes(1);
      expect(controller.emitMovement).toHaveBeenCalledWith({
        x: 100,
        y: 100,
        rotation: 'right',
        moving: false,
      });
    });

    it.each(['near only', 'chat only', 'neither'])(
      'sends periodic movement only for NPC interaction: %s',
      condition => {
        const { scene, controller, sprite } = setup();
        const now = jest.spyOn(Date, 'now').mockReturnValue(1000);
        try {
          Object.assign(controller, {
            isNearNpc: condition === 'near only',
            npcChatOpen: condition === 'chat only',
          });
          Object.assign(scene, { _cursors: [{ left: { isDown: true } }] });
          scene.update();
          controller.emitMovement.mockClear();
          sprite.getBounds = () => ({ centerX: 90, centerY: 100 });
          now.mockReturnValue(1099);
          scene.update();
          expect(controller.emitMovement).not.toHaveBeenCalled();
          now.mockReturnValue(1100);
          scene.update();
          if (condition === 'neither') {
            expect(controller.emitMovement).not.toHaveBeenCalled();
            return;
          }
          expect(controller.emitMovement).toHaveBeenCalledTimes(1);
          expect(controller.emitMovement).toHaveBeenCalledWith({
            x: 90,
            y: 100,
            rotation: 'left',
            moving: true,
          });
        } finally {
          now.mockRestore();
        }
      },
    );
  });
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
