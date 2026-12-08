import assert from 'assert';
import EventEmitter from 'events';
import _ from 'lodash';
import { nanoid } from 'nanoid';
import { useCallback, useEffect, useState } from 'react';
import { io } from 'socket.io-client';
import TypedEmitter from 'typed-emitter';
import Interactable from '../components/Town/Interactable';
import ConversationArea from '../components/Town/interactables/ConversationArea';
import GameArea from '../components/Town/interactables/GameArea';
import ViewingArea from '../components/Town/interactables/ViewingArea';
import { LoginController } from '../contexts/LoginControllerContext';
import { TownsService, TownsServiceClient } from '../generated/client';
import useTownController from '../hooks/useTownController';
import {
  CatchUpRequest,
  RecommendationRequest,
  ChatMessage,
  CoveyTownSocket,
  GameState,
  Interactable as InteractableAreaModel,
  InteractableCommand,
  InteractableCommandBase,
  InteractableCommandResponse,
  InteractableID,
  NpcModel,
  PlayerID,
  PlayerLocation,
  TownSettingsUpdate,
  ViewingArea as ViewingAreaModel,
} from '../types/CoveyTownSocket';
import {
  isConnectFourArea,
  isConversationArea,
  isTicTacToeArea,
  isViewingArea,
} from '../types/TypeUtils';
import ConnectFourAreaController from './interactable/ConnectFourAreaController';
import ConversationAreaController from './interactable/ConversationAreaController';
import GameAreaController, { GameEventTypes } from './interactable/GameAreaController';
import InteractableAreaController, {
  BaseInteractableEventMap,
  GenericInteractableAreaController,
} from './interactable/InteractableAreaController';
import TicTacToeAreaController from './interactable/TicTacToeAreaController';
import ViewingAreaController from './interactable/ViewingAreaController';
import PlayerController from './PlayerController';

const CALCULATE_NEARBY_PLAYERS_DELAY_MS = 300;

/** Size of one map tile, in pixels */
export const TILE_SIZE_PX = 32;
/**
 * How close (center to center) the player must be to the NPC to be offered a chat. Matches the
 * "within 3 tiles of the NPC" rule the guide's routes enforce on the server.
 */
export const NPC_CHAT_RADIUS_PX = 3 * TILE_SIZE_PX;

/** Whether two points are within chatting range of each other */
export function isWithinNpcChatRange(
  a: { x: number; y: number },
  b: { x: number; y: number },
  radius = NPC_CHAT_RADIUS_PX,
): boolean {
  return Math.hypot(a.x - b.x, a.y - b.y) <= radius;
}
const SOCKET_COMMAND_TIMEOUT_MS = 5000;

export type ConnectionProperties = {
  userName: string;
  townID: string;
  loginController: LoginController;
};

/**
 * The TownController emits these events. Components may subscribe to these events
 * by calling the `addListener` method on a TownController
 */
export type TownEvents = {
  /**
   * An event that indicates that the TownController is now connected to the townService
   * @param providerVideoToken a secret token that can be used to connect to the video service
   */
  connect: (providerVideoToken: string) => void;
  /**
   * An event that indicates that the TownController has been disconnected from the townService
   */
  disconnect: () => void;
  /**
   * An event that indicates that the town settings have been updated. This event is dispatched
   * before updating the properties of this TownController; clients may find the new settings in the parameter
   */
  townSettingsUpdated: (newTownSettings: TownSettingsUpdate) => void;
  /**
   * An event that indicates that the set of players in the town has changed. This event is dispatched
   * before updating the proeprties of this TownController; clients will find the new players in the parameter
   */
  playersChanged: (newPlayers: PlayerController[]) => void;

  /**
   * An event that indicates that a player has moved. This event is dispatched after updating the player's location -
   * the new location can be found on the PlayerController.
   */
  playerMoved: (movedPlayer: PlayerController) => void;

  /**
   * An event that indicates that the NPC data has changed. This event is dispatched
   * after updating the NPC data; the new data can be found on the TownController.
   * The parameter is undefined if the town has no initialized NPC.
   */
  npcUpdated: (npc: NpcModel | undefined) => void;

  /**
   * An event that indicates that our player moved into (true) or out of (false) chatting range
   * of the NPC. Drives the floating "Press [E] to Chat" prompt.
   */
  npcProximityChange: (isNearNpc: boolean) => void;

  /**
   * An event that indicates that the chat window with the NPC was opened (true) or closed (false).
   * Closing can come from the player or from the controller (e.g. the NPC left the town).
   */
  npcChatChanged: (isOpen: boolean) => void;

  /**
   * An event that indicates that the set of active interactable areas has changed. This event is dispatched
   * after updating the set of interactable areas - the new set of interactable areas can be found on the TownController.
   */
  interactableAreasChanged: () => void;

  /**
   * An event that indicates that a new chat message has been received, which is the parameter passed to the listener
   */
  chatMessage: (message: ChatMessage) => void;
  /**
   * An event that indicates that a conversation area's session ended (its last occupant left), so any
   * locally held chat history for that area should be discarded
   * @param interactableID the ID of the conversation area whose chat was cleared
   */
  conversationAreaChatCleared: (interactableID: InteractableID) => void;
  /**
   * An event that indicates that the 2D game is now paused. Pausing the game should, if nothing else,
   * release all key listeners, so that text entry is possible
   */
  pause: () => void;
  /**
   * An event that indicates that the 2D game should now be unpaused (resumed).
   */
  unPause: () => void;
  /**
   * An event that indicates that the player is now interacting with a different interactable
   * @param typeName the type of interactable
   * @param obj the interactable that is being interacted with
   */
  interact: <T extends Interactable>(typeName: T['name'], obj: T) => void;
};

