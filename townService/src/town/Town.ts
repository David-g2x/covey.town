import { ITiledMap, ITiledMapObjectLayer } from '@jonbell/tiled-map-type-guard';
import { nanoid } from 'nanoid';
import { performance } from 'perf_hooks';
import { BroadcastOperator } from 'socket.io';
import InvalidParametersError from '../lib/InvalidParametersError';
import IVideoClient from '../lib/IVideoClient';
import Player from '../lib/Player';
import AgoraVideo from '../lib/AgoraVideo';
import { isViewingArea } from '../TestUtils';
import {
  ChatMessage,
  ConversationArea as ConversationAreaModel,
  CoveyTownSocket,
  Interactable,
  InteractableCommand,
  InteractableCommandBase,
  InteractableID,
  NpcActivityState,
  NpcID,
  NpcModel,
  NpcConfig,
  NpcConfigInput,
  PlayerID,
  PlayerLocation,
  ServerToClientEvents,
  SocketData,
  ViewingArea as ViewingAreaModel,
} from '../types/CoveyTownSocket';
import { logChatDebug, logError } from '../Utils';
import ConversationArea from './ConversationArea';
import ConversationChatBuffer, {
  ConversationChatBufferView,
  StampedChatMessage,
} from './ConversationChatBuffer';
import GameAreaFactory from './games/GameAreaFactory';
import InteractableArea from './InteractableArea';
import Npc from './Npc';
import facingDirection from './NpcFacing';
import NpcPatrol, { defaultNpcWaypoints, NPC_PATROL_SPEED, NPC_PATROL_PAUSE_MS } from './NpcPatrol';
import NpcAreaConfig, { fallbackAreaConfig, loadAreaConfig } from './npc/NpcAreaConfig';
import NpcTurnLimiter, { RefundTurn } from './npc/NpcTurnLimiter';
import { resolveNpcConfig } from './NpcConfig';
import ViewingArea from './ViewingArea';

/** One map tile, in pixels. Matches TILE_SIZE_PX in the frontend's TownController. */
const TILE_SIZE_PX = 32;

/**
 * How close a player must be to the NPC to chat with it, center to center in pixels.
 *
 * Both sides measure the same thing: the client compares `getCenter()` of the two sprites, and
 * both sprites are created with Phaser's default (0.5, 0.5) origin, so each sprite's center is
 * exactly the `x`/`y` the client sends in `playerMovement` and the server stores for the NPC.
 * There is no sprite-center vs. top-left mismatch to correct for.
 */
export const NPC_CHAT_RADIUS_PX = 3 * TILE_SIZE_PX;

/**
 * Slack added to {@link NPC_CHAT_RADIUS_PX} on the server only.
 *
 * The client's own check can disagree with the server's by a few pixels at the boundary, because
 * the client tweens the NPC sprite toward each broadcast position over 100ms and so compares
 * against a position slightly behind the server's, and because a player's `playerMovement` is in
 * flight while they keep walking. Without this slack a player standing right on the line could
 * see the prompt, open the chat, and have the server reject it. Half a tile is well under the
 * distance that reads as "next to the NPC" on screen.
 */
export const NPC_CHAT_RADIUS_TOLERANCE_PX = TILE_SIZE_PX / 2;

/**
 * The Town class implements the logic for each town: managing the various events that
 * can occur (e.g. joining a town, moving, leaving a town)
 */
export default class Town {
  get capacity(): number {
    return this._capacity;
  }

  set isPubliclyListed(value: boolean) {
    this._isPubliclyListed = value;
    this._broadcastEmitter.emit('townSettingsUpdated', { isPubliclyListed: value });
  }

  get isPubliclyListed(): boolean {
    return this._isPubliclyListed;
  }

  get townUpdatePassword(): string {
    return this._townUpdatePassword;
  }

  get players(): Player[] {
    return this._players;
  }

  get occupancy(): number {
    return this.players.length;
  }

  get friendlyName(): string {
    return this._friendlyName;
  }

  set friendlyName(value: string) {
    this._friendlyName = value;
    this._broadcastEmitter.emit('townSettingsUpdated', { friendlyName: value });
  }

  get townID(): string {
    return this._townID;
  }

  /**
   * The video provider's public client ID, which the browser needs alongside its token.
   *
   * Agora reports its App ID here. Sending it from the server means the frontend cannot be
   * pointed at a different Agora project than the one that signed the token. A provider that
   * needs no such value leaves `publicAppId` unimplemented and this reports undefined.
   */
  get videoAppId(): string | undefined {
    return this._videoClient.publicAppId?.();
  }

  get interactables(): InteractableArea[] {
    return this._interactables;
  }

  /**
   * This town's area-to-zone map, used to tell a player which part of the town an activity is
   * in and which areas the guide may mention. Set when the town reads its tilemap; a town with
   * no areas yet has the empty fallback.
   */
  get npcAreaConfig(): NpcAreaConfig {
    return this._npcAreaConfig;
  }

  /**
   * This town's AI Town Guide configuration. Server-side only: clients receive the public
   * `NpcModel` instead.
   *
   * @returns a copy, so that callers can not modify this town's stored configuration
   */
  get npcConfig(): NpcConfig {
    return { ...this._npcConfig };
  }

