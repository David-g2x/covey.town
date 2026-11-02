import { nanoid } from 'nanoid';
import ConversationChatBuffer, {
  MAX_MESSAGES_PER_AREA,
  StampedChatMessage,
} from './ConversationChatBuffer';

describe('ConversationChatBuffer', () => {
  let clockTime: number;
  let buffer: ConversationChatBuffer;
  const areaA = 'Foyer Table 1';
  const areaB = 'Foyer Table 2';
  const alice = 'player-alice';
  const bob = 'player-bob';

  /** Moves the injected clock forward and returns the new time */
  function advanceTo(time: number): number {
    clockTime = time;
    return time;
  }

  function message(overrides: Partial<StampedChatMessage> = {}): StampedChatMessage {
    return {
      author: 'Alice',
      playerID: alice,
      body: nanoid(),
      timestamp: clockTime,
      ...overrides,
    };
  }

  beforeEach(() => {
    clockTime = 1000;
    buffer = new ConversationChatBuffer(() => clockTime);
  });

  describe('sessions', () => {
    it('Has no session for an area until one is started', () => {
      expect(buffer.hasSession(areaA)).toBe(false);
      expect(buffer.topicSetAt(areaA)).toBeUndefined();
      expect(buffer.messageCount(areaA)).toBe(0);
      expect(buffer.getWindow(areaA, alice)).toBeUndefined();
    });
    it('Records topicSetAt from the clock when no time is given', () => {
      buffer.startSession(areaA);
      expect(buffer.topicSetAt(areaA)).toBe(1000);
    });
    it('Records an explicitly given topicSetAt', () => {
      buffer.startSession(areaA, 777);
      expect(buffer.topicSetAt(areaA)).toBe(777);
    });
    it('Starting a session again discards the previous history', () => {
      buffer.startSession(areaA, 100);
      buffer.captureMessage(areaA, message({ timestamp: 150 }));
      buffer.startSession(areaA, 200);
      expect(buffer.messageCount(areaA)).toBe(0);
      expect(buffer.topicSetAt(areaA)).toBe(200);
    });
  });

  describe('captureMessage', () => {
    beforeEach(() => buffer.startSession(areaA, 100));

    it('Keeps messages in the order they arrived', () => {
      const first = message({ body: 'first', timestamp: 110 });
      const second = message({ body: 'second', timestamp: 120 });
      buffer.captureMessage(areaA, first);
      buffer.captureMessage(areaA, second);
      expect(buffer.getWindow(areaA, bob, 200)?.messages).toEqual([first, second]);
    });
    it('Rejects a message for an area that has no session', () => {
      expect(() => buffer.captureMessage('No Such Area', message())).toThrowError(
        /not a conversation area with a live session/,
      );
    });
    it('Rejects a message for an area whose session was cleared', () => {
      buffer.clear(areaA);
      expect(() => buffer.captureMessage(areaA, message())).toThrowError(
        /not a conversation area with a live session/,
      );
    });
    it(`Caps an area at ${MAX_MESSAGES_PER_AREA} messages, dropping the oldest`, () => {
      for (let i = 0; i < MAX_MESSAGES_PER_AREA + 10; i++) {
        buffer.captureMessage(areaA, message({ body: `message ${i}`, timestamp: 110 + i }));
      }
      const kept = buffer.getWindow(areaA, bob, 99999)?.messages ?? [];
      expect(buffer.messageCount(areaA)).toBe(MAX_MESSAGES_PER_AREA);
      expect(kept[0].body).toBe('message 10');
      expect(kept[kept.length - 1].body).toBe(`message ${MAX_MESSAGES_PER_AREA + 9}`);
    });
  });

  describe('per-area isolation', () => {
    it('Keeps each area’s messages, topic time and entries separate', () => {
      buffer.startSession(areaA, 100);
      buffer.startSession(areaB, 200);
      buffer.captureMessage(areaA, message({ body: 'in A', timestamp: 110 }));
      buffer.recordEntry(areaA, alice, 120);

      expect(buffer.messageCount(areaA)).toBe(1);
      expect(buffer.messageCount(areaB)).toBe(0);
      expect(buffer.topicSetAt(areaA)).toBe(100);
      expect(buffer.topicSetAt(areaB)).toBe(200);
      // alice is in A but not in B, so her window in B runs to now
      expect(buffer.getWindow(areaA, alice, 300)?.end).toBe(120);
      expect(buffer.getWindow(areaB, alice, 300)?.end).toBe(300);
    });
    it('Clearing one area leaves the other untouched', () => {
      buffer.startSession(areaA, 100);
      buffer.startSession(areaB, 100);
      buffer.captureMessage(areaB, message({ timestamp: 110 }));
      buffer.clear(areaA);
      expect(buffer.hasSession(areaA)).toBe(false);
      expect(buffer.hasSession(areaB)).toBe(true);
      expect(buffer.messageCount(areaB)).toBe(1);
    });
  });

  describe('getWindow', () => {
    beforeEach(() => {
      buffer.startSession(areaA, 100);
      buffer.captureMessage(areaA, message({ body: 'before Alice', timestamp: 110 }));
      buffer.captureMessage(areaA, message({ body: 'after Alice', timestamp: 130 }));
    });

    it('Starts at topicSetAt', () => {
      expect(buffer.getWindow(areaA, bob, 200)?.start).toBe(100);
    });
    it('Ends at the entry time for a player who is in the area, with only what they missed', () => {
      buffer.recordEntry(areaA, alice, 120);
      const window = buffer.getWindow(areaA, alice, 500);
      expect(window?.end).toBe(120);
      expect(window?.messages.map(eachMessage => eachMessage.body)).toEqual(['before Alice']);
    });
    it('Ends at now for a player who is not in the area, covering everything so far', () => {
      const window = buffer.getWindow(areaA, bob, 500);
      expect(window?.end).toBe(500);
      expect(window?.messages.map(eachMessage => eachMessage.body)).toEqual([
        'before Alice',
        'after Alice',
      ]);
    });
    it('Ends at now for a player who has left the area', () => {
      buffer.recordEntry(areaA, alice, 120);
      buffer.recordExit(areaA, alice);
      expect(buffer.getWindow(areaA, alice, 500)?.end).toBe(500);
    });
    it('Includes a message stamped exactly at the entry time', () => {
      buffer.captureMessage(areaA, message({ body: 'at the door', timestamp: 125 }));
      buffer.recordEntry(areaA, alice, 125);
      expect(buffer.getWindow(areaA, alice, 500)?.messages.map(m => m.body)).toEqual([
        'before Alice',
        'at the door',
      ]);
    });
    it('Gives an empty window to a player who was there when the topic was set', () => {
      buffer.recordEntry(areaA, alice, 100);
      const window = buffer.getWindow(areaA, alice, 500);
      expect(window).toEqual({ start: 100, end: 100, messages: [] });
    });
    it('Never ends before it starts, even for a player who entered before the topic', () => {
      buffer.recordEntry(areaA, alice, 50);
      const window = buffer.getWindow(areaA, alice, 500);
      expect(window?.start).toBe(100);
      expect(window?.end).toBe(100);
      expect(window?.messages).toEqual([]);
    });
    it('Returns copies, so editing a returned message does not change a later window', () => {
      const returned = buffer.getWindow(areaA, bob, 500)?.messages ?? [];
      expect(returned).toHaveLength(2);
      (returned[0] as StampedChatMessage).body = 'tampered';

      expect(
        buffer.getWindow(areaA, bob, 500)?.messages.map(eachMessage => eachMessage.body),
      ).toEqual(['before Alice', 'after Alice']);
    });
    it('Uses the clock when no now is given', () => {
      advanceTo(140);
      expect(buffer.getWindow(areaA, bob)?.end).toBe(140);
    });
  });

  describe('re-entry keeps the latest entry', () => {
    it('Covers the whole session up to the latest re-entry, including what they already saw', () => {
      buffer.startSession(areaA, 100);
      buffer.recordEntry(areaA, alice, 110);
      buffer.captureMessage(areaA, message({ body: 'while Alice was here', timestamp: 120 }));
      buffer.recordExit(areaA, alice);
      buffer.captureMessage(areaA, message({ body: 'while Alice was away', timestamp: 130 }));
      buffer.recordEntry(areaA, alice, 140);

      const window = buffer.getWindow(areaA, alice, 500);
      expect(window?.end).toBe(140);
      // The whole session up to re-entry: the buffer does not track what she already read
      expect(window?.messages.map(eachMessage => eachMessage.body)).toEqual([
        'while Alice was here',
        'while Alice was away',
      ]);
    });
    it('Replaces an earlier entry time rather than keeping it', () => {
      buffer.startSession(areaA, 100);
      buffer.recordEntry(areaA, alice, 110);
      buffer.recordEntry(areaA, alice, 160);
      expect(buffer.getWindow(areaA, alice, 500)?.end).toBe(160);
    });
  });

  describe('empty window', () => {
    it('Reports a window with no messages when a topic is set but nobody has spoken', () => {
      buffer.startSession(areaA, 100);
      const window = buffer.getWindow(areaA, bob, 500);
      expect(window?.messages).toEqual([]);
      expect(buffer.messageCount(areaA)).toBe(0);
    });
  });

  describe('clear', () => {
    it('Deletes the history, so the next session starts empty', () => {
      buffer.startSession(areaA, 100);
      buffer.recordEntry(areaA, alice, 110);
      buffer.captureMessage(areaA, message({ timestamp: 120 }));
      buffer.clear(areaA);

      expect(buffer.hasSession(areaA)).toBe(false);
      expect(buffer.messageCount(areaA)).toBe(0);
      expect(buffer.topicSetAt(areaA)).toBeUndefined();

      buffer.startSession(areaA, 300);
      expect(buffer.messageCount(areaA)).toBe(0);
      // the old entry time is gone too, so her window runs to now
      expect(buffer.getWindow(areaA, alice, 400)?.end).toBe(400);
    });
    it('Does nothing for an area with no session', () => {
      expect(() => buffer.clear('No Such Area')).not.toThrow();
    });
  });

  describe('calls for an area with no session are ignored rather than throwing', () => {
    it.each([
      ['recordEntry', () => buffer.recordEntry('No Such Area', alice, 100)],
      ['recordExit', () => buffer.recordExit('No Such Area', alice)],
    ])('%s', (_name, call) => {
      expect(call).not.toThrow();
      expect(buffer.hasSession('No Such Area')).toBe(false);
    });
  });
});