/**
 * The (frontend) TownController manages the communication between the frontend
 * and the backend. When a player join a town, a new TownController is created,
 * and frontend components can register to receive events (@see CoveyTownEvents).
 *
 * To access the TownController from a React component, use the
 * useTownController hook (@see useTownController). While the town controller
 * can be directly used by React components, it is generally preferable to use the various hooks
 * defined in this file (e.g. @see usePlayers, @see useConversationAreas), which will automatically
 * subscribe to updates to their respective data, triggering the React component that consumes them
 * to re-render when the underlying data changes.
 *
 */
export default class TownController extends (EventEmitter as new () => TypedEmitter<TownEvents>) {
  /** The socket connection to the townsService. Messages emitted here
   * are received by the TownController in that service.
   */
  private _socket: CoveyTownSocket;

  /**
   * The REST API client to access the townsService
   */
  private _townsService: TownsService;

  /**
   * The login controller is used by the frontend application to manage logging in to a town,
   * and is also used to log out of a town.
   */
  private _loginController: LoginController;

  /**
   * The current list of players in the town. Adding or removing players might replace the array
   * with a new one; clients should take note not to retain stale references.
   */
  private _playersInternal: PlayerController[] = [];

  /**
   * The current NPC data received from the townsService.
   * Undefined if the town has no initialized NPC.
   */
  private _npcInternal?: NpcModel;

  /** Whether our player is currently within chatting range of the NPC */
  private _isNearNpc = false;

  /** Whether the chat window with the NPC is open */
  private _npcChatOpen = false;

  /**
   * The current list of interactable areas in the town. Adding or removing interactable areas might replace the array.
   */
  private _interactableControllers: InteractableAreaController<
    BaseInteractableEventMap,
    InteractableAreaModel
  >[] = [];

  /**
   * The friendly name of the current town, set only once this TownController is connected to the townsService
   */
  private _friendlyNameInternal?: string;

  /**
   * The town ID of the current town, generated by the backend townsService and used to uniquely identify this town with the
   * server and other players
   */
  private readonly _townID: string;

  /**
   * If true, then this town's friendlyName and townID are included in the public listing of active towns.
   * Changes to this variable do not influence the behavior of the server, it must be changed through the townsService API client
   */
  private _townIsPubliclyListedInternal = false;

  /**
   * The username of the player whose browser created this TownController
   */
  private readonly _userName: string;

  /**
   * The user ID of the player whose browser created this TownController. The user ID is set by the backend townsService, and
   * is only available after the service is connected.
   */
  private _userID?: string;

  /**
   * A reference to the Player object that represents the player whose browser created this TownController.
   */
  private _ourPlayer?: PlayerController;

  /**
   * A secret token that is provided by the townsService when we connect, and is needed
   * for authenticating future API calls as being from the same user who created this TownController.
   */
  private _sessionToken?: string;

  /**
   * A secret token that is provided by the townsService when we connect, and can be used to connect
   * to a third-party video conferecing service.
   */
  private _providerVideoToken?: string;

  /**
   * The video provider's public client identifier, sent by the townsService when we connect.
   *
   * Agora's web SDK needs the App ID to join a channel. Taking it from the server rather than
   * configuring it in the frontend keeps one source of truth: a browser pointed at a different
   * Agora project than the one that signed its token fails in a way that is tedious to diagnose,
   * and this makes that impossible. The App ID is public, unlike the App Certificate, which never
   * leaves the server. Undefined when the server has no Agora credentials configured, which is
   * the signal TownSelection uses to join without video rather than fail the join.
   */
  private _providerVideoAppId?: string;

  /**
   * A flag indicating whether the current 2D game is paused, or not. Pausing the game will prevent it from updating,
   * and will also release any key bindings, allowing all keys to be used for text entry or other purposes.
   */
  private _paused = false;

  /**
   * An event emitter that broadcasts interactable-specific events
   */
  private _interactableEmitter = new EventEmitter();

  public constructor({ userName, townID, loginController }: ConnectionProperties) {
    super();
    this._townID = townID;
    this._userName = userName;
    this._loginController = loginController;

    /*
        The event emitter will show a warning if more than this number of listeners are registered, as it
        may indicate a leak (listeners that should de-register not de-registering). The default is 10; we expect
        more than 10 listeners because each conversation area might be its own listener, and there are more than 10
        */
    this.setMaxListeners(30);

    const url = process.env.NEXT_PUBLIC_TOWNS_SERVICE_URL;
    assert(url);
    this._socket = io(url, { auth: { userName, townID } });
    this._townsService = new TownsServiceClient({ BASE: url }).towns;
    this.registerSocketListeners();
  }

  /**
   * Returns a copy of the current NPC data so callers cannot change the stored data.
   * Returns undefined if the town has no initialized NPC.
   */
  public get npc(): NpcModel | undefined {
    return _.cloneDeep(this._npcInternal);
  }

  /**
   * Updates the local NPC data and emits an npcUpdated event to the controller's event listeners.
   */
  private set _npc(npc: NpcModel | undefined) {
    this._npcInternal = _.cloneDeep(npc);
    this.emit('npcUpdated', this.npc);
    if (!npc) {
      // Nobody left to talk to
      this.setNearNpc(false);
      this.closeNpcChat();
    }
  }

  /** Whether our player is within chatting range of the NPC */
  public get isNearNpc(): boolean {
    return this._isNearNpc;
  }

  /**
   * Records whether our player is within chatting range of the NPC, emitting npcProximityChange
   * only when that changes. Called by the game scene as the player and the NPC move.
   */
  public setNearNpc(isNear: boolean): void {
    const near = isNear && this._npcInternal !== undefined;
    if (near !== this._isNearNpc) {
      this._isNearNpc = near;
      this.emit('npcProximityChange', near);
      if (!near) {
        // Close straight away rather than waiting for the server to notice the walk-away and
        // answer with npcChatClosed. The npcChatEnded this sends releases the NPC; the server's
        // own out-of-range check is idempotent with it.
        this.closeNpcChat();
      }
    }
  }