  /** The list of players currently in the town * */
  private _players: Player[] = [];

  /**
   * The videoClient that this CoveyTown will use to provision video resources.
   *
   * Agora is the only provider. The type stays `IVideoClient` rather than `AgoraVideo` so that
   * swapping providers again stays a one-line change here, but nothing selects between them at
   * runtime: a half-configured fallback is worse than no fallback, because it fails at join time
   * on a machine nobody is watching.
   */
  private _videoClient: IVideoClient = AgoraVideo.getInstance();

  private _interactables: InteractableArea[] = [];

  private readonly _townID: string;

  private _friendlyName: string;

  private readonly _townUpdatePassword: string;

  private _isPubliclyListed: boolean;

  private _capacity: number;

  private _broadcastEmitter: BroadcastOperator<ServerToClientEvents, SocketData>;

  private _connectedSockets: Set<CoveyTownSocket> = new Set();

  /* Each connected player's own socket, used to deliver conversation-area chat privately to occupants */
  private _socketsByPlayerID: Map<string, CoveyTownSocket> = new Map();

  private _chatMessages: ChatMessage[] = [];

  /** Runtime state, initialized separately from the town's creation-time configuration. */
  private _npc?: Npc;

  /** Tracks this town's progress along the NPC route. */
  private _npcPatrol?: NpcPatrol;

  /** Stores the timer so we can prevent duplicates and stop it later. */
  private _npcPatrolTimer?: ReturnType<typeof setInterval>;

  /** Players currently chatting with this town's NPC. The NPC stops while this is non-empty. */
  private _npcChatters: Set<PlayerID> = new Set();

  /**
   * Whether the patrol timer was running when the first chatter paused it, so that releasing the
   * NPC restarts the patrol only for a town that was actually patrolling.
   */
  private _npcPatrolWasRunningBeforeChat = false;

  /** Each player's turns in their current conversation with the guide (the 8-turn cap) */
  private _npcTurns = new NpcTurnLimiter();

  /** Area-to-zone map for this town's tilemap; replaced by initializeFromMap */
  private _npcAreaConfig: NpcAreaConfig = fallbackAreaConfig([]);

  /** Resolved configuration of this town's AI Town Guide; never sent to clients as-is */
  private _npcConfig: NpcConfig;

  private _conversationChatBuffer: ConversationChatBuffer;

  /** Server clock, shared with the chat buffer so stamped times and entry times agree */
  private readonly _clock: () => number;

  /**
   * Per-area text chat history, used to build catch-up summaries.
   *
   * Read-only: the session lifecycle is driven from this town's interactable entry and exit
   * paths, so `startSession`, `clear`, `recordEntry` and `recordExit` are not reachable from
   * outside. Messages go in through `captureStampedMessage`.
   */
  get conversationChatBuffer(): ConversationChatBufferView {
    return this._conversationChatBuffer;
  }

  /**
   * Records a message the **server** stamped against its conversation area, if that area has a
   * live chat session.
   *
   * Task 2.10 (#25) calls this from the `chatMessage` socket handler, so it never throws: a
   * message can legitimately arrive for an area with no session (a conversation area whose
   * topic was never set, a viewing or game area, or an area that emptied and was cleared
   * between the client sending and the server receiving), and socket.io does not catch an
   * exception thrown inside a handler.
   *
   * @param areaID the area the message was sent in
   * @param message a message whose author and timestamp the server set; never a client payload
   * @returns true if the message was kept, false if it was dropped for having no session
   */
  public captureStampedMessage(areaID: InteractableID, message: StampedChatMessage): boolean {
    if (!this._conversationChatBuffer.hasSession(areaID)) {
      return false;
    }
    this._conversationChatBuffer.captureMessage(areaID, message);
    return true;
  }

  constructor(
    friendlyName: string,
    isPubliclyListed: boolean,
    townID: string,
    broadcastEmitter: BroadcastOperator<ServerToClientEvents, SocketData>,
    npcConfig?: NpcConfigInput,
    clock: () => number = Date.now,
  ) {
    this._townID = townID;
    this._capacity = 50;
    this._townUpdatePassword = nanoid(24);
    this._isPubliclyListed = isPubliclyListed;
    this._friendlyName = friendlyName;
    this._broadcastEmitter = broadcastEmitter;
    this._npcConfig = resolveNpcConfig(npcConfig);
    this._clock = clock;
    this._conversationChatBuffer = new ConversationChatBuffer(clock);
  }

  /**
   * Records that a player entered an area, if it is a conversation area with a live session.
   * Call after the area's occupants have been updated.
   */
  private _onInteractableEntry(area: InteractableArea, player: Player): void {
    if (area instanceof ConversationArea) {
      this._conversationChatBuffer.recordEntry(area.id, player.id);
    }
  }

  /**
   * Records that a player left an area and, when that was the area's last occupant, ends the
   * session: the history is deleted and every client is told the area's chat was cleared.
   *
   * Call *after* `area.remove(player)`, so that the occupant count is up to date.
   */
  private _onInteractableExit(area: InteractableArea, player: Player): void {
    if (!(area instanceof ConversationArea)) {
      return;
    }
    this._conversationChatBuffer.recordExit(area.id, player.id);
    if (area.occupants.length === 0 && this._conversationChatBuffer.hasSession(area.id)) {
      this._conversationChatBuffer.clear(area.id);
      this._broadcastEmitter.emit('conversationAreaChatCleared', area.id);
    }
  }

