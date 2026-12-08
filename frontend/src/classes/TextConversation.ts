import { nanoid } from 'nanoid';
import { ChatMessage, InteractableID } from '../types/CoveyTownSocket';
import TownController from './TownController';

/**
 * A basic representation of a text conversation, bridged over a socket.io client.
 *
 * The interface deliberately mirrors the conversations API the chat UI was originally written
 * against, so `ChatWindow` and `ChatInput` consume it as a drop-in replacement.
 */
export default class TextConversation {
  private _coveyTownController: TownController;

  private _callbacks: MessageCallback[] = [];

  private _clearedCallbacks: ClearedCallback[] = [];

  private _authorName: string;

  private _interactableID?: string;

  /* The listeners this conversation registered on the town controller, kept so close() removes only these */
  private readonly _chatMessageListener: (message: ChatMessage) => void;

  private readonly _chatClearedListener: (interactableID: InteractableID) => void;

  /**
   * Create a new Text Conversation
   * Optionally, provide an interactableID to associate this conversation with an interactable
   */
  public constructor(coveyTownController: TownController, interactableID?: string) {
    this._coveyTownController = coveyTownController;
    this._authorName = coveyTownController.userName;
    this._interactableID = interactableID;
    this._chatMessageListener = (message: ChatMessage) => {
      if (message.interactableID === interactableID) {
        message.dateCreated = new Date(message.dateCreated);
        this._onChatMessage(message);
      }
    };
    this._chatClearedListener = (clearedID: InteractableID) => {
      if (interactableID !== undefined && clearedID === interactableID) {
        this._clearedCallbacks.forEach(cb => cb());
      }
    };
    this._coveyTownController.addListener('chatMessage', this._chatMessageListener);
    this._coveyTownController.addListener('conversationAreaChatCleared', this._chatClearedListener);
  }

  private _onChatMessage(message: ChatMessage) {
    this._callbacks.forEach(cb => cb(message));
  }

  /**
   * Send a text message to this channel
   * @param message
   */
  public sendMessage(message: string) {
    const msg: ChatMessage = {
      sid: nanoid(),
      body: message,
      author: this._authorName,
      dateCreated: new Date(),
      interactableID: this._interactableID,
    };
    this._coveyTownController.emitChatMessage(msg);
  }

  public getMessages(): Promise<ChatMessage[]> {
    return this._coveyTownController.getChatMessages(this._interactableID);
  }

  /**
   * Register an event listener for processing new chat messages
   * @param event
   * @param cb
   */
  public onMessageAdded(cb: MessageCallback) {
    this._callbacks.push(cb);
  }

  /**
   * Removes an event listener for processing new chat messages
   * @param cb
   */
  public offMessageAdded(cb: MessageCallback) {
    this._callbacks = this._callbacks.filter(_cb => _cb !== cb);
  }

  /**
   * Register a listener called when the townService clears this conversation's history
   * (a conversation area's session ended). Never fires for the town-wide conversation.
   * @param cb
   */
  public onCleared(cb: ClearedCallback) {
    this._clearedCallbacks.push(cb);
  }

  /**
   * Removes a listener registered with onCleared
   * @param cb
   */
  public offCleared(cb: ClearedCallback) {
    this._clearedCallbacks = this._clearedCallbacks.filter(_cb => _cb !== cb);
  }

  /**
   * Release the resources used by this conversation.
   *
   * Only removes this conversation's own listeners, so closing one channel (e.g. a conversation
   * area's) does not stop other channels (e.g. the town-wide chat) from receiving messages.
   */
  public close(): void {
    this._coveyTownController.removeListener('chatMessage', this._chatMessageListener);
    this._coveyTownController.removeListener(
      'conversationAreaChatCleared',
      this._chatClearedListener,
    );
  }
}
type MessageCallback = (message: ChatMessage) => void;
type ClearedCallback = () => void;