  /** Whether the chat window with the NPC is open */
  public get npcChatOpen(): boolean {
    return this._npcChatOpen;
  }

  /**
   * Opens the chat window with the NPC, if the town has one and our player is near it.
   * @returns whether the chat window is now open
   */
  public openNpcChat(): boolean {
    if (!this._npcChatOpen && this._npcInternal && this._isNearNpc) {
      this._npcChatOpen = true;
      this.emit('npcChatChanged', true);
      // Tells the server to stop the NPC. It checks the range itself and answers with
      // npcChatClosed if it disagrees, which closes this window again.
      this._socket.emit('npcChatStarted', this._npcInternal.id);
    }
    return this._npcChatOpen;
  }

  /**
   * Ends the chat with the NPC, telling the chat window to close and reset, and telling the
   * server so that it can release the NPC.
   */
  public closeNpcChat(): void {
    if (!this._npcChatOpen) {
      return;
    }
    const npcID = this._npcInternal?.id;
    this._npcChatOpen = false;
    this.emit('npcChatChanged', false);
    if (npcID !== undefined) {
      this._socket.emit('npcChatEnded', npcID);
    }
  }

  public get sessionToken() {
    return this._sessionToken || '';
  }

  /** Server-filtered eligible conversations for this guide. */
  public listNpcConversations(npcID: string) {
    return this._townsService.listConversationAreas(this.townID, npcID, this.sessionToken);
  }

  /** The generated request can be cancelled when the NPC chat closes. */
  public catchUpWithNpc(npcID: string, request: CatchUpRequest) {
    return this._townsService.catchUp(this.townID, npcID, this.sessionToken, request);
  }

  /** Asks the guide for an activity; the request can be cancelled when the NPC chat closes. */
  public recommendActivity(npcID: string, request: RecommendationRequest) {
    return this._townsService.recommendActivity(this.townID, npcID, this.sessionToken, request);
  }

  public get userID() {
    const id = this._userID;
    assert(id);
    return id;
  }

  public get townIsPubliclyListed() {
    return this._townIsPubliclyListedInternal;
  }

  private set _townIsPubliclyListed(newSetting: boolean) {
    this._townIsPubliclyListedInternal = newSetting;
    this.emit('townSettingsUpdated', { isPubliclyListed: newSetting });
  }

  public get providerVideoToken() {
    const token = this._providerVideoToken;
    assert(token);
    return token;
  }

  public get providerVideoAppId() {
    return this._providerVideoAppId;
  }

  /**
   * Asks the townsService for a fresh video token for this player, and returns it.
   *
   * Agora checks the token for the whole session, not just at join.
   * The SDK fires `token-privilege-will-expire` thirty seconds before expiry and then disconnects
   * the client, so something has to answer that warning or video dies -- and because the frontend
   * routes a room disconnect to `disconnect()`, the player would be thrown out of the town too.
   *
   * The request deliberately names neither the town nor the player: the server reads both from
   * this socket, so this cannot be used to obtain anybody else's token. The new token is also
   * stored here, so a later read of `providerVideoToken` does not serve the expired one.
   *
   * Rejects if the server does not answer within SOCKET_COMMAND_TIMEOUT_MS. The caller in
   * `agoraAdapter` treats that as "video expires", not as a reason to leave the town.
   */
  public async renewVideoToken(): Promise<string> {
    return new Promise((resolve, reject) => {
      // `socket.off` needs the exact listener object and the listener needs the timer, so one of
      // the two has to be reached indirectly. The box is what the timer -- created first -- uses
      // to find the listener it has to deregister.
      const registered: { listener?: (token: string) => void } = {};
      const watchdog = setTimeout(() => {
        if (registered.listener) {
          this._socket.off('videoTokenRenewed', registered.listener);
        }
        reject(new Error('Video token renewal timed out'));
      }, SOCKET_COMMAND_TIMEOUT_MS);
      const renewedListener = (token: string) => {
        clearTimeout(watchdog);
        this._socket.off('videoTokenRenewed', renewedListener);
        this._providerVideoToken = token;
        resolve(token);
      };
      registered.listener = renewedListener;
      this._socket.on('videoTokenRenewed', renewedListener);
      this._socket.emit('videoTokenRequested');
    });
  }

  public get userName() {
    return this._userName;
  }

  public get friendlyName() {
    const friendlyName = this._friendlyNameInternal;
    assert(friendlyName);
    return friendlyName;
  }

  private set _friendlyName(newFriendlyName: string) {
    this._friendlyNameInternal = newFriendlyName;
    this.emit('townSettingsUpdated', { friendlyName: newFriendlyName });
  }

  public get paused() {
    return this._paused;
  }

  public get ourPlayer() {
    const ret = this._ourPlayer;
    assert(ret);
    return ret;
  }

  public get townID() {
    return this._townID;
  }

  public pause(): void {
    if (!this._paused) {
      this._paused = true;
      this.emit('pause');
    }
  }

  public unPause(): void {
    if (this._paused) {
      this._paused = false;
      this.emit('unPause');
    }
  }

  public get players(): PlayerController[] {
    return this._playersInternal;
  }

  private set _players(newPlayers: PlayerController[]) {
    this.emit('playersChanged', newPlayers);
    this._playersInternal = newPlayers;
  }

  public getPlayer(id: PlayerID) {
    const ret = this._playersInternal.find(eachPlayer => eachPlayer.id === id);
    assert(ret);
    return ret;
  }

  public get conversationAreas(): ConversationAreaController[] {
    const ret = this._interactableControllers.filter(
      eachInteractable => eachInteractable instanceof ConversationAreaController,
    );
    return ret as ConversationAreaController[];
  }

  public get interactableEmitter() {
    return this._interactableEmitter;
  }