  /**
   * Initializes the NPC's server-defined runtime state. Configuration belongs to the town.
   */
  public initializeNpc(model: Pick<NpcModel, 'id' | 'location' | 'state'>): void {
    if (this._npc) {
      throw new Error('NPC has already been initialized for this town');
    }

    this._npc = new Npc(model);
    this._broadcastEmitter.emit('npcUpdated', this._npc.toModel(this._npcConfig));
  }

  /**
   * Combines the town's configuration with a copy of the NPC's runtime state.
   */
  public get npc(): NpcModel | undefined {
    return this._npc?.toModel(this._npcConfig);
  }

  /** Prepares the NPC's route without starting a timer. */
  public initializeNpcPatrol(): void {
    if (!this._npc) {
      throw new Error('Town has not initialized NPC');
    }

    // Keep the current progress if the patrol already exists.
    if (this._npcPatrol) {
      return;
    }

    const { location } = this._npc.toModel(this._npcConfig);
    const start = defaultNpcWaypoints[0];

    // Spawning must place the NPC at the start of its route.
    if (location.x !== start.x || location.y !== start.y) {
      throw new Error('NPC must spawn at the first patrol checkpoint');
    }

    this._npcPatrol = new NpcPatrol(defaultNpcWaypoints, NPC_PATROL_SPEED, NPC_PATROL_PAUSE_MS);
  }

  /** Starts automatic patrol updates. */
  public startNpcPatrol(): void {
    if (this._npcPatrolTimer !== undefined) {
      return;
    }

    this.initializeNpcPatrol();
    let lastUpdateMs = performance.now();

    // Check movement every 100 milliseconds.
    this._npcPatrolTimer = setInterval(() => {
      const nowMs = performance.now();
      const elapsedMs = nowMs - lastUpdateMs;
      lastUpdateMs = nowMs;

      this.advanceNpcPatrol(elapsedMs);
    }, 100);
    // A patrol must not keep an otherwise idle server process alive.
    this._npcPatrolTimer.unref();
  }

  /** Stops automatic updates without resetting the route. */
  public stopNpcPatrol(): void {
    if (this._npcPatrolTimer !== undefined) {
      clearInterval(this._npcPatrolTimer);
      this._npcPatrolTimer = undefined;
    }
  }

  /** Calculates the next position and broadcasts it if anything changed. */
  public advanceNpcPatrol(elapsedMs: number): void {
    if (!this._npc || !this._npcPatrol) {
      throw new Error('Town has not initialized NPC patrol');
    }

    const current = this._npc.toModel(this._npcConfig);
    const next = this._npcPatrol.advance(elapsedMs);

    // Indicators for when an update is necessary
    if (
      current.location.x !== next.x ||
      current.location.y !== next.y ||
      current.location.rotation !== next.rotation ||
      current.location.moving !== next.moving ||
      current.location.interactableID !== next.interactableID ||
      current.state !== 'patrolling'
    ) {
      this.updateNpcMovement(next, 'patrolling');
    }
  }

  /**
   * Stores the NPC's latest server-calculated position and movement state.
   */
  public updateNpcMovement(location: PlayerLocation, state: NpcActivityState): void {
    if (!this._npc) {
      throw new Error('Town has not initialized NPC');
    }

    this._npc.updateMovement(location, state);
    this._broadcastEmitter.emit('npcUpdated', this._npc.toModel(this._npcConfig));
  }

  /** Players currently chatting with this town's NPC, for tests and for later NPC work. */
  public get npcChatterIDs(): ReadonlySet<PlayerID> {
    return this._npcChatters;
  }

  /**
   * Takes one of a player's turns with the guide, for a message it is about to answer. The count
   * starts over whenever the player's chat with the guide starts or ends.
   *
   * @param playerID the player sending the message
   * @returns a function that gives the turn back if the guide fails to answer, or undefined if
   *          the player has used all their turns in this conversation
   */
  public takeNpcTurn(playerID: PlayerID): RefundTurn | undefined {
    return this._npcTurns.takeTurn(playerID);
  }

  /** How many turns a player has used in their current conversation with the guide */
  public npcTurnsUsed(playerID: PlayerID): number {
    return this._npcTurns.turnsUsed(playerID);
  }

  /**
   * How many entries the two socket structures hold. Read-only, and only for the Task 4.8 memory
   * audit tests: both must be back to 0 once every player has disconnected. Nothing in the server
   * reads this.
   */
  public get socketBookkeepingSizes(): { connectedSockets: number; socketsByPlayerID: number } {
    return {
      connectedSockets: this._connectedSockets.size,
      socketsByPlayerID: this._socketsByPlayerID.size,
    };
  }

  /**
   * Whether a player is close enough to the NPC to chat, judged from the server's own copy of
   * both locations. Returns false when the town has no NPC.
   *
   * @param player the player to measure from
   */
  private _isWithinNpcChatRange(player: Player): boolean {
    const npcLocation = this._npc?.toModel(this._npcConfig).location;
    if (!npcLocation) {
      return false;
    }
    const distance = Math.hypot(
      player.location.x - npcLocation.x,
      player.location.y - npcLocation.y,
    );
    return distance <= NPC_CHAT_RADIUS_PX + NPC_CHAT_RADIUS_TOLERANCE_PX;
  }

