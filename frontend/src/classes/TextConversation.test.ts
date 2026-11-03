import EventEmitter from 'events';
import { nanoid } from 'nanoid';
import { ChatMessage } from '../types/CoveyTownSocket';
import TextConversation from './TextConversation';
import TownController from './TownController';

/**
 * A minimal stand-in for TownController: a real EventEmitter (so listener bookkeeping is genuine)
 * plus the few members TextConversation uses.
 */
class FakeTownController extends EventEmitter {
  userName = 'tester';

  emitChatMessage = jest.fn();

  getChatMessages = jest.fn().mockResolvedValue([]);
}

const makeMessage = (interactableID?: string): ChatMessage => ({
  author: 'someone',
  sid: nanoid(),
  body: nanoid(),
  dateCreated: new Date(),
  interactableID,
});

describe('TextConversation', () => {
  let controller: FakeTownController;
  const asTownController = () => controller as unknown as TownController;

  beforeEach(() => {
    controller = new FakeTownController();
  });

  it('Only delivers messages addressed to its own channel', () => {
    const townChat = new TextConversation(asTownController());
    const areaChat = new TextConversation(asTownController(), 'Table 1');
    const townCb = jest.fn();
    const areaCb = jest.fn();
    townChat.onMessageAdded(townCb);
    areaChat.onMessageAdded(areaCb);

    const toTown = makeMessage();
    const toArea = makeMessage('Table 1');
    controller.emit('chatMessage', toTown);
    controller.emit('chatMessage', toArea);

    expect(townCb).toHaveBeenCalledTimes(1);
    expect(townCb).toHaveBeenCalledWith(toTown);
    expect(areaCb).toHaveBeenCalledTimes(1);
    expect(areaCb).toHaveBeenCalledWith(toArea);
  });

  it('Sends messages tagged with its interactableID', () => {
    const areaChat = new TextConversation(asTownController(), 'Table 1');
    areaChat.sendMessage('hello');
    expect(controller.emitChatMessage).toHaveBeenCalledWith(
      expect.objectContaining({ body: 'hello', interactableID: 'Table 1', author: 'tester' }),
    );
  });

  describe('close', () => {
    it("Does not remove other conversations' listeners", () => {
      const townChat = new TextConversation(asTownController());
      const areaChat = new TextConversation(asTownController(), 'Table 1');
      const townCb = jest.fn();
      townChat.onMessageAdded(townCb);

      areaChat.close();
      controller.emit('chatMessage', makeMessage());

      expect(townCb).toHaveBeenCalledTimes(1);
    });
    it('Removes exactly the listeners it registered', () => {
      const unrelated = jest.fn();
      controller.addListener('chatMessage', unrelated);
      const areaChat = new TextConversation(asTownController(), 'Table 1');
      expect(controller.listenerCount('chatMessage')).toBe(2);
      expect(controller.listenerCount('conversationAreaChatCleared')).toBe(1);

      areaChat.close();

      expect(controller.listenerCount('chatMessage')).toBe(1);
      expect(controller.listenerCount('conversationAreaChatCleared')).toBe(0);
      expect(controller.listeners('chatMessage')).toEqual([unrelated]);
    });
  });

  describe('onCleared', () => {
    it('Fires when its conversation area is cleared', () => {
      const areaChat = new TextConversation(asTownController(), 'Table 1');
      const cleared = jest.fn();
      areaChat.onCleared(cleared);
      controller.emit('conversationAreaChatCleared', 'Table 1');
      expect(cleared).toHaveBeenCalledTimes(1);
    });
    it('Does not fire for other areas or for the town-wide conversation', () => {
      const areaChat = new TextConversation(asTownController(), 'Table 1');
      const townChat = new TextConversation(asTownController());
      const areaCleared = jest.fn();
      const townCleared = jest.fn();
      areaChat.onCleared(areaCleared);
      townChat.onCleared(townCleared);

      controller.emit('conversationAreaChatCleared', 'Table 2');

      expect(areaCleared).not.toHaveBeenCalled();
      expect(townCleared).not.toHaveBeenCalled();
    });
    it('Stops firing after offCleared or close', () => {
      const areaChat = new TextConversation(asTownController(), 'Table 1');
      const cleared = jest.fn();
      areaChat.onCleared(cleared);
      areaChat.offCleared(cleared);
      controller.emit('conversationAreaChatCleared', 'Table 1');

      const other = new TextConversation(asTownController(), 'Table 1');
      const otherCleared = jest.fn();
      other.onCleared(otherCleared);
      other.close();
      controller.emit('conversationAreaChatCleared', 'Table 1');

      expect(cleared).not.toHaveBeenCalled();
      expect(otherCleared).not.toHaveBeenCalled();
    });
  });
});