  public get viewingAreas() {
    const ret = this._interactableControllers.filter(
      eachInteractable => eachInteractable instanceof ViewingAreaController,
    );
    return ret as ViewingAreaController[];
  }

  public get gameAreas() {
    const ret = this._interactableControllers.filter(
      eachInteractable => eachInteractable instanceof GameAreaController,
    );
    return ret as GameAreaController<GameState, GameEventTypes>[];
  }

  /**
   * Begin interacting with an interactable object. Emits an event to all listeners.
   * @param interactedObj
   */
  public interact<T extends Interactable>(interactedObj: T) {
    this._interactableEmitter.emit(interactedObj.getType(), interactedObj);
  }

  /**
   * End interacting with an interactable object. Emits an event to all listeners.
   * @param objectNoLongerInteracting
   */
  public interactEnd(objectNoLongerInteracting: Interactable) {
    this._interactableEmitter.emit('endInteraction', objectNoLongerInteracting);
  }

  public async getChatMessages(_interactableID: string | undefined): Promise<ChatMessage[]> {
    const rawResponse = await this._townsService.getChatMessages(
      this._townID,
      this.sessionToken,
      _interactableID,
    );
    return rawResponse.map(eachMessage => ({
      ...eachMessage,
      dateCreated: new Date(eachMessage.dateCreated),
    }));
  }

  /**
   * Registers listeners for the events that can come from the server to our socket
   */
  registerSocketListeners() {
    /**
     * On chat messages, forward the messages to listeners who subscribe to the controller's events
     */
    this._socket.on('chatMessage', message => {
      this.emit('chatMessage', message);
    });

    /**
     * When NPC data is received, update local state and emit an event to the controller's event listeners.
     */
    /**
     * The server ended our NPC chat: we walked out of range, or it rejected our npcChatStarted.
     *
     * Answers with npcChatEnded like any other close, rather than staying silent. A rejection of
     * an earlier npcChatStarted can arrive after we have closed and reopened the window, and
     * closing silently there would leave the server holding us in _npcChatters with the NPC
     * stopped for the whole town. The server ignores npcChatEnded from a player who is not
     * chatting, so the redundant case costs nothing.
     */
    this._socket.on('npcChatClosed', () => {
      this.closeNpcChat();
    });
    this._socket.on('npcUpdated', npc => {
      this._npc = npc;
    });

    /**
     * When a conversation area's session ends, forward the event so its chat channel can drop its history
     */
    this._socket.on('conversationAreaChatCleared', interactableID => {
      this.emit('conversationAreaChatCleared', interactableID);
    });

    /**
     * On changes to town settings, update the local state and emit a townSettingsUpdated event to
     * the controller's event listeners
     */
    this._socket.on('townSettingsUpdated', update => {
      const newFriendlyName = update.friendlyName;
      if (newFriendlyName !== undefined) {
        this._friendlyName = newFriendlyName;
      }
      if (update.isPubliclyListed !== undefined) {
        this._townIsPubliclyListed = update.isPubliclyListed;
      }
    });
    /**
     * On town closing events, emit a disconnect message to the controller's event listeners, and
     * return to the login screen
     */
    this._socket.on('townClosing', () => {
      this.closeNpcChat();
      this.emit('disconnect');
      this._loginController.setTownController(null);
    });
    /**
     * When a new player joins the town, update our local state of players in the town and notify
     * the controller's event listeners that the player has moved to their starting location.
     *
     * Note that setting the players array will also emit an event that the players in the town have changed.
     */
    this._socket.on('playerJoined', newPlayer => {
      const newPlayerObj = PlayerController.fromPlayerModel(newPlayer);
      this._players = this.players.concat([newPlayerObj]);
      this.emit('playerMoved', newPlayerObj);
    });
    /**
     * When a player disconnects from the town, update local state
     *
     * Note that setting the players array will also emit an event that the players in the town have changed.
     */
    this._socket.on('playerDisconnect', disconnectedPlayer => {
      this._players = this.players.filter(eachPlayer => eachPlayer.id !== disconnectedPlayer.id);
    });
    /**
     * When a player moves, update local state and emit an event to the controller's event listeners
     */
    this._socket.on('playerMoved', movedPlayer => {
      const playerToUpdate = this.players.find(eachPlayer => eachPlayer.id === movedPlayer.id);
      if (playerToUpdate) {
        if (playerToUpdate === this._ourPlayer) {
          /*
           * If we are told that WE moved, we shouldn't update our x,y because it's probably lagging behind
           * real time. However: we SHOULD update our interactable ID, because its value is managed by the server
           */
          playerToUpdate.location.interactableID = movedPlayer.location.interactableID;
        } else {
          playerToUpdate.location = movedPlayer.location;
        }
        this.emit('playerMoved', playerToUpdate);
      }
    });

    /**
     * When an interactable's state changes, push that update into the relevant controller
     *
     * If an interactable area transitions from active to inactive (or inactive to active), this handler will emit
     * an interactableAreasChanged event to listeners of this TownController.
     *
     * If the update changes properties of the interactable, the interactable is also expected to emit its own
     * events.
     */
    this._socket.on('interactableUpdate', interactable => {
      try {
        const controller = this._interactableControllers.find(c => c.id === interactable.id);
        if (controller) {
          const activeBefore = controller.isActive();
          controller.updateFrom(interactable, this._playersByIDs(interactable.occupants));
          const activeNow = controller.isActive();
          if (activeBefore !== activeNow) {
            this.emit('interactableAreasChanged');
          }
        }
      } catch (err) {
        console.error('Error updating interactable', interactable);
        console.trace(err);
      }
    });
  }