  /**
   * Accepts a player's request to chat with the NPC, if there is an NPC with that ID and the
   * player is close enough to it. The first accepted chatter stops the NPC: the patrol timer is
   * paused and the NPC switches to 'facing-player', which is broadcast as `npcUpdated`.
   *
   * A rejected request is answered with `npcChatClosed` on that player's own socket, so a client
   * that opened its window optimistically closes it again.
   *
   * @param player the player asking to chat
   * @param npcID the NPC the player believes it is talking to
   * @param socket that player's socket, used to reject
   */
  private _startNpcChat(player: Player, npcID: NpcID, socket: CoveyTownSocket): void {
    const npc = this._npc?.toModel(this._npcConfig);
    if (!npc || npc.id !== npcID || !this._isWithinNpcChatRange(player)) {
      // A rejection also ends any chat this player already had: telling them the chat is closed
      // while still holding them in _npcChatters would stop the NPC with no way to release it.
      this._endNpcChat(player.id);
      socket.emit('npcChatClosed', npcID);
      return;
    }
    if (this._npcChatters.has(player.id)) {
      return;
    }
    const isFirstChatter = this._npcChatters.size === 0;
    this._npcChatters.add(player.id);
    // A new chat window is a new conversation, with all its turns
    this._npcTurns.reset(player.id);
    if (isFirstChatter) {
      this._npcPatrolWasRunningBeforeChat = this._npcPatrolTimer !== undefined;
      this.stopNpcPatrol();
      this._faceNpcChatter();
    }
  }

  /**
   * Faces the earliest active chatter without moving the NPC or repeating an unchanged broadcast.
   * Set insertion order keeps the first accepted active chatter as the facing target.
   */
  private _faceNpcChatter(): void {
    const targetID = this._npcChatters.values().next().value;
    const target = this._players.find(player => player.id === targetID);
    const npc = this._npc?.toModel(this._npcConfig);
    if (!npc || !target) return;
    const rotation = facingDirection(npc.location, target.location);
    if (
      npc.location.rotation !== rotation ||
      npc.location.moving ||
      npc.state !== 'facing-player'
    ) {
      this.updateNpcMovement({ ...npc.location, rotation, moving: false }, 'facing-player');
    }
  }

  /**
   * Ends a chatting player's NPC chat once they have moved out of range, and tells that player
   * so their window closes. Called after their location has been updated.
   *
   * @param player the player who just moved
   * @param socket that player's socket
   */
  private _endNpcChatIfOutOfRange(player: Player, socket: CoveyTownSocket): void {
    if (!this._npcChatters.has(player.id) || this._isWithinNpcChatRange(player)) {
      return;
    }
    const npcID = this._npc?.toModel(this._npcConfig).id;
    this._endNpcChat(player.id);
    if (npcID !== undefined) {
      socket.emit('npcChatClosed', npcID);
    }
  }

  /**
   * Ends one player's NPC chat. When it was the last one, the NPC goes back to 'patrolling' and
   * the patrol timer restarts, but only if it was running when the first chatter paused it.
   *
   * Safe to call for a player who is not chatting, which makes the walk-away, `npcChatEnded` and
   * disconnect paths independent of each other.
   *
   * @param playerID the player whose chat is ending
   * @returns true if that player had been chatting
   */
  private _endNpcChat(playerID: PlayerID): boolean {
    // Also forgets the turns of a player who leaves the town, so the count can not build up
    this._npcTurns.reset(playerID);
    if (!this._npcChatters.delete(playerID)) {
      return false;
    }
    if (this._npcChatters.size > 0) {
      this._faceNpcChatter();
      return true;
    }
    const npc = this._npc?.toModel(this._npcConfig);
    if (npc) {
      this.updateNpcMovement({ ...npc.location, moving: false }, 'patrolling');
    }
    if (this._npcPatrolWasRunningBeforeChat) {
      this._npcPatrolWasRunningBeforeChat = false;
      // The route resumes where it stopped: stopNpcPatrol only clears the timer, and
      // initializeNpcPatrol keeps an existing NpcPatrol with its progress.
      this.startNpcPatrol();
    }
    return true;
  }

