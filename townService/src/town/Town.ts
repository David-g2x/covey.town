import { ITiledMap, ITiledMapObjectLayer } from '@jonbell/tiled-map-type-guard';
import { nanoid } from 'nanoid';
import { performance } from 'perf_hooks';
import { BroadcastOperator } from 'socket.io';
import InvalidParametersError from '../lib/InvalidParametersError';
import IVideoClient from '../lib/IVideoClient';
import Player from '../lib/Player';
import TwilioVideo from '../lib/TwilioVideo';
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
  NpcModel,
  NpcConfig,
  NpcConfigInput,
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
import NpcPatrol, { defaultNpcWaypoints } from './NpcPatrol';
import NpcAreaConfig, { fallbackAreaConfig, loadAreaConfig } from './npc/NpcAreaConfig';
import { resolveNpcConfig } from './NpcConfig';
import ViewingArea from './ViewingArea';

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

  /** The videoClient that this CoveyTown will use to provision video resources * */
  private _videoClient: IVideoClient = TwilioVideo.getInstance();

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

    // Change 65 for walking speed (pixels/second) and 350 for pause time (milliseconds).
    this._npcPatrol = new NpcPatrol(defaultNpcWaypoints, 65, 350);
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
      this._removePlayer(newPlayer);
      this._connectedSockets.delete(socket);
      this._socketsByPlayerID.delete(newPlayer.id);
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
      } catch (err) {
        logError(err);
      }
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
    if (!area || !conversationArea.topic || area.topic) {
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
   * Conversation-area messages are never kept in the town-wide log (see the chatMessage handler), so
   * this returns an empty list for a conversation area. Per-area history is owned by the conversation
   * chat buffer (Task 2.8) and is populated with server-stamped messages by Task 2.10.
   *
   * @param interactableID optional interactableID to filter by
   */
  public getChatMessages(interactableID: string | undefined) {
    const conversationArea = this._findConversationArea(interactableID);
    if (conversationArea) {
      logChatDebug(
        `town=${this._townID} history for area "${conversationArea.id}": none kept in the town-wide log`,
      );
      return [];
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
