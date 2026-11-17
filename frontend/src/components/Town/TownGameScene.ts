import assert from 'assert';
import Phaser from 'phaser';
import PlayerController, { MOVEMENT_SPEED } from '../../classes/PlayerController';
import TownController, { isWithinNpcChatRange } from '../../classes/TownController';
import { NpcModel, PlayerLocation } from '../../types/CoveyTownSocket';
import { Callback } from '../VideoCall/VideoFrontend/types';
import Interactable from './Interactable';
import ConversationArea from './interactables/ConversationArea';
import GameArea from './interactables/GameArea';
import Transporter from './interactables/Transporter';
import ViewingArea from './interactables/ViewingArea';
import { APPEARANCE_ORDER, defaultNpcConfig } from './npc/npcDisplay';
import facingDirection from './npc/facingDirection';

// Still not sure what the right type is here... "Interactable" doesn't do it
// eslint-disable-next-line @typescript-eslint/no-explicit-any
function interactableTypeForObjectType(type: string): any {
  if (type === 'ConversationArea') {
    return ConversationArea;
  } else if (type === 'Transporter') {
    return Transporter;
  } else if (type === 'ViewingArea') {
    return ViewingArea;
  } else if (type === 'GameArea') {
    return GameArea;
  } else {
    throw new Error(`Unknown object type: ${type}`);
  }
}

/** Distance above the NPC's center of its name label */
const NPC_LABEL_OFFSET_Y = 40;
/** Distance above the NPC's center of the chat prompt, which sits just above the name label */
const NPC_PROMPT_OFFSET_Y = 66;
export const NPC_PROMPT_TEXT = 'Press [E] to Chat';

/** Texture key of the AI Town Guide's atlas (/assets/npc/npc-atlas.*) */
const NPC_ATLAS = 'npc-atlas';
/** The NPC atlas has 16x32 frames; drawn at 2x, the guide is the size of the 32x64 players */
const NPC_SPRITE_SCALE = 2;
const WALK_DIRECTIONS = ['front', 'back', 'left', 'right'] as const;

// Original inspiration and code from:
// https://medium.com/@michaelwesthadley/modular-game-worlds-in-phaser-3-tilemaps-1-958fc7e6bbd6
export default class TownGameScene extends Phaser.Scene {
  private _pendingOverlapExits = new Map<Interactable, () => void>();

  addOverlapExit(interactable: Interactable, callback: () => void) {
    this._pendingOverlapExits.set(interactable, callback);
  }

  private _players: PlayerController[] = [];

  private _npcSprite?: Phaser.GameObjects.Sprite;

  private _npcLabel?: Phaser.GameObjects.Text;

  /** Floating "Press [E] to Chat" prompt shown above the NPC while our player is near it */
  private _npcPrompt?: Phaser.GameObjects.Text;

  private _npcChatKey?: Phaser.Input.Keyboard.Key;

  private _interactables: Interactable[] = [];

  private _cursors: Phaser.Types.Input.Keyboard.CursorKeys[] = [];

  private _cursorKeys?: Phaser.Types.Input.Keyboard.CursorKeys;

  /*
   * A "captured" key doesn't send events to the browser - they are trapped by Phaser
   * When pausing the game, we uncapture all keys, and when resuming, we re-capture them.
   * This is the list of keys that are currently captured by Phaser.
   */
  private _previouslyCapturedKeys: number[] = [];

  private _lastLocation?: PlayerLocation;

  private _ready = false;

  private _paused = false;

  private _lastNpcMovementSentAt = 0;

  public coveyTownController: TownController;

  private _onGameReadyListeners: Callback[] = [];

  /**
   * Layers that the player can collide with.
   */
  private _collidingLayers: Phaser.Tilemaps.TilemapLayer[] = [];

  private _gameIsReady = new Promise<void>(resolve => {
    if (this._ready) {
      resolve();
    } else {
      this._onGameReadyListeners.push(resolve);
    }
  });

  public get gameIsReady() {
    return this._gameIsReady;
  }

  public get cursorKeys() {
    const ret = this._cursorKeys;
    if (!ret) {
      throw new Error('Unable to access cursors before game scene is loaded');
    }
    return ret;
  }

  private _resourcePathPrefix: string;