  /**
   * Adds a player to this Covey Town, provisioning the necessary credentials for the
   * player, and returning them
   *
   * @param newPlayer The new player to add to the town
   */
  async addPlayer(userName: string, socket: CoveyTownSocket): Promise<Player> {
    const newPlayer = new Player(userName, socket.to(this._townID));
    this._players.push(newPlayer);

    this._connectedSockets.add(socket);
    this._socketsByPlayerID.set(newPlayer.id, socket);

    // Create a video token for this user to join this town
    newPlayer.videoToken = await this._videoClient.getTokenForTown(this._townID, newPlayer.id);

    // Notify other players that this player has joined
    this._broadcastEmitter.emit('playerJoined', newPlayer.toPlayerModel());

    // Register an event listener for the client socket: if the client disconnects,
    // clean up our listener adapter, and then let the CoveyTownController know that the
    // player's session is disconnected
    socket.on('disconnect', () => {
      // The NPC is released first, if this player was chatting. _removePlayer calls the
      // interactable exit hooks with no try/catch, so a throw in one of them must not leave this
      // player in _npcChatters: nothing could remove them afterwards and the NPC would stay
      // stopped for the whole town. No npcChatClosed either way: the socket is gone.
      //
      // Both run inside a try/finally so that the socket bookkeeping is dropped even if one of
      // them throws. Those two structures hold the socket object itself, and through its
      // listeners' closures this Town, so an entry left behind outlives the player for as long
      // as the town does and nothing can remove it. The throw is not swallowed: finally without
      // catch still re-throws, so a genuine fault is as visible as before.
      try {
        this._endNpcChat(newPlayer.id);
        this._removePlayer(newPlayer);
      } finally {
        this._connectedSockets.delete(socket);
        this._socketsByPlayerID.delete(newPlayer.id);
      }
    });

    // Set up a listener to route chat messages.
    // Messages addressed to a conversation area are private to that area: they are only accepted
    // from a current occupant and delivered only to occupants. They are NOT stored here: per-area
    // history belongs to the conversation chat buffer (Task 2.8), which only captures messages the
    // server has stamped (Task 2.10). In particular they never go into the town-wide log.
    // Everything else is broadcast to the whole town and logged in the town-wide log.
    socket.on('chatMessage', (rawMessage: ChatMessage) => {
      // Re-stamp every message on the server first (author and time), so nothing the client
      // claims about who sent it or when is stored, buffered or forwarded.
      const message = this._stampChatMessage(newPlayer, rawMessage);
      if (!message) {
        logChatDebug(
          `town=${this._townID} from=${newPlayer.userName} -> REJECTED: malformed message`,
        );
        return;
      }
      const preview = JSON.stringify(message.body.slice(0, 40));
      const conversationArea = this._findConversationArea(message.interactableID);
      if (conversationArea) {
        if (!this._isPhysicallyIn(newPlayer, conversationArea)) {
          logChatDebug(
            `town=${this._townID} from=${newPlayer.userName} body=${preview} -> REJECTED: ` +
              `sender is not physically in area "${conversationArea.id}"`,
          );
          return;
        }
        conversationArea.occupants.forEach(occupant =>
          this._socketsByPlayerID.get(occupant.id)?.emit('chatMessage', message),
        );
        // Never throws: a message for an area with no live session is simply not buffered
        this.captureStampedMessage(conversationArea.id, {
          author: message.author,
          playerID: newPlayer.id,
          body: message.body,
          timestamp: new Date(message.dateCreated).getTime(),
          sid: message.sid,
        });
        logChatDebug(
          `town=${this._townID} from=${newPlayer.userName} body=${preview} -> area "${conversationArea.id}", ` +
            `delivered to ${conversationArea.occupants.length} occupants`,
        );
        return;
      }
      this._broadcastEmitter.emit('chatMessage', message);
      this._chatMessages.push(message);
      if (this._chatMessages.length > 200) {
        this._chatMessages.shift();
      }
      logChatDebug(
        `town=${this._townID} from=${newPlayer.userName} body=${preview} -> town-wide log` +
          ` (interactableID=${message.interactableID ?? 'none'}, ${
            this._chatMessages.length
          } msgs)`,
      );
    });

    // Register an event listener for the client socket: if the client updates their
    // location, inform the CoveyTownController
    socket.on('playerMovement', (movementData: PlayerLocation) => {
      try {
        this._updatePlayerLocation(newPlayer, movementData);
        this._endNpcChatIfOutOfRange(newPlayer, socket);
        this._faceNpcChatter();
      } catch (err) {
        logError(err);
      }
    });

    // Set up listeners for the NPC chat window opening and closing. The server does not hold the
    // conversation itself; it only tracks who is chatting, so the NPC stops while anyone is.
    socket.on('npcChatStarted', (npcID: NpcID) => {
      this._startNpcChat(newPlayer, npcID, socket);
    });

    // Ends this player's chat whatever ID the client names: a town has one NPC, and refusing a
    // mismatched ID would leave the NPC stopped with no way for that player to release it.
    socket.on('npcChatEnded', () => {
      this._endNpcChat(newPlayer.id);
    });

    // Set up a listener to re-issue this player's video token.
    //
    // Agora enforces the token for the whole session: it warns the client 30 seconds before
    // expiry and then drops the connection, so a token that is only handed out at join caps
    // video at MAX_ALLOWED_SESSION_DURATION.
    //
    // The request carries no arguments, and that is the point: the town is this town and the
    // player is the one this socket belongs to, so a client can only ever renew its own token.
    // The new token is minted with exactly the same arguments as the original in `addPlayer`
    // above, and goes back on this socket alone -- never to the town.
    socket.on('videoTokenRequested', () => {
      this._videoClient
        .getTokenForTown(this._townID, newPlayer.id)
        .then(token => {
          newPlayer.videoToken = token;
          socket.emit('videoTokenRenewed', token);
        })
        .catch(err => {
          // Swallowed deliberately: a failed renewal must not take the socket down. The player
          // keeps the town and their old token, and Agora will drop just the video when it
          // expires -- which is what happened on every session before renewal existed.
          logError(err);
        });
    });

    // Set up a listener to process updates to interactables.
    // Currently only knows how to process updates for ViewingArea's, and
    // ignores any other updates for any other kind of interactable.
    // For ViewingArea's: dispatches an updateModel call to the viewingArea that
    // corresponds to the interactable being updated. Does not throw an error if
    // the specified viewing area does not exist.
    socket.on('interactableUpdate', (update: Interactable) => {
      if (isViewingArea(update)) {
        newPlayer.townEmitter.emit('interactableUpdate', update);
        const viewingArea = this._interactables.find(
          eachInteractable => eachInteractable.id === update.id,
        );
        if (viewingArea) {
          (viewingArea as ViewingArea).updateModel(update);
        }
      }
    });

    // Set up a listener to process commands to interactables.
    // Dispatches commands to the appropriate interactable and sends the response back to the client
    socket.on('interactableCommand', (command: InteractableCommand & InteractableCommandBase) => {
      const interactable = this._interactables.find(
        eachInteractable => eachInteractable.id === command.interactableID,
      );
      if (interactable) {
        try {
          const payload = interactable.handleCommand(command, newPlayer);
          socket.emit('commandResponse', {
            commandID: command.commandID,
            interactableID: command.interactableID,
            isOK: true,
            payload,
          });
        } catch (err) {
          if (err instanceof InvalidParametersError) {
            socket.emit('commandResponse', {
              commandID: command.commandID,
              interactableID: command.interactableID,
              isOK: false,
              error: err.message,
            });
          } else {
            logError(err);
            socket.emit('commandResponse', {
              commandID: command.commandID,
              interactableID: command.interactableID,
              isOK: false,
              error: 'Unknown error',
            });
          }
        }
      } else {
        socket.emit('commandResponse', {
          commandID: command.commandID,
          interactableID: command.interactableID,
          isOK: false,
          error: `No such interactable ${command.interactableID}`,
        });
      }
    });
    return newPlayer;
  }

