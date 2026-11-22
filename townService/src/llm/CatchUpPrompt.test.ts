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
    expect(excerptCatchUpWindow({ messages: [message('hi'), message('hey', 'Sam')] })).toEqual({
      messages: [
        { author: 'Alex', body: 'hi' },
        { author: 'Sam', body: 'hey' },
      ],
      omittedCount: 0,
    });
  });

  it('cuts each long message body', () => {
    const { messages } = excerptCatchUpWindow({ messages: [message('a'.repeat(5000))] });
    expect(messages[0].body).toHaveLength(MAX_TRANSCRIPT_MESSAGE_LENGTH);
    expect(messages[0].body.endsWith('…')).toBe(true);
  });

  it('never cuts author names, which the reply is checked against', () => {
    const longName = 'n'.repeat(MAX_TRANSCRIPT_MESSAGE_LENGTH + 10);
    expect(excerptCatchUpWindow({ messages: [message('hi', longName)] }).messages[0].author).toBe(
      longName,
    );
  });

  it('keeps the most recent messages that fit, dropping the oldest', () => {
    const messages = ['one', 'two', 'three', 'four'].map(body => message(body));
    // Each serialized message here is about 30 characters
    const excerpt = excerptCatchUpWindow({ messages }, { maxLength: 70 });
    expect(excerpt.messages.map(m => m.body)).toEqual(['three', 'four']);
    expect(excerpt.omittedCount).toBe(2);
  });

  it('always keeps the newest message', () => {
    const excerpt = excerptCatchUpWindow(
      { messages: [message('old'), message('newest')] },
      {
        maxLength: 1,
      },
    );
    expect(excerpt.messages.map(m => m.body)).toEqual(['newest']);
    expect(excerpt.omittedCount).toBe(1);
  });

  it(`keeps the serialized messages within ${MAX_TRANSCRIPT_LENGTH} characters`, () => {
    // 500 pasted messages of 2,000 characters, with quotes that grow when escaped
    const messages = Array.from({ length: 500 }, (_, i) => message(`${i} ${'"'.repeat(2000)}`));
    const excerpt = excerptCatchUpWindow({ messages });
    expect(JSON.stringify(excerpt.messages).length).toBeLessThanOrEqual(MAX_TRANSCRIPT_LENGTH);
    expect(excerpt.messages[excerpt.messages.length - 1].body.startsWith('499 ')).toBe(true);
    expect(excerpt.omittedCount + excerpt.messages.length).toBe(500);
    expect(excerpt.omittedCount).toBeGreaterThan(0);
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