  constructor(coveyTownController: TownController, resourcePathPrefix = '') {
    super('TownGameScene');
    this._resourcePathPrefix = resourcePathPrefix;
    this.coveyTownController = coveyTownController;
    this._players = this.coveyTownController.players;
  }

  preload() {
    this.load.image(
      'Room_Builder_32x32',
      this._resourcePathPrefix + '/assets/tilesets/Room_Builder_32x32.png',
    );
    this.load.image(
      '22_Museum_32x32',
      this._resourcePathPrefix + '/assets/tilesets/22_Museum_32x32.png',
    );
    this.load.image(
      '5_Classroom_and_library_32x32',
      this._resourcePathPrefix + '/assets/tilesets/5_Classroom_and_library_32x32.png',
    );
    this.load.image(
      '12_Kitchen_32x32',
      this._resourcePathPrefix + '/assets/tilesets/12_Kitchen_32x32.png',
    );
    this.load.image(
      '1_Generic_32x32',
      this._resourcePathPrefix + '/assets/tilesets/1_Generic_32x32.png',
    );
    this.load.image(
      '13_Conference_Hall_32x32',
      this._resourcePathPrefix + '/assets/tilesets/13_Conference_Hall_32x32.png',
    );
    this.load.image(
      '14_Basement_32x32',
      this._resourcePathPrefix + '/assets/tilesets/14_Basement_32x32.png',
    );
    this.load.image(
      '16_Grocery_store_32x32',
      this._resourcePathPrefix + '/assets/tilesets/16_Grocery_store_32x32.png',
    );
    this.load.tilemapTiledJSON('map', this._resourcePathPrefix + '/assets/tilemaps/indoors.json');
    this.load.atlas(
      'atlas',
      this._resourcePathPrefix + '/assets/atlas/atlas.png',
      this._resourcePathPrefix + '/assets/atlas/atlas.json',
    );
    this.load.atlas(
      NPC_ATLAS,
      this._resourcePathPrefix + '/assets/npc/npc-atlas.png',
      this._resourcePathPrefix + '/assets/npc/npc-atlas.json',
    );
  }

  /**
   * Prefix of the NPC's frames and walk animations in the NPC atlas: its appearance ID, or the
   * default model's if the atlas has no frames for it.
   */
  private _npcSpritePrefix(npc: NpcModel): string {
    return this.textures.get(NPC_ATLAS).has(`${npc.appearance}-front`)
      ? npc.appearance
      : defaultNpcConfig.appearance;
  }

  /** Displays the latest NPC position received from the server. */
  private _onNpcUpdated = (npc: NpcModel | undefined): void => {
    if (!npc) {
      this._removeNpcDisplay();
      return;
    }

    const { location } = npc;
    const prefix = this._npcSpritePrefix(npc);

    if (!this._npcSprite) {
      this._npcSprite = this.add
        .sprite(location.x, location.y, NPC_ATLAS, `${prefix}-${location.rotation}`)
        .setScale(NPC_SPRITE_SCALE)
        .setDepth(6);

      this._npcLabel = this.add
        .text(location.x, location.y - NPC_LABEL_OFFSET_Y, npc.name, {
          font: '18px monospace',
          color: '#ffffff',
          backgroundColor: '#202530',
        })
        .setOrigin(0.5, 1)
        .setDepth(20);

      this._npcPrompt = this.add
        .text(location.x, location.y - NPC_PROMPT_OFFSET_Y, NPC_PROMPT_TEXT, {
          font: '16px monospace',
          color: '#1a202c',
          backgroundColor: '#fefcbf',
          padding: { x: 8, y: 4 },
        })
        .setOrigin(0.5, 1)
        .setDepth(25)
        .setInteractive({ useHandCursor: true })
        .on('pointerdown', () => this._tryOpenNpcChat());
      this._refreshNpcPrompt();
    }

    const sprite = this._npcSprite;
    const label = this._npcLabel;
    if (!label) {
      return;
    }

    label.setText(npc.name);

    if (location.moving) {
      sprite.anims.play(`${prefix}-${location.rotation}-walk`, true);
    } else {
      sprite.anims.stop();
      sprite.setTexture(NPC_ATLAS, `${prefix}-${location.rotation}`);
    }

    // Replace the previous smoothing animation with the newest server position.
    this.tweens.killTweensOf(sprite);
    this.tweens.add({
      targets: sprite,
      x: location.x,
      y: location.y,
      duration: 100,
      ease: 'Linear',
      onUpdate: () => {
        label.setPosition(sprite.x, sprite.y - NPC_LABEL_OFFSET_Y);
        this._npcPrompt?.setPosition(sprite.x, sprite.y - NPC_PROMPT_OFFSET_Y);
      },
    });
  };

