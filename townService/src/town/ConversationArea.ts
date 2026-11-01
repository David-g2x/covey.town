import { ITiledMapObject } from '@jonbell/tiled-map-type-guard';
import InvalidParametersError from '../lib/InvalidParametersError';
import Player from '../lib/Player';
import {
  BoundingBox,
  ChatMessage,
  ConversationArea as ConversationAreaModel,
  InteractableCommand,
  InteractableCommandReturnType,
  TownEmitter,
} from '../types/CoveyTownSocket';
import { logChatDebug } from '../Utils';
import InteractableArea from './InteractableArea';

/** Maximum number of chat messages retained in a single conversation area's buffer */
export const MAX_AREA_CHAT_MESSAGES = 200;

export default class ConversationArea extends InteractableArea {
  /* The topic of the conversation area, or undefined if it is not set */
  public topic?: string;

  /* Chat messages sent in this area during its current session, oldest first */
  private _chatMessages: ChatMessage[] = [];

  /** A copy of the chat messages logged in this area's current session, oldest first */
  public get chatMessages(): ChatMessage[] {
    return [...this._chatMessages];
  }

  /**
   * Logs a chat message to this area's buffer, evicting the oldest message once the
   * buffer exceeds MAX_AREA_CHAT_MESSAGES.
   *
   * @param message the message to log; callers are responsible for routing only messages
   *  addressed to this area
   */
  public addChatMessage(message: ChatMessage): void {
    this._chatMessages.push(message);
    if (this._chatMessages.length > MAX_AREA_CHAT_MESSAGES) {
      this._chatMessages.shift();
    }
  }

  /** The conversation area is "active" when there are players inside of it  */
  public get isActive(): boolean {
    return this._occupants.length > 0;
  }

  /**
   * Creates a new ConversationArea
   *
   * @param conversationAreaModel model containing this area's current topic and its ID
   * @param coordinates  the bounding box that defines this conversation area
   * @param townEmitter a broadcast emitter that can be used to emit updates to players
   */
  public constructor(
    { topic, id }: Omit<ConversationAreaModel, 'type'>,
    coordinates: BoundingBox,
    townEmitter: TownEmitter,
  ) {
    super(id, coordinates, townEmitter);
    this.topic = topic;
  }

  /**
   * Removes a player from this conversation area.
   *
   * Extends the base behavior of InteractableArea so that when the last player leaves, the session ends:
   * the topic is set to undefined, the area's chat buffer is purged, and players in the town are notified
   * via an interactableUpdate event and a conversationAreaChatCleared event.
   *
   * @param player
   */
  public remove(player: Player) {
    super.remove(player);
    if (this._occupants.length === 0) {
      const purgedCount = this._chatMessages.length;
      this.topic = undefined;
      this._chatMessages = [];
      logChatDebug(
        `area "${this.id}" session ended: purged ${purgedCount} msgs, emitting conversationAreaChatCleared`,
      );
      this._emitAreaChanged();
      this._townEmitter.emit('conversationAreaChatCleared', this.id);
    }
  }

  /**
   * Convert this ConversationArea instance to a simple ConversationAreaModel suitable for
   * transporting over a socket to a client.
   */
  public toModel(): ConversationAreaModel {
    return {
      id: this.id,
      occupants: this.occupantsByID,
      topic: this.topic,
      type: 'ConversationArea',
    };
  }

  /**
   * Creates a new ConversationArea object that will represent a Conversation Area object in the town map.
   * @param mapObject An ITiledMapObject that represents a rectangle in which this conversation area exists
   * @param broadcastEmitter An emitter that can be used by this conversation area to broadcast updates
   * @returns
   */
  public static fromMapObject(
    mapObject: ITiledMapObject,
    broadcastEmitter: TownEmitter,
  ): ConversationArea {
    const { name, width, height } = mapObject;
    if (!width || !height) {
      throw new Error(`Malformed viewing area ${name}`);
    }
    const rect: BoundingBox = { x: mapObject.x, y: mapObject.y, width, height };
    return new ConversationArea({ id: name, occupants: [] }, rect, broadcastEmitter);
  }

  public handleCommand<
    CommandType extends InteractableCommand,
  >(): InteractableCommandReturnType<CommandType> {
    throw new InvalidParametersError('Unknown command type');
  }
}