  /**
   * Destroys all data related to a player in this town.
   *
   * @param session PlayerSession to destroy
   */
  private _removePlayer(player: Player): void {
    if (player.location.interactableID) {
      this._removePlayerFromInteractable(player);
    }
    this._players = this._players.filter(p => p.id !== player.id);
    this._broadcastEmitter.emit('playerDisconnect', player.toPlayerModel());
  }

  /**
   * Updates the location of a player within the town
   *
   * If the player has changed conversation areas, this method also updates the
   * corresponding ConversationArea objects tracked by the town controller, and dispatches
   * any onConversationUpdated events as appropriate
   *
   * @param player Player to update location for
   * @param location New location for this player
   */
  private _updatePlayerLocation(player: Player, location: PlayerLocation): void {
    const prevInteractable = this._interactables.find(
      conv => conv.id === player.location.interactableID,
    );

    if (!prevInteractable?.contains(location)) {
      if (prevInteractable) {
        // Remove from old area
        prevInteractable.remove(player);
        this._onInteractableExit(prevInteractable, player);
      }
      const newInteractable = this._interactables.find(
        eachArea => eachArea.isActive && eachArea.contains(location),
      );
      if (newInteractable) {
        newInteractable.add(player);
        this._onInteractableEntry(newInteractable, player);
      }
      location.interactableID = newInteractable?.id;
    } else {
      location.interactableID = prevInteractable.id;
    }

    player.location = location;

    this._broadcastEmitter.emit('playerMoved', player.toPlayerModel());
  }

  /**
   * Removes a player from a conversation area, updating the conversation area's occupants list,
   * and emitting the appropriate message (area updated or area destroyed)
   *
   * @param player Player to remove from their current conversation area
   */
  private _removePlayerFromInteractable(player: Player): void {
    const area = this._interactables.find(
      eachArea => eachArea.id === player.location.interactableID,
    );
    if (area) {
      area.remove(player);
      this._onInteractableExit(area, player);
    }
  }

  /**
   * Creates a new conversation area in this town if there is not currently an active
   * conversation with the same ID. The conversation area ID must match the name of a
   * conversation area that exists in this town's map, and the conversation area must not
   * already have a topic set.
   *
   * If successful creating the conversation area, this method:
   *  Adds any players who are in the region defined by the conversation area to it.
   *  Notifies all players in the town that the conversation area has been updated
   *
   * @param conversationArea Information describing the conversation area to create. Ignores any
   *  occupantsById that are set on the conversation area that is passed to this method.
   *
   * @returns true if the conversation is successfully created, or false if there is no known
   * conversation area with the specified ID or if there is already an active conversation area
   * with the specified ID
   */
  public addConversationArea(conversationArea: ConversationAreaModel): boolean {
    const area = this._interactables.find(
      eachArea => eachArea.id === conversationArea.id,
    ) as ConversationArea;
    // The `as` cast above is unchecked, so the instanceof is what actually rejects an id that
    // names a viewing or game area. Without it such a request set a stray `topic` property on
    // that area and started a chat session for it, and `_onInteractableExit` ignores anything
    // that is not a ConversationArea, so the session was never cleared when the area emptied:
    // it was held, with up to MAX_MESSAGES_PER_AREA messages, for the life of the town.
    if (!(area instanceof ConversationArea) || !conversationArea.topic || area.topic) {
      return false;
    }
    area.topic = conversationArea.topic;
    area.addPlayersWithinBounds(this._players);
    // Setting the topic starts a chat session. Players already standing in the area entered at
    // the same moment, so their catch-up window is empty: they have not missed anything.
    //
    // Only when somebody is actually inside: a topic set on an empty area can never be joined,
    // because _updatePlayerLocation only lets players into an area that already has occupants.
    // Starting a session there would leave one that no exit could ever clear.
    if (area.occupants.length > 0) {
      this._conversationChatBuffer.startSession(area.id);
      area.occupants.forEach(eachOccupant => this._onInteractableEntry(area, eachOccupant));
    }
    this._broadcastEmitter.emit('interactableUpdate', area.toModel());
    const topicText = JSON.stringify(area.topic);
    logChatDebug(
      `town=${this._townID} area "${area.id}" topic set (topic=${topicText}, ` +
        `${area.occupants.length} occupants)`,
    );
    return true;
  }