  /** Removes the NPC's sprite, label, and smoothing animation. */
  private _removeNpcDisplay(): void {
    if (this._npcSprite) {
      this.tweens.killTweensOf(this._npcSprite);
    }
    this._npcSprite?.destroy();
    this._npcSprite = undefined;
    this._npcLabel?.destroy();
    this._npcLabel = undefined;
    this._npcPrompt?.destroy();
    this._npcPrompt = undefined;
  }

  /** Shows the chat prompt only while our player is near the NPC and not already chatting */
  private _refreshNpcPrompt = (): void => {
    this._npcPrompt?.setVisible(
      this.coveyTownController.isNearNpc && !this.coveyTownController.npcChatOpen,
    );
  };

  /** Opens the NPC chat when the player presses E or clicks the prompt while it is showing */
  private _tryOpenNpcChat = (): void => {
    if (this._paused || this.coveyTownController.paused) {
      return;
    }
    // E is not captured, so ignore it while the player is typing in a text field elsewhere
    const active = document.activeElement;
    if (
      active instanceof HTMLInputElement ||
      active instanceof HTMLTextAreaElement ||
      (active instanceof HTMLElement && active.isContentEditable)
    ) {
      return;
    }
    if (
      this.coveyTownController.npcChatOpen ||
      !this.coveyTownController.isNearNpc ||
      !this.coveyTownController.npc
    )
      return;
    this._sendFreshLocationBeforeOpeningNpcChat();
    this.coveyTownController.openNpcChat();
  };

  /**
   * Stops and turns once, then sends our current center before npcChatStarted on the same socket.
   *
   * Periodic nearby movement can still lag behind the current frame. This immediate snapshot
   * ensures the range check sees the opening position, even before the first update.
   */
  private _sendFreshLocationBeforeOpeningNpcChat(): void {
    if (this.coveyTownController.npcChatOpen || !this.coveyTownController.isNearNpc) {
      return;
    }
    const sprite = this.coveyTownController.ourPlayer.gameObjects?.sprite;
    if (!sprite) {
      return;
    }
    const npcBounds = this._npcSprite?.getBounds();
    const npc = npcBounds
      ? { x: npcBounds.centerX, y: npcBounds.centerY }
      : this.coveyTownController.npc?.location;
    if (!npc) return;
    const bounds = sprite.getBounds();
    const center = { x: bounds.centerX, y: bounds.centerY };
    const rotation = facingDirection(
      { ...this.coveyTownController.ourPlayer.location, ...this._lastLocation, ...center },
      npc,
    );
    (sprite.body as Phaser.Physics.Arcade.Body).setVelocity(0);
    sprite.anims.stop();
    sprite.setTexture('atlas', `misa-${rotation}`);
    this._lastLocation = { ...center, rotation, moving: false };
    this.coveyTownController.emitMovement(this._lastLocation);
  }

  /** Binds E to the same opening path used by the clickable prompt. */
  private _bindNpcChatKey(): void {
    assert(this.input.keyboard);
    this._npcChatKey = this.input.keyboard.addKey(Phaser.Input.Keyboard.KeyCodes.E, false);
    this._npcChatKey.on('down', this._tryOpenNpcChat);
  }

  /** Tells the controller whether our player is within chatting range of the NPC */
  private _updateNpcProximity(): void {
    const ourSprite = this.coveyTownController.ourPlayer.gameObjects?.sprite;
    const npcSprite = this._npcSprite;
    this.coveyTownController.setNearNpc(
      ourSprite !== undefined &&
        npcSprite !== undefined &&
        isWithinNpcChatRange(ourSprite.getCenter(), npcSprite.getCenter()),
    );
  }

