import { MAX_TRANSCRIPT_LENGTH, MAX_TRANSCRIPT_MESSAGE_LENGTH } from './CatchUpLimits';
import { cutText, excerptCatchUpWindow, serializeCatchUpTranscript } from './CatchUpPrompt';

const message = (body: string, author = 'Alex') => ({
  author,
  body,
  playerID: 'private-id',
  timestamp: 0,
});

describe('cutText', () => {
  it('leaves text within the limit unchanged', () => {
    expect(cutText('hello', 5)).toBe('hello');
  });
  it('cuts longer text to the limit, ending in an ellipsis', () => {
    expect(cutText('hello world', 8)).toBe('hello w…');
    expect(cutText('hello world', 8)).toHaveLength(8);
  });
  it('does not leave a space before the ellipsis', () => {
    expect(cutText('hello world', 7)).toBe('hello…');
  });
  it(`cuts to ${MAX_TRANSCRIPT_MESSAGE_LENGTH} characters by default`, () => {
    expect(cutText('a'.repeat(1000))).toHaveLength(MAX_TRANSCRIPT_MESSAGE_LENGTH);
  });
});

describe('excerptCatchUpWindow', () => {
  it('keeps a short window whole, with only authors and bodies', () => {
    expect(
      excerptCatchUpWindow('Demo', { messages: [message('hi'), message('hey', 'Sam')] }),
    ).toEqual({
      messages: [
        { author: 'Alex', body: 'hi' },
        { author: 'Sam', body: 'hey' },
      ],
      omittedCount: 0,
    });
  });

  it('cuts each long message body', () => {
    const { messages } = excerptCatchUpWindow('Demo', { messages: [message('a'.repeat(5000))] });
    expect(messages[0].body).toHaveLength(MAX_TRANSCRIPT_MESSAGE_LENGTH);
    expect(messages[0].body.endsWith('…')).toBe(true);
  });

  it('never cuts author names, which the reply is checked against', () => {
    const longName = 'n'.repeat(MAX_TRANSCRIPT_MESSAGE_LENGTH + 10);
    expect(
      excerptCatchUpWindow('Demo', { messages: [message('hi', longName)] }).messages[0].author,
    ).toBe(longName);
  });

  it('keeps the most recent messages that fit, dropping the oldest', () => {
    const messages = ['one', 'two', 'three', 'four'].map(body => message(body));
    // The topic and omitted count take 58 characters, and each message here about 33
    const excerpt = excerptCatchUpWindow('Demo', { messages }, { maxLength: 130 });
    expect(excerpt.messages.map(m => m.body)).toEqual(['three', 'four']);
    expect(excerpt.omittedCount).toBe(2);
  });

  it('keeps nothing when even the newest message does not fit', () => {
    const messages = [message('old'), message('newest', 'n'.repeat(MAX_TRANSCRIPT_LENGTH))];
    expect(excerptCatchUpWindow('Demo', { messages })).toEqual({ messages: [], omittedCount: 2 });
  });

  it.each([
    ['a short topic', 'Demo'],
    ['a long topic that grows when escaped', '"'.repeat(2000)],
  ])(
    `keeps the whole transcript within ${MAX_TRANSCRIPT_LENGTH} characters with %s`,
    (_, topic) => {
      // 500 pasted messages of 2,000 characters, with quotes that grow when escaped
      const messages = Array.from({ length: 500 }, (_unused, i) =>
        message(`${i} ${'"'.repeat(2000)}`),
      );
      const excerpt = excerptCatchUpWindow(topic, { messages });
      expect(serializeCatchUpTranscript(topic, excerpt).length).toBeLessThanOrEqual(
        MAX_TRANSCRIPT_LENGTH,
      );
      expect(excerpt.messages[excerpt.messages.length - 1].body.startsWith('499 ')).toBe(true);
      expect(excerpt.omittedCount + excerpt.messages.length).toBe(500);
      expect(excerpt.omittedCount).toBeGreaterThan(0);
    },
  );

  it('counts the topic and omitted count toward the limit at every size', () => {
    const messages = Array.from({ length: 20 }, (_, i) => message(`message ${i}`));
    for (let maxLength = 100; maxLength < 1000; maxLength++) {
      const excerpt = excerptCatchUpWindow('Demo', { messages }, { maxLength });
      expect(serializeCatchUpTranscript('Demo', excerpt).length).toBeLessThanOrEqual(maxLength);
    }
  });
});

describe('serializeCatchUpTranscript', () => {
  it('sends the topic and messages, with no count when nothing was left out', () => {
    expect(
      JSON.parse(
        serializeCatchUpTranscript('Demo', {
          messages: [{ author: 'Alex', body: 'hi' }],
          omittedCount: 0,
        }),
      ),
    ).toEqual({ topic: 'Demo', messages: [{ author: 'Alex', body: 'hi' }] });
  });

  it('says how many earlier messages were left out', () => {
    expect(
      JSON.parse(serializeCatchUpTranscript('Demo', { messages: [], omittedCount: 3 })),
    ).toMatchObject({ omittedEarlierMessages: 3 });
  });

  it('cuts a long topic', () => {
    const { topic } = JSON.parse(
      serializeCatchUpTranscript('t'.repeat(2000), { messages: [], omittedCount: 0 }),
    );
    expect(topic).toHaveLength(MAX_TRANSCRIPT_MESSAGE_LENGTH);
  });
});