  /**
   * Emit a movement event for the current player, updating the state locally and
   * also notifying the townService that our player moved.
   *
   * Note: it is the responsibility of the townService to set the 'interactableID' parameter
   * of the player's location, and any interactableID set here may be overwritten by the townService
   *
   * @param newLocation
   */
  public emitMovement(newLocation: PlayerLocation) {
    this._socket.emit('playerMovement', newLocation);
    const ourPlayer = this._ourPlayer;
    assert(ourPlayer);
    ourPlayer.location = newLocation;
    this.emit('playerMoved', ourPlayer);
  }

  /**
   * Emit a chat message to the townService
   *
   * @param message
   */
  public emitChatMessage(message: ChatMessage) {
    this._socket.emit('chatMessage', message);
  }

  /**
   * Sends an InteractableArea command to the townService. Returns a promise that resolves
   * when the command is acknowledged by the server.
   *
   * If the command is not acknowledged within SOCKET_COMMAND_TIMEOUT_MS, the promise will reject.
   *
   * If the command is acknowledged successfully, the promise will resolve with the payload of the response.
   *
   * If the command is acknowledged with an error, the promise will reject with the error.
   *
   * @param interactableID ID of the interactable area to send the command to
   * @param command The command to send @see InteractableCommand
   * @returns A promise for the InteractableResponse corresponding to the command
   *
   **/
  public async sendInteractableCommand<CommandType extends InteractableCommand>(
    interactableID: InteractableID,
    command: CommandType,
  ): Promise<InteractableCommandResponse<CommandType>['payload']> {
    const commandMessage: InteractableCommand & InteractableCommandBase = {
      ...command,
      commandID: nanoid(),
      interactableID: interactableID,
    };
    return new Promise((resolve, reject) => {
      const watchdog = setTimeout(() => {
        reject('Command timed out');
      }, SOCKET_COMMAND_TIMEOUT_MS);

      const ackListener = (response: InteractableCommandResponse<CommandType>) => {
        if (response.commandID === commandMessage.commandID) {
          clearTimeout(watchdog);
          this._socket.off('commandResponse', ackListener);
          if (response.error) {
            reject(response.error);
          } else {
            resolve(response.payload);
          }
        }
      };
      this._socket.on('commandResponse', ackListener);
      this._socket.emit('interactableCommand', commandMessage);
    });
  }

  /**
   * Update the settings of the current town. Sends the request to update the settings to the townService,
   * and does not update the local model. If the update is successful, then the townService will inform us
   * of the updated settings. Throws an error if the request is not successful.
   *
   * @param roomUpdatePassword
   * @param updatedSettings
   */
  async updateTown(
    roomUpdatePassword: string,
    updatedSettings: { isPubliclyListed: boolean; friendlyName: string },
  ) {
    await this._townsService.updateTown(this._townID, roomUpdatePassword, updatedSettings);
  }

  /**
   * Delete the current town. Sends the request to the townService, and sends an error if the request is
   * not successful
   *
   * @param roomUpdatePassword
   */
  async deleteTown(roomUpdatePassword: string) {
    await this._townsService.deleteTown(this._townID, roomUpdatePassword);
  }

  /**
   * Create a new conversation area, sending the request to the townService. Throws an error if the request
   * is not successful. Does not immediately update local state about the new conversation area - it will be
   * updated once the townService creates the area and emits an interactableUpdate
   *
   * @param newArea
   */
  async createConversationArea(newArea: { topic?: string; id: string; occupants: Array<string> }) {
    await this._townsService.createConversationArea(this.townID, this.sessionToken, newArea);
  }

  /**
   * Create a new viewing area, sending the request to the townService. Throws an error if the request
   * is not successful. Does not immediately update local state about the new viewing area - it will be
   * updated once the townService creates the area and emits an interactableUpdate
   *
   * @param newArea
   */
  async createViewingArea(newArea: Omit<ViewingAreaModel, 'type'>) {
    await this._townsService.createViewingArea(this.townID, this.sessionToken, newArea);
  }

  /**
   * Disconnect from the town, notifying the townService that we are leaving and returning
   * to the login page
   */
  public disconnect() {
    this.closeNpcChat();
    this._socket.disconnect();
    this._loginController.setTownController(null);
  }

  /**
   * Connect to the townService. Throws an error if it is unable to connect
   * @returns
   */
  public async connect() {
    /*
         The connection is only valid if we receive an 'initialize' callback, and is invalid if the disconnect
         handler is called. Wrap the return of connect in a promise that is resolved upon initialize or rejected
         upon disconnect.
         */
    return new Promise<void>((resolve, reject) => {
      this._socket.connect();
      this._socket.on('initialize', initialData => {
        this._providerVideoToken = initialData.providerVideoToken;
        this._providerVideoAppId = initialData.providerVideoAppId;
        this._friendlyNameInternal = initialData.friendlyName;
        this._townIsPubliclyListedInternal = initialData.isPubliclyListed;
        this._sessionToken = initialData.sessionToken;
        this._players = initialData.currentPlayers.map(eachPlayerModel =>
          PlayerController.fromPlayerModel(eachPlayerModel),
        );

        this._interactableControllers = [];
        initialData.interactables.forEach(eachInteractable => {
          if (isConversationArea(eachInteractable)) {
            this._interactableControllers.push(
              ConversationAreaController.fromConversationAreaModel(
                eachInteractable,
                this._playersByIDs.bind(this),
              ),
            );
          } else if (isViewingArea(eachInteractable)) {
            this._interactableControllers.push(new ViewingAreaController(eachInteractable));
          } else if (isTicTacToeArea(eachInteractable)) {
            this._interactableControllers.push(
              new TicTacToeAreaController(eachInteractable.id, eachInteractable, this),
            );
          } else if (isConnectFourArea(eachInteractable)) {
            this._interactableControllers.push(
              new ConnectFourAreaController(eachInteractable.id, eachInteractable, this),
            );
          }
        });
        this._userID = initialData.userID;
        this._ourPlayer = this.players.find(eachPlayer => eachPlayer.id == this.userID);
        this._npc = initialData.npc;
        this.emit('connect', initialData.providerVideoToken);
        resolve();
      });
      this._socket.on('disconnect', () => {
        reject(new Error('Invalid town ID'));
      });
    });
  }