  /** Removes the NPC listener and display when this scene closes. */
  private _cleanupNpc = (): void => {
    this.coveyTownController.removeListener('npcUpdated', this._onNpcUpdated);
    this.coveyTownController.removeListener('npcProximityChange', this._refreshNpcPrompt);
    this.coveyTownController.removeListener('npcChatChanged', this._refreshNpcPrompt);
    this._npcChatKey?.off('down', this._tryOpenNpcChat);
    this._npcChatKey = undefined;
    this.events.off(Phaser.Scenes.Events.SHUTDOWN, this._cleanupNpc);
    this.events.off(Phaser.Scenes.Events.DESTROY, this._cleanupNpc);
    this._removeNpcDisplay();
  };

  updatePlayers(players: PlayerController[]) {
    //Make sure that each player has sprites
    players.map(eachPlayer => this.createPlayerSprites(eachPlayer));

    // Remove disconnected players from board
    const disconnectedPlayers = this._players.filter(
      player => !players.find(p => p.id === player.id),
    );

    disconnectedPlayers.forEach(disconnectedPlayer => {
      if (disconnectedPlayer.gameObjects) {
        const { sprite, label } = disconnectedPlayer.gameObjects;
        if (sprite && label) {
          sprite.destroy();
          label.destroy();
        }
      }
    });
    // Remove disconnected players from list
    this._players = players;
  }

  getNewMovementDirection() {
    if (this._cursors.find(keySet => keySet.left?.isDown)) {
      return 'left';
    }
    if (this._cursors.find(keySet => keySet.right?.isDown)) {
      return 'right';
    }
    if (this._cursors.find(keySet => keySet.down?.isDown)) {
      return 'front';
    }
    if (this._cursors.find(keySet => keySet.up?.isDown)) {
      return 'back';
    }
    return undefined;
  }

  moveOurPlayerTo(destination: Partial<PlayerLocation>) {
    const gameObjects = this.coveyTownController.ourPlayer.gameObjects;
    if (!gameObjects) {
      throw new Error('Unable to move player without game objects created first');
    }
    if (!this._lastLocation) {
      this._lastLocation = { moving: false, rotation: 'front', x: 0, y: 0 };
    }
    if (destination.x !== undefined) {
      gameObjects.sprite.x = destination.x;
      this._lastLocation.x = destination.x;
    }
    if (destination.y !== undefined) {
      gameObjects.sprite.y = destination.y;
      this._lastLocation.y = destination.y;
    }
    if (destination.moving !== undefined) {
      this._lastLocation.moving = destination.moving;
    }
    if (destination.rotation !== undefined) {
      this._lastLocation.rotation = destination.rotation;
    }
    this.coveyTownController.emitMovement(this._lastLocation);
  }