  /**
   * Creates a new viewing area in this town if there is not currently an active
   * viewing area with the same ID. The viewing area ID must match the name of a
   * viewing area that exists in this town's map, and the viewing area must not
   * already have a video set.
   *
   * If successful creating the viewing area, this method:
   *    Adds any players who are in the region defined by the viewing area to it
   *    Notifies all players in the town that the viewing area has been updated by
   *      emitting an interactableUpdate event
   *
   * @param viewingArea Information describing the viewing area to create.
   *
   * @returns True if the viewing area was created or false if there is no known
   * viewing area with the specified ID or if there is already an active viewing area
   * with the specified ID or if there is no video URL specified
   */
  public addViewingArea(viewingArea: ViewingAreaModel): boolean {
    const area = this._interactables.find(
      eachArea => eachArea.id === viewingArea.id,
    ) as ViewingArea;
    if (!area || !viewingArea.video || area.video) {
      return false;
    }
    area.updateModel(viewingArea);
    area.addPlayersWithinBounds(this._players);
    this._broadcastEmitter.emit('interactableUpdate', area.toModel());
    return true;
  }

  /**
   * Fetch a player's session based on the provided session token. Returns undefined if the
   * session token is not valid.
   *
   * @param token
   */
  public getPlayerBySessionToken(token: string): Player | undefined {
    return this.players.find(eachPlayer => eachPlayer.sessionToken === token);
  }

  /**
   * Find an interactable by its ID
   *
   * @param id
   * @returns the interactable
   * @throws Error if no such interactable exists
   */
  public getInteractable(id: string): InteractableArea {
    const ret = this._interactables.find(eachInteractable => eachInteractable.id === id);
    if (!ret) {
      throw new Error(`No such interactable ${id}`);
    }
    return ret;
  }

  /**
   * Retrieves all chat messages, optionally filtered by interactableID.
   *
   * Conversation-area messages are never kept in the town-wide log (see the chatMessage handler).
   * For a conversation area, the current session's history comes from the conversation chat
   * buffer instead, so a player who walks in late sees the whole conversation so far. Area chat
   * is private to its occupants, so the history is only returned to a `requester` who is
   * physically in the area; anyone else (or no requester) gets an empty list.
   *
   * @param interactableID optional interactableID to filter by
   * @param requester the player asking; required to read a conversation area's history
   */
  public getChatMessages(interactableID: string | undefined, requester?: Player): ChatMessage[] {
    const conversationArea = this._findConversationArea(interactableID);
    if (conversationArea) {
      if (!requester || !this._isPhysicallyIn(requester, conversationArea)) {
        logChatDebug(
          `town=${this._townID} history for area "${conversationArea.id}": REJECTED, ` +
            `requester is not physically in the area`,
        );
        return [];
      }
      const history = this._conversationChatBuffer
        .getMessages(conversationArea.id)
        .map((eachMessage, index) => ({
          author: eachMessage.author,
          sid: eachMessage.sid ?? `${conversationArea.id}-${eachMessage.timestamp}-${index}`,
          body: eachMessage.body,
          dateCreated: new Date(eachMessage.timestamp),
          interactableID: conversationArea.id,
        }));
      logChatDebug(
        `town=${this._townID} history for area "${conversationArea.id}": ${history.length} msgs ` +
          `from the conversation chat buffer`,
      );
      return history;
    }
    const filtered = this._chatMessages.filter(
      eachMessage => eachMessage.interactableID === interactableID,
    );
    logChatDebug(
      `town=${this._townID} history for interactableID=${interactableID ?? 'none'}: ${
        filtered.length
      } msgs from town-wide log`,
    );
    return filtered;
  }