  /**
   * Retrieve the viewing area controller that corresponds to a viewingAreaModel, creating one if necessary
   *
   * @param viewingArea
   * @returns
   */
  public getViewingAreaController(viewingArea: ViewingArea): ViewingAreaController {
    const existingController = this._interactableControllers.find(
      eachExistingArea => eachExistingArea.id === viewingArea.name,
    );
    if (existingController instanceof ViewingAreaController) {
      return existingController;
    } else {
      throw new Error(`No such viewing area controller ${existingController}`);
    }
  }

  public getConversationAreaController(
    converationArea: ConversationArea,
  ): ConversationAreaController {
    const existingController = this._interactableControllers.find(
      eachExistingArea => eachExistingArea.id === converationArea.name,
    );
    if (existingController instanceof ConversationAreaController) {
      return existingController;
    } else {
      throw new Error(`No such viewing area controller ${existingController}`);
    }
  }

  /**
   * Retrives the game area controller corresponding to a game area by ID, or
   * throws an error if the game area controller does not exist
   *
   * @param gameArea
   * @returns
   */
  public getGameAreaController<GameType extends GameState, EventsType extends GameEventTypes>(
    gameArea: GameArea,
  ): GameAreaController<GameType, EventsType> {
    const existingController = this._interactableControllers.find(
      eachExistingArea => eachExistingArea.id === gameArea.name,
    );
    if (existingController instanceof GameAreaController) {
      return existingController as GameAreaController<GameType, EventsType>;
    } else {
      throw new Error('Game area controller not created');
    }
  }

  /**
   * Emit a viewing area update to the townService
   * @param viewingArea The Viewing Area Controller that is updated and should be emitted
   *    with the event
   */
  public emitViewingAreaUpdate(viewingArea: ViewingAreaController) {
    this._socket.emit('interactableUpdate', viewingArea.toInteractableAreaModel());
  }

  /**
   * Determine which players are "nearby" -- that they should be included in our video call
   */
  public nearbyPlayers(): PlayerController[] {
    const isNearby = (p: PlayerController) => {
      if (p.location && this.ourPlayer.location) {
        if (this.ourPlayer.location.interactableID || p.location.interactableID) {
          return p.location.interactableID === this.ourPlayer.location.interactableID;
        }
        const dx = p.location.x - this.ourPlayer.location.x;
        const dy = p.location.y - this.ourPlayer.location.y;
        const d = Math.sqrt(dx * dx + dy * dy);
        return d < 80;
      }
      return false;
    };
    return this.players.filter(p => isNearby(p));
  }

  private _playersByIDs(playerIDs: string[]): PlayerController[] {
    return this._playersInternal.filter(eachPlayer => playerIDs.includes(eachPlayer.id));
  }
}

/**
 * A react hook to retrieve the settings for this town
 *
 * This hook will cause components that use it to re-render when the settings change.
 *
 * This hook relies on the TownControllerContext.
 * @returns an object with the properties "friendlyName" and "isPubliclyListed",
 *  representing the current settings of the current town
 */
export function useTownSettings() {
  const townController = useTownController();
  const [friendlyName, setFriendlyName] = useState<string>(townController.friendlyName);
  const [isPubliclyListed, setIsPubliclyListed] = useState<boolean>(
    townController.townIsPubliclyListed,
  );
  useEffect(() => {
    const updateTownSettings = (update: TownSettingsUpdate) => {
      const newName = update.friendlyName;
      const newPublicSetting = update.isPubliclyListed;
      if (newName !== undefined) {
        setFriendlyName(newName);
      }
      if (newPublicSetting !== undefined) {
        setIsPubliclyListed(newPublicSetting);
      }
    };
    townController.addListener('townSettingsUpdated', updateTownSettings);
    return () => {
      townController.removeListener('townSettingsUpdated', updateTownSettings);
    };
  }, [townController]);
  return { friendlyName, isPubliclyListed };
}

/**
 * A react hook to retrieve an interactable area controller
 *
 * This function will throw an error if the interactable area controller does not exist.
 *
 * This hook relies on the TownControllerContext.
 *
 * @param interactableAreaID The ID of the interactable area to retrieve the controller for
 * @throws Error if there is no interactable area controller matching the specified ID
 */
export function useInteractableAreaController<T>(interactableAreaID: string): T {
  const townController = useTownController();
  const gameAreaController = townController.gameAreas.find(
    eachArea => eachArea.id == interactableAreaID,
  );
  if (!gameAreaController) {
    //Look for a viewing area
    const viewingAreaController = townController.viewingAreas.find(
      eachArea => eachArea.id == interactableAreaID,
    );
    if (viewingAreaController) {
      return viewingAreaController as unknown as T;
    }
    throw new Error(`Requested interactable area ${interactableAreaID} does not exist`);
  }
  return gameAreaController as unknown as T;
}

/**
 * A react hook to retrieve the active conversation areas. This hook will re-render any components
 * that use it when the set of conversation areas changes. It does *not* re-render its dependent components
 * when the state of one of those areas changes - if that is desired, @see useConversationAreaTopic and @see useConversationAreaOccupants
 *
 * This hook relies on the TownControllerContext.
 *
 * @returns the list of conversation area controllers that are currently "active"
 */
export function useActiveConversationAreas(): ConversationAreaController[] {
  const townController = useTownController();
  const [conversationAreas, setConversationAreas] = useState<ConversationAreaController[]>(
    townController.conversationAreas.filter(eachArea => !eachArea.isEmpty()),
  );
  useEffect(() => {
    const updater = () => {
      const allAreas = townController.conversationAreas;
      setConversationAreas(allAreas.filter(eachArea => !eachArea.isEmpty()));
    };
    townController.addListener('interactableAreasChanged', updater);
    return () => {
      townController.removeListener('interactableAreasChanged', updater);
    };
  }, [townController, setConversationAreas]);
  return conversationAreas;
}