  update() {
    if (this._paused) {
      return;
    }
    const gameObjects = this.coveyTownController.ourPlayer.gameObjects;
    if (gameObjects && this._cursors) {
      const prevVelocity = gameObjects.sprite.body.velocity.clone();
      const body = gameObjects.sprite.body as Phaser.Physics.Arcade.Body;

      // Stop any previous movement from the last frame
      body.setVelocity(0);

      const primaryDirection = this.getNewMovementDirection();
      switch (primaryDirection) {
        case 'left':
          body.setVelocityX(-MOVEMENT_SPEED);
          gameObjects.sprite.anims.play('misa-left-walk', true);
          break;
        case 'right':
          body.setVelocityX(MOVEMENT_SPEED);
          gameObjects.sprite.anims.play('misa-right-walk', true);
          break;
        case 'front':
          body.setVelocityY(MOVEMENT_SPEED);
          gameObjects.sprite.anims.play('misa-front-walk', true);
          break;
        case 'back':
          body.setVelocityY(-MOVEMENT_SPEED);
          gameObjects.sprite.anims.play('misa-back-walk', true);
          break;
        default:
          // Not moving
          gameObjects.sprite.anims.stop();
          // If we were moving, pick and idle frame to use
          if (prevVelocity.x < 0) {
            gameObjects.sprite.setTexture('atlas', 'misa-left');
          } else if (prevVelocity.x > 0) {
            gameObjects.sprite.setTexture('atlas', 'misa-right');
          } else if (prevVelocity.y < 0) {
            gameObjects.sprite.setTexture('atlas', 'misa-back');
          } else if (prevVelocity.y > 0) gameObjects.sprite.setTexture('atlas', 'misa-front');
          break;
      }

      // Normalize and scale the velocity so that player can't move faster along a diagonal
      gameObjects.sprite.body.velocity.normalize().scale(MOVEMENT_SPEED);

      const isMoving = primaryDirection !== undefined;
      gameObjects.label.setX(body.x);
      gameObjects.label.setY(body.y - 20);
      const x = gameObjects.sprite.getBounds().centerX;
      const y = gameObjects.sprite.getBounds().centerY;
      //Move the sprite
      if (
        !this._lastLocation ||
        (isMoving && this._lastLocation.rotation !== primaryDirection) ||
        this._lastLocation.moving !== isMoving ||
        (isMoving &&
          Date.now() - this._lastNpcMovementSentAt >= 100 &&
          (this.coveyTownController.npcChatOpen || this.coveyTownController.isNearNpc))
      ) {
        if (!this._lastLocation) {
          this._lastLocation = {
            x,
            y,
            rotation: primaryDirection || 'front',
            moving: isMoving,
          };
        }
        this._lastLocation.x = x;
        this._lastLocation.y = y;
        this._lastLocation.rotation = primaryDirection || this._lastLocation.rotation || 'front';
        this._lastLocation.moving = isMoving;
        this._pendingOverlapExits.forEach((cb, interactable) => {
          if (
            !Phaser.Geom.Rectangle.Overlaps(
              interactable.getBounds(),
              gameObjects.sprite.getBounds(),
            )
          ) {
            this._pendingOverlapExits.delete(interactable);
            cb();
          }
        });
        this.coveyTownController.emitMovement(this._lastLocation);
        this._lastNpcMovementSentAt = Date.now();
      }

      this._updateNpcProximity();

      //Update the location for the labels of all of the other players
      for (const player of this._players) {
        if (player.gameObjects?.label && player.gameObjects?.sprite.body) {
          player.gameObjects.label.setX(player.gameObjects.sprite.body.x);
          player.gameObjects.label.setY(player.gameObjects.sprite.body.y - 20);
        }
      }
    }
  }

  private _map?: Phaser.Tilemaps.Tilemap;

  public get map(): Phaser.Tilemaps.Tilemap {
    const map = this._map;
    if (!map) {
      throw new Error('Cannot access map before it is initialized');
    }
    return map;
  }

  getInteractables(): Interactable[] {
    const typedObjects = this.map.filterObjects('Objects', obj => obj.type !== '');
    assert(typedObjects);
    const gameObjects = this.map.createFromObjects(
      'Objects',
      typedObjects.map(obj => ({
        id: obj.id,
        classType: interactableTypeForObjectType(obj.type),
      })),
    );

    return gameObjects as Interactable[];
  }