  /**
   * Finds the conversation area with the given ID, if there is one
   * @param interactableID ID to look up; undefined never matches
   */
  /**
   * Builds the message the server will actually store and forward, from one a client sent.
   *
   * The sender's identity and the time come from the server, never the client:
   *  - `author` is the sender's userName from their session
   *  - `dateCreated` is the server clock when the message arrived
   * Only `body`, `sid` and `interactableID` are taken from the client (`interactableID` is
   * validated by the caller). A new object is built, so no other client-supplied properties
   * are stored or forwarded, and the client's object is never modified.
   *
   * @param sender the player whose socket the message arrived on
   * @param raw the message as the client sent it
   * @returns the stamped message, or undefined if it is malformed (body is not a string)
   */
  private _stampChatMessage(sender: Player, raw: ChatMessage): ChatMessage | undefined {
    if (!raw || typeof raw.body !== 'string') {
      return undefined;
    }
    return {
      author: sender.userName,
      sid: typeof raw.sid === 'string' && raw.sid.length > 0 ? raw.sid : nanoid(),
      body: raw.body,
      dateCreated: new Date(this._clock()),
      interactableID: typeof raw.interactableID === 'string' ? raw.interactableID : undefined,
    };
  }

  /**
   * Whether a player is physically in a conversation area right now: they must be one of its
   * occupants AND their server-tracked location must point at it. The server maintains both
   * from movement updates; requiring both guards against either one drifting out of sync.
   */
  private _isPhysicallyIn(player: Player, area: ConversationArea): boolean {
    return area.occupants.includes(player) && player.location.interactableID === area.id;
  }

  private _findConversationArea(interactableID: string | undefined): ConversationArea | undefined {
    if (interactableID === undefined) {
      return undefined;
    }
    const area = this._interactables.find(eachArea => eachArea.id === interactableID);
    return area instanceof ConversationArea ? area : undefined;
  }

  /**
   * Informs all players' clients that they are about to be disconnected, and then
   * disconnects all players.
   */
  public disconnectAllPlayers(): void {
    // Cleared before the sockets are disconnected: otherwise the last disconnecting chatter's
    // _endNpcChat would start the patrol timer again on a town that is closing.
    this._npcChatters.clear();
    this._npcTurns.clear();
    this._npcPatrolWasRunningBeforeChat = false;
    this.stopNpcPatrol();
    this._broadcastEmitter.emit('townClosing');
    this._connectedSockets.forEach(eachSocket => eachSocket.disconnect(true));
  }

  /**
   * Initializes the town's state from a JSON map, setting the "interactables" property of this town
   * to instances of InteractableArea that match each interactable in the map.
   *
   * Each tilemap may contain "objects", and those objects may have properties. Towns
   * support two kinds of interactable objects: "ViewingArea" and "ConversationArea."
   * Initializing the town state from the map, then, means instantiating the corresponding objects.
   *
   * This method will throw an Error if the objects are not valid:
   * In the map file, each object is identified with a name. Names must be unique. Each object also has
   * some kind of geometry that establishes where the object is on the map. Objects must not overlap.
   *
   * Also resolves this town's NPC area config, so that a config that disagrees with the map
   * fails here, at town creation, rather than later inside a guide conversation.
   *
   * @param mapFile the map file to read in, defaults to the "indoors" map in the frontend
   * @param mapFilePath path the map was read from, used to pick its area config. Omit it for a
   *  map built in memory: every area then goes in a single fallback zone.
   * @throws Error if there is no layer named "Objects" in the map, if the objects overlap, if
   *  object names are not unique, or if this map's area config is invalid
   */
  public initializeFromMap(map: ITiledMap, mapFilePath?: string) {
    const objectLayer = map.layers.find(
      eachLayer => eachLayer.name === 'Objects',
    ) as ITiledMapObjectLayer;
    if (!objectLayer) {
      throw new Error(`Unable to find objects layer in map`);
    }
    const viewingAreas = objectLayer.objects
      .filter(eachObject => eachObject.type === 'ViewingArea')
      .map(eachViewingAreaObject =>
        ViewingArea.fromMapObject(eachViewingAreaObject, this._broadcastEmitter),
      );

    const conversationAreas = objectLayer.objects
      .filter(eachObject => eachObject.type === 'ConversationArea')
      .map(eachConvAreaObj =>
        ConversationArea.fromMapObject(eachConvAreaObj, this._broadcastEmitter),
      );

    const gameAreas = objectLayer.objects
      .filter(eachObject => eachObject.type === 'GameArea')
      .map(eachGameAreaObj => GameAreaFactory(eachGameAreaObj, this._broadcastEmitter));

    this._interactables = this._interactables
      .concat(viewingAreas)
      .concat(conversationAreas)
      .concat(gameAreas);
    this._validateInteractables();
    this._npcAreaConfig = loadAreaConfig(
      mapFilePath,
      this._interactables.map(eachInteractable => eachInteractable.id),
    );
  }

  private _validateInteractables() {
    // Make sure that the IDs are unique
    const interactableIDs = this._interactables.map(eachInteractable => eachInteractable.id);
    if (
      interactableIDs.some(
        item => interactableIDs.indexOf(item) !== interactableIDs.lastIndexOf(item),
      )
    ) {
      throw new Error(
        `Expected all interactable IDs to be unique, but found duplicate interactable ID in ${interactableIDs}`,
      );
    }
    // Make sure that there are no overlapping objects
    for (const interactable of this._interactables) {
      for (const otherInteractable of this._interactables) {
        if (interactable !== otherInteractable && interactable.overlaps(otherInteractable)) {
          throw new Error(
            `Expected interactables not to overlap, but found overlap between ${interactable.id} and ${otherInteractable.id}`,
          );
        }
      }
    }
  }
}