/**
 * A react hook to retrieve the conversation area that our player is currently in, if that area has a topic
 * (i.e., an active conversation is happening there). Returns undefined otherwise.
 *
 * Membership is derived from each area's occupants list, which the townService manages: this matches the
 * server's rule for who may send to, receive from, and read the history of a conversation area's chat.
 *
 * Note on event ordering, which the listeners below depend on:
 *  - occupantsChange is emitted BEFORE the controller stores the new occupants (see
 *    InteractableAreaController's occupants setter), so its listener must use the event argument;
 *    reading eachArea.occupants there would still return the old list.
 *  - topicChange is emitted AFTER the controller stores the new topic (see ConversationAreaController's
 *    topic setter), so reading eachArea.topic inside the occupantsChange listener is safe. Do not move
 *    that assignment after the emit: it would bring back the "(No topic)" bug for the player who set it.
 *
 * This hook relies on the TownControllerContext.
 */
export function useOurConversationArea(): ConversationAreaController | undefined {
  const townController = useTownController();
  const findOurArea = useCallback(
    () =>
      townController.conversationAreas.find(
        eachArea =>
          eachArea.topic !== undefined &&
          eachArea.occupants.some(eachOccupant => eachOccupant.id === townController.userID),
      ),
    [townController],
  );
  const [ourArea, setOurArea] = useState<ConversationAreaController | undefined>(findOurArea);
  useEffect(() => {
    const unsubscribers = townController.conversationAreas.map(eachArea => {
      const isUs = (eachOccupant: PlayerController) => eachOccupant.id === townController.userID;
      const onOccupantsChange = (newOccupants: PlayerController[]) => {
        const weAreIn = newOccupants.some(isUs);
        setOurArea(current => {
          if (weAreIn && eachArea.topic !== undefined) return eachArea;
          if (!weAreIn && current === eachArea) return undefined;
          return current;
        });
      };
      const onTopicChange = (newTopic: string | undefined) => {
        setOurArea(current => {
          if (newTopic === undefined) return current === eachArea ? undefined : current;
          return eachArea.occupants.some(isUs) ? eachArea : current;
        });
      };
      eachArea.addListener('occupantsChange', onOccupantsChange);
      eachArea.addListener('topicChange', onTopicChange);
      return () => {
        eachArea.removeListener('occupantsChange', onOccupantsChange);
        eachArea.removeListener('topicChange', onTopicChange);
      };
    });
    // Re-sync after subscribing, in case an area changed between the first render and this effect
    // (or townController changed), since no event would be delivered for that change
    setOurArea(findOurArea());
    return () => unsubscribers.forEach(unsubscribe => unsubscribe());
  }, [townController, findOurArea]);
  return ourArea;
}

/**
 * A react hook to retrieve the active interactable areas. This hook will re-render any components
 * that use it when the set of interactable areas changes. It does *not* re-render its dependent components
 * when the state of one of those areas changes - if that is desired, see the events that are emitted
 * by each interactable area controller.
 *
 * This hook relies on the TownControllerContext.
 *
 * @returns the list of interactable area controllers that are currently "active"
 */
export function useActiveInteractableAreas(): GenericInteractableAreaController[] {
  const townController = useTownController();
  const [interactableAreas, setInteractableAreas] = useState<GenericInteractableAreaController[]>(
    (townController.gameAreas as GenericInteractableAreaController[])
      .concat(townController.conversationAreas, townController.viewingAreas)
      .filter(eachArea => eachArea.isActive()),
  );
  useEffect(() => {
    const updater = () => {
      const allAreas = (townController.gameAreas as GenericInteractableAreaController[]).concat(
        townController.conversationAreas,
        townController.viewingAreas,
      );
      setInteractableAreas(allAreas.filter(eachArea => eachArea.isActive()));
    };
    townController.addListener('interactableAreasChanged', updater);
    return () => {
      townController.removeListener('interactableAreasChanged', updater);
    };
  }, [townController]);
  return interactableAreas;
}

/**
 * A react hook to retrieve the active interactable areas. This hook will re-render any components
 * that use it when the set of interactable areas changes. It does *not* re-render its dependent components
 * when the state of one of those areas changes - if that is desired, see the events that are emitted
 * by each interactable area controller.
 *
 * This hook relies on the TownControllerContext.
 *
 * @returns the list of interactable area controllers that are currently "active"
 */