  create() {
    this._map = this.make.tilemap({ key: 'map' });

    /* Parameters are the name you gave the tileset in Tiled and then the key of the
         tileset image in Phaser's cache (i.e. the name you used in preload)
         */
    const tileset = [
      'Room_Builder_32x32',
      '22_Museum_32x32',
      '5_Classroom_and_library_32x32',
      '12_Kitchen_32x32',
      '1_Generic_32x32',
      '13_Conference_Hall_32x32',
      '14_Basement_32x32',
      '16_Grocery_store_32x32',
    ].map(v => {
      const ret = this.map.addTilesetImage(v);
      assert(ret);
      return ret;
    });

    this._collidingLayers = [];
    // Parameters: layer name (or index) from Tiled, tileset, x, y
    const belowLayer = this.map.createLayer('Below Player', tileset, 0, 0);
    assert(belowLayer);
    belowLayer.setDepth(-10);
    const wallsLayer = this.map.createLayer('Walls', tileset, 0, 0);
    const onTheWallsLayer = this.map.createLayer('On The Walls', tileset, 0, 0);
    assert(wallsLayer);
    assert(onTheWallsLayer);
    wallsLayer.setCollisionByProperty({ collides: true });
    onTheWallsLayer.setCollisionByProperty({ collides: true });

    const worldLayer = this.map.createLayer('World', tileset, 0, 0);
    assert(worldLayer);
    worldLayer.setCollisionByProperty({ collides: true });
    const aboveLayer = this.map.createLayer('Above Player', tileset, 0, 0);
    assert(aboveLayer);
    aboveLayer.setCollisionByProperty({ collides: true });

    const veryAboveLayer = this.map.createLayer('Very Above Player', tileset, 0, 0);
    assert(veryAboveLayer);
    /* By default, everything gets depth sorted on the screen in the order we created things.
         Here, we want the "Above Player" layer to sit on top of the player, so we explicitly give
         it a depth. Higher depths will sit on top of lower depth objects.
         */
    worldLayer.setDepth(5);
    aboveLayer.setDepth(10);
    veryAboveLayer.setDepth(15);

    // Object layers in Tiled let you embed extra info into a map - like a spawn point or custom
    // collision shapes. In the tmx file, there's an object layer with a point named "Spawn Point"
    const spawnPoint = this.map.findObject(
      'Objects',
      obj => obj.name === 'Spawn Point',
    ) as unknown as Phaser.GameObjects.Components.Transform;

    const labels = this.map.filterObjects('Objects', obj => obj.name === 'label');
    labels?.forEach(label => {
      if (label.x && label.y) {
        this.add.text(label.x, label.y, label.text.text, {
          color: '#FFFFFF',
          backgroundColor: '#000000',
        });
      }
    });
    assert(this.input.keyboard);
    this._cursorKeys = this.input.keyboard.createCursorKeys();
    this._cursors.push(this._cursorKeys);
    this._cursors.push(
      this.input.keyboard.addKeys(
        {
          up: Phaser.Input.Keyboard.KeyCodes.W,
          down: Phaser.Input.Keyboard.KeyCodes.S,
          left: Phaser.Input.Keyboard.KeyCodes.A,
          right: Phaser.Input.Keyboard.KeyCodes.D,
        },
        false,
      ) as Phaser.Types.Input.Keyboard.CursorKeys,
    );
    this._cursors.push(
      this.input.keyboard.addKeys(
        {
          up: Phaser.Input.Keyboard.KeyCodes.H,
          down: Phaser.Input.Keyboard.KeyCodes.J,
          left: Phaser.Input.Keyboard.KeyCodes.K,
          right: Phaser.Input.Keyboard.KeyCodes.L,
        },
        false,
      ) as Phaser.Types.Input.Keyboard.CursorKeys,
    );

    // Create a sprite with physics enabled via the physics system. The image used for the sprite
    // has a bit of whitespace, so I'm using setSize & setOffset to control the size of the
    // player's body.
    const sprite = this.physics.add
      .sprite(spawnPoint.x, spawnPoint.y, 'atlas', 'misa-front')
      .setSize(30, 40)
      .setOffset(0, 24)
      .setDepth(6);
    const label = this.add
      .text(spawnPoint.x, spawnPoint.y - 20, '(You)', {
        font: '18px monospace',
        color: '#000000',
        // padding: {x: 20, y: 10},
        backgroundColor: '#ffffff',
      })
      .setDepth(6);
    this.coveyTownController.ourPlayer.gameObjects = {
      sprite,
      label,
      locationManagedByGameScene: true,
    };

    this._interactables = this.getInteractables();

    this.moveOurPlayerTo({ rotation: 'front', moving: false, x: spawnPoint.x, y: spawnPoint.y });

    // Watch the player and worldLayer for collisions, for the duration of the scene:
    this._collidingLayers.push(worldLayer);
    this._collidingLayers.push(wallsLayer);
    this._collidingLayers.push(aboveLayer);
    this._collidingLayers.push(onTheWallsLayer);
    this._collidingLayers.forEach(layer => this.physics.add.collider(sprite, layer));

    // Create the player's walking animations from the texture atlas. These are stored in the global
    // animation manager so any sprite can access them.
    const { anims } = this;
    anims.create({
      key: 'misa-left-walk',
      frames: anims.generateFrameNames('atlas', {
        prefix: 'misa-left-walk.',
        start: 0,
        end: 3,
        zeroPad: 3,
      }),
      frameRate: 10,
      repeat: -1,
    });
    anims.create({
      key: 'misa-right-walk',
      frames: anims.generateFrameNames('atlas', {
        prefix: 'misa-right-walk.',
        start: 0,
        end: 3,
        zeroPad: 3,
      }),
      frameRate: 10,
      repeat: -1,
    });
    anims.create({
      key: 'misa-front-walk',
      frames: anims.generateFrameNames('atlas', {
        prefix: 'misa-front-walk.',
        start: 0,
        end: 3,
        zeroPad: 3,
      }),
      frameRate: 10,
      repeat: -1,
    });
    anims.create({
      key: 'misa-back-walk',
      frames: anims.generateFrameNames('atlas', {
        prefix: 'misa-back-walk.',
        start: 0,
        end: 3,
        zeroPad: 3,
      }),
      frameRate: 10,
      repeat: -1,
    });
    // The AI Town Guide's walks, one set per character model (e.g. 'cozy-guide-male-left-walk')
    APPEARANCE_ORDER.forEach(appearance =>
      WALK_DIRECTIONS.forEach(direction =>
        anims.create({
          key: `${appearance}-${direction}-walk`,
          frames: anims.generateFrameNames(NPC_ATLAS, {
            prefix: `${appearance}-${direction}-walk.`,
            start: 0,
            end: 3,
            zeroPad: 3,
          }),
          frameRate: 10,
          repeat: -1,
        }),
      ),
    );

    const camera = this.cameras.main;
    camera.startFollow(this.coveyTownController.ourPlayer.gameObjects.sprite);
    camera.setBounds(0, 0, this.map.widthInPixels, this.map.heightInPixels);

    // Help text that has a "fixed" position on the screen
    this.add
      .text(16, 16, `Arrow keys to move`, {
        font: '18px monospace',
        color: '#000000',
        padding: {
          x: 20,
          y: 10,
        },
        backgroundColor: '#ffffff',
      })
      .setScrollFactor(0)
      .setDepth(30);

    this._ready = true;
    this.updatePlayers(this.coveyTownController.players);
    // Call any listeners that are waiting for the game to be initialized
    this._onGameReadyListeners.forEach(listener => listener());
    this._onGameReadyListeners = [];
    this.coveyTownController.addListener('playersChanged', players => this.updatePlayers(players));

    // Listen after the atlas and walking animations are ready.
    this.coveyTownController.removeListener('npcUpdated', this._onNpcUpdated);
    this.coveyTownController.addListener('npcUpdated', this._onNpcUpdated);
    this.coveyTownController.removeListener('npcProximityChange', this._refreshNpcPrompt);
    this.coveyTownController.addListener('npcProximityChange', this._refreshNpcPrompt);
    this.coveyTownController.removeListener('npcChatChanged', this._refreshNpcPrompt);
    this.coveyTownController.addListener('npcChatChanged', this._refreshNpcPrompt);
    // Not captured (false), so the E key still reaches text fields when the game is paused
    this._bindNpcChatKey();
    this.events.once(Phaser.Scenes.Events.SHUTDOWN, this._cleanupNpc);
    this.events.once(Phaser.Scenes.Events.DESTROY, this._cleanupNpc);

    // Display the current snapshot, including when joining an active patrol.
    this._onNpcUpdated(this.coveyTownController.npc);
  }

