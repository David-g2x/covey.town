import { mock, mockClear } from 'jest-mock-extended';
import { nanoid } from 'nanoid';
import Player from '../lib/Player';
import { getLastEmittedEvent } from '../TestUtils';
import { ChatMessage, TownEmitter } from '../types/CoveyTownSocket';
import ConversationArea, { MAX_AREA_CHAT_MESSAGES } from './ConversationArea';

describe('ConversationArea', () => {
  const testAreaBox = { x: 100, y: 100, width: 100, height: 100 };
  let testArea: ConversationArea;
  const townEmitter = mock<TownEmitter>();
  const topic = nanoid();
  const id = nanoid();
  let newPlayer: Player;

  beforeEach(() => {
    mockClear(townEmitter);
    testArea = new ConversationArea({ topic, id, occupants: [] }, testAreaBox, townEmitter);
    newPlayer = new Player(nanoid(), mock<TownEmitter>());
    testArea.add(newPlayer);
  });
  describe('add', () => {
    it('Adds the player to the occupants list and emits an interactableUpdate event', () => {
      expect(testArea.occupantsByID).toEqual([newPlayer.id]);

      const lastEmittedUpdate = getLastEmittedEvent(townEmitter, 'interactableUpdate');
      expect(lastEmittedUpdate).toEqual({
        topic,
        id,
        occupants: [newPlayer.id],
        type: 'ConversationArea',
      });
    });
    it("Sets the player's conversationLabel and emits an update for their location", () => {
      expect(newPlayer.location.interactableID).toEqual(id);

      const lastEmittedMovement = getLastEmittedEvent(townEmitter, 'playerMoved');
      expect(lastEmittedMovement.location.interactableID).toEqual(id);
    });
  });
  describe('remove', () => {
    it('Removes the player from the list of occupants and emits an interactableUpdate event', () => {
      // Add another player so that we are not also testing what happens when the last player leaves
      const extraPlayer = new Player(nanoid(), mock<TownEmitter>());
      testArea.add(extraPlayer);
      testArea.remove(newPlayer);

      expect(testArea.occupantsByID).toEqual([extraPlayer.id]);
      const lastEmittedUpdate = getLastEmittedEvent(townEmitter, 'interactableUpdate');
      expect(lastEmittedUpdate).toEqual({
        topic,
        id,
        occupants: [extraPlayer.id],
        type: 'ConversationArea',
      });
    });
    it("Clears the player's conversationLabel and emits an update for their location", () => {
      testArea.remove(newPlayer);
      expect(newPlayer.location.interactableID).toBeUndefined();
      const lastEmittedMovement = getLastEmittedEvent(townEmitter, 'playerMoved');
      expect(lastEmittedMovement.location.interactableID).toBeUndefined();
    });
    it('Clears the topic of the conversation area when the last occupant leaves', () => {
      testArea.remove(newPlayer);
      const lastEmittedUpdate = getLastEmittedEvent(townEmitter, 'interactableUpdate');
      expect(lastEmittedUpdate).toEqual({
        topic: undefined,
        id,
        occupants: [],
        type: 'ConversationArea',
      });
      expect(testArea.topic).toBeUndefined();
    });
  });
  describe('chat buffer', () => {
    const makeMessage = (body: string): ChatMessage => ({
      author: newPlayer.id,
      sid: nanoid(),
      body,
      dateCreated: new Date(),
      interactableID: id,
    });

    it('Starts empty', () => {
      expect(testArea.chatMessages).toEqual([]);
    });
    it('Logs messages in the order they were added', () => {
      const first = makeMessage('first');
      const second = makeMessage('second');
      testArea.addChatMessage(first);
      testArea.addChatMessage(second);
      expect(testArea.chatMessages).toEqual([first, second]);
    });
    it('Returns a copy so callers cannot mutate the buffer', () => {
      testArea.addChatMessage(makeMessage('hello'));
      testArea.chatMessages.pop();
      expect(testArea.chatMessages).toHaveLength(1);
    });
    it(`Evicts the oldest message once more than ${MAX_AREA_CHAT_MESSAGES} are logged`, () => {
      const messages = Array.from({ length: MAX_AREA_CHAT_MESSAGES + 1 }, (_, i) =>
        makeMessage(`message ${i}`),
      );
      messages.forEach(eachMessage => testArea.addChatMessage(eachMessage));
      expect(testArea.chatMessages).toHaveLength(MAX_AREA_CHAT_MESSAGES);
      expect(testArea.chatMessages[0]).toBe(messages[1]);
      expect(testArea.chatMessages[MAX_AREA_CHAT_MESSAGES - 1]).toBe(messages[MAX_AREA_CHAT_MESSAGES]);
    });
    it('Keeps the buffer and does not emit conversationAreaChatCleared while occupants remain', () => {
      const extraPlayer = new Player(nanoid(), mock<TownEmitter>());
      testArea.add(extraPlayer);
      const message = makeMessage('still here');
      testArea.addChatMessage(message);
      testArea.remove(newPlayer);
      expect(testArea.chatMessages).toEqual([message]);
      expect(townEmitter.emit).not.toHaveBeenCalledWith('conversationAreaChatCleared', id);
    });
    it('Purges the buffer and emits conversationAreaChatCleared when the last occupant leaves', () => {
      testArea.addChatMessage(makeMessage('goodbye'));
      testArea.remove(newPlayer);
      expect(testArea.chatMessages).toEqual([]);
      expect(getLastEmittedEvent(townEmitter, 'conversationAreaChatCleared')).toEqual(id);
      expect(townEmitter.emit).toHaveBeenCalledWith('conversationAreaChatCleared', id);
    });
    it('Does not leak messages from a previous session into the next one', () => {
      testArea.addChatMessage(makeMessage('old session'));
      testArea.remove(newPlayer);

      testArea.topic = 'new topic';
      testArea.add(newPlayer);
      const fresh = makeMessage('new session');
      testArea.addChatMessage(fresh);
      expect(testArea.chatMessages).toEqual([fresh]);
    });
  });
  test('toModel sets the ID, topic and occupants and sets no other properties', () => {
    const model = testArea.toModel();
    expect(model).toEqual({
      id,
      topic,
      occupants: [newPlayer.id],
      type: 'ConversationArea',
    });
  });
  describe('fromMapObject', () => {
    it('Throws an error if the width or height are missing', () => {
      expect(() =>
        ConversationArea.fromMapObject(
          { id: 1, name: nanoid(), visible: true, x: 0, y: 0 },
          townEmitter,
        ),
      ).toThrowError();
    });
    it('Creates a new conversation area using the provided boundingBox and id, with an empty occupants list', () => {
      const x = 30;
      const y = 20;
      const width = 10;
      const height = 20;
      const name = 'name';
      const val = ConversationArea.fromMapObject(
        { x, y, width, height, name, id: 10, visible: true },
        townEmitter,
      );
      expect(val.boundingBox).toEqual({ x, y, width, height });
      expect(val.id).toEqual(name);
      expect(val.topic).toBeUndefined();
      expect(val.occupantsByID).toEqual([]);
    });
  });
});