export function useActiveInteractableAreasSortedByOccupancyAndName(): GenericInteractableAreaController[] {
  const townController = useTownController();
  type InteractableAreaReadAheadOccupancy = {
    area: GenericInteractableAreaController;
    occupancy: number;
    updater?: (newOccupants: PlayerController[]) => void;
  };

  const [interactableAreas, setInteractableAreas] = useState<InteractableAreaReadAheadOccupancy[]>(
    (townController.gameAreas as GenericInteractableAreaController[])
      .concat(townController.conversationAreas, townController.viewingAreas)
      .filter(eachArea => eachArea.isActive())
      .map(area => ({ area, occupancy: area.occupants.length })),
  );

  useEffect(() => {
    const interactableAreaSorter = (
      a: InteractableAreaReadAheadOccupancy,
      b: InteractableAreaReadAheadOccupancy,
    ) => {
      if (a.occupancy === b.occupancy)
        return a.area.friendlyName.localeCompare(b.area.friendlyName, undefined, {
          numeric: true,
          sensitivity: 'base',
        });
      return b.area.occupants.length - a.area.occupants.length;
    };

    const onAreaSetChanged = () => {
      const allAreas = (townController.gameAreas as GenericInteractableAreaController[]).concat(
        townController.conversationAreas,
        townController.viewingAreas,
      );
      const activeAreas = allAreas.filter(eachArea => eachArea.isActive());
      // Update the areas, *and* the occupancy listeners by comparing the new set of areas to the old set
      setInteractableAreas(prevAreaPairs => {
        const newAreaPairs = [...prevAreaPairs]; //Copy the old set of areas
        const prevAreas = prevAreaPairs.map(eachAreaOccupancyPair => eachAreaOccupancyPair.area);
        //Find newly added areas, need to add listeners for them
        const newAreas = activeAreas.filter(eachActiveArea => !prevAreas.includes(eachActiveArea));
        //Create listeners for the new areas and add then to the new set of area-pairs
        newAreas.forEach(area => {
          // Listener for the area needs to use the "newOccupants" parameter to update the state
          const listener = (newOccupants: PlayerController[]) => {
            setInteractableAreas(areaUpdaterPrevAreas => {
              //Update our local state with the new occupancy
              const updatedPairs = areaUpdaterPrevAreas.map(eachPair => {
                //Find the area that was updated, and update its occupancy
                if (eachPair.area === area) {
                  return { ...eachPair, occupancy: newOccupants.length };
                }
                //Otherwise, return the old area, no change
                return eachPair;
              });
              // Sort the areas by occupancy and name
              updatedPairs.sort(interactableAreaSorter);
              return updatedPairs;
            });
          };
          area.addListener('occupantsChange', listener);
          const newAreaPair = { area, occupancy: area.occupants.length, updater: listener };
          newAreaPairs.push(newAreaPair);
        });
        //Find removed areas, need to remove listeners for them
        const removedAreas = prevAreas.filter(eachPrevArea => !activeAreas.includes(eachPrevArea));
        //Remove listeners for the removed areas
        removedAreas.forEach(removedArea => {
          const removedPair = prevAreaPairs.find(eachPair => eachPair.area === removedArea);
          if (removedPair && removedPair.updater) {
            removedPair.area.removeListener('occupantsChange', removedPair.updater);
          }
        });
        return newAreaPairs;
      });
    };
    townController.addListener('interactableAreasChanged', onAreaSetChanged);
    return () => {
      townController.removeListener('interactableAreasChanged', onAreaSetChanged);
    };
  }, [townController]);
  return interactableAreas.map(eachPair => eachPair.area);
}

/**
 * A react hook to return the PlayerController's corresponding to each player in the town.
 *
 * This hook will cause components that use it to re-render when the set of players in the town changes.
 *
 * This hook will *not* trigger re-renders if a player moves.
 *
 * This hook relies on the TownControllerContext.
 *
 * @returns an array of PlayerController's, representing the current set of players in the town
 */
export function usePlayers(): PlayerController[] {
  const townController = useTownController();
  const [players, setPlayers] = useState<PlayerController[]>(townController.players);
  useEffect(() => {
    townController.addListener('playersChanged', setPlayers);
    return () => {
      townController.removeListener('playersChanged', setPlayers);
    };
  }, [townController, setPlayers]);
  return players;
}

function samePlayers(a1: PlayerController[], a2: PlayerController[]) {
  if (a1.length !== a2.length) return false;
  const ids1 = a1.map(p => p.id).sort();
  const ids2 = a2.map(p => p.id).sort();
  return _.isEqual(ids1, ids2);
}

/**
 * A react hook to retrieve the interactable that is *currently* be interacted with by the player in this frontend.
 * A player is "interacting" with the Interactable if they are within it, and press the spacebar.
 *
 * This hook will cause any component that uses it to re-render when the object that the player is interacting with changes.
 *
 * This hook relies on the TownControllerContext.
 *
 * @param interactableType
 */
export function useInteractable<T extends Interactable>(
  interactableType: T['name'],
): T | undefined {
  const townController = useTownController();
  const [interactable, setInteractable] = useState<T | undefined>(undefined);
  useEffect(() => {
    const onInteract = (interactWith: T) => {
      setInteractable(interactWith);
    };
    const offInteract = () => {
      setInteractable(undefined);
    };
    townController.interactableEmitter.on(interactableType, onInteract);
    townController.interactableEmitter.on('endInteraction', offInteract);

    return () => {
      townController.interactableEmitter.off(interactableType, onInteract);
      townController.interactableEmitter.off('endInteraction', offInteract);
    };
  }, [interactableType, townController, setInteractable]);
  return interactable;
}
/**
 * A react hook to retrieve the players that should be included in the video call
 *
 * This hook will cause components that  use it to re-render when the set of players in the video call changes.
 *
 * This hook relies on the TownControllerContext.
 * @returns
 */
export function usePlayersInVideoCall(): PlayerController[] {
  const townController = useTownController();
  const [playersInCall, setPlayersInCall] = useState<PlayerController[]>([]);
  useEffect(() => {
    let lastRecalculatedNearbyPlayers = 0;
    let prevNearbyPlayers: PlayerController[] = [];
    const updatePlayersInCall = () => {
      const now = Date.now();
      // To reduce re-renders, only recalculate the nearby players every so often
      if (now - lastRecalculatedNearbyPlayers > CALCULATE_NEARBY_PLAYERS_DELAY_MS) {
        lastRecalculatedNearbyPlayers = now;
        const nearbyPlayers = townController.nearbyPlayers();
        if (!samePlayers(nearbyPlayers, prevNearbyPlayers)) {
          prevNearbyPlayers = nearbyPlayers;
          setPlayersInCall(nearbyPlayers);
        }
      }
    };
    townController.addListener('playerMoved', updatePlayersInCall);
    townController.addListener('playersChanged', updatePlayersInCall);
    updatePlayersInCall();
    return () => {
      townController.removeListener('playerMoved', updatePlayersInCall);
      townController.removeListener('playersChanged', updatePlayersInCall);
    };
  }, [townController, setPlayersInCall]);
  return playersInCall;
}