  createPlayerSprites(player: PlayerController) {
    if (!player.gameObjects) {
      const sprite = this.physics.add
        .sprite(player.location.x, player.location.y, 'atlas', 'misa-front')
        .setSize(30, 40)
        .setOffset(0, 24);
      const label = this.add.text(
        player.location.x,
        player.location.y - 20,
        player === this.coveyTownController.ourPlayer ? '(You)' : player.userName,
        {
          font: '18px monospace',
          color: '#000000',
          // padding: {x: 20, y: 10},
          backgroundColor: '#ffffff',
        },
      );
      player.gameObjects = {
        sprite,
        label,
        locationManagedByGameScene: false,
      };
      this._collidingLayers.forEach(layer => this.physics.add.collider(sprite, layer));
    }
  }

  pause() {
    if (!this._paused) {
      this._paused = true;
      const gameObjects = this.coveyTownController.ourPlayer.gameObjects;
      if (gameObjects) {
        gameObjects.sprite.anims.stop();
        const body = gameObjects.sprite.body as Phaser.Physics.Arcade.Body;
        body.setVelocity(0);
      }
      assert(this.input.keyboard);
      this._previouslyCapturedKeys = this.input.keyboard.getCaptures();
      this.input.keyboard.clearCaptures();
    }
  }

  resume() {
    if (this._paused) {
      this._paused = false;
      if (this.input && this.input.keyboard) {
        this.input.keyboard.addCapture(this._previouslyCapturedKeys);
      }
      this._previouslyCapturedKeys = [];
    }
  }
}
