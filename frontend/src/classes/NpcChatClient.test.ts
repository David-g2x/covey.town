import { TextDecoder as NodeTextDecoder, TextEncoder as NodeTextEncoder } from 'util';
import {
  FALLBACK_MESSAGE,
  MAX_MESSAGE_LENGTH,
  NpcChatMessage,
  parseServerEvent,
  recentMessages,
  streamNpcReply,
} from './NpcChatClient';

// jsdom does not provide TextDecoder, which browsers do
Object.assign(global, { TextDecoder: NodeTextDecoder });

const encoder = new NodeTextEncoder();
const player = { townID: 'town-1', sessionToken: 'secret-token' };
const MESSAGES: NpcChatMessage[] = [{ role: 'user', content: 'any games going on?' }];
const BASE_URL = 'http://towns.test';

function sse(event: string, data: unknown) {
  return `event: ${event}\ndata: ${JSON.stringify(data)}\n\n`;
}

/**
 * Creates a fetch that responds with the given chunks of the stream body. With hang set, the
 * stream never ends after the chunks, and reads only fail once the request is aborted.
 */
function mockFetch(chunks: string[], { status = 200, hang = false } = {}) {
  return jest.fn((_url: RequestInfo | URL, init?: RequestInit) => {
    const remaining = [...chunks];
    const read = () => {
      // Like a real fetch, reading fails once the request has been aborted
      if (init?.signal?.aborted) {
        return Promise.reject(new Error('aborted'));
      }
      const chunk = remaining.shift();
      if (chunk !== undefined) {
        return Promise.resolve({ done: false, value: encoder.encode(chunk) });
      }
      if (!hang) {
        return Promise.resolve({ done: true, value: undefined });
      }
      return new Promise((_resolve, reject) => {
        init?.signal?.addEventListener('abort', () => reject(new Error('aborted')));
      });
    };
    return Promise.resolve({
      ok: status >= 200 && status < 300,
      status,
      body: { getReader: () => ({ read }) },
    } as unknown as Response);
  });
}

function callbacks() {
  return { onToken: jest.fn(), onDone: jest.fn(), onError: jest.fn() };
}

/** Creates a conversation of the given length that takes turns, starting with the player */
function conversation(length: number): NpcChatMessage[] {
  return Array.from({ length }, (_value, index) => ({
    role: index % 2 === 0 ? 'user' : 'assistant',
    content: `message ${index}`,
  }));
}

describe('parseServerEvent', () => {
  it('parses the event name and JSON data', () => {
    expect(parseServerEvent('event: token\ndata: {"token":"Hi"}')).toEqual({
      event: 'token',
      data: { token: 'Hi' },
    });
  });

  it.each([
    ['no event line', 'data: {}'],
    ['no data line', 'event: token'],
    ['invalid JSON', 'event: token\ndata: {oops'],
  ])('returns undefined for %s', (_description, rawEvent) => {
    expect(parseServerEvent(rawEvent)).toBeUndefined();
  });
});

describe('recentMessages', () => {
  it('leaves a conversation within the limit unchanged', () => {
    const messages = conversation(19);
    expect(recentMessages(messages)).toEqual(messages);
  });

  it('keeps the most recent messages, starting from a player message', () => {
    const messages = conversation(21);
    const recent = recentMessages(messages);

    expect(recent).toEqual(messages.slice(2));
    expect(recent[0].role).toBe('user');
  });

  it('cuts long NPC replies to the maximum length', () => {
    const [question, , followUp] = conversation(3);
    const reply: NpcChatMessage = {
      role: 'assistant',
      content: 'a'.repeat(MAX_MESSAGE_LENGTH + 1),
    };

    expect(recentMessages([question, reply, followUp])).toEqual([
      question,
      { role: 'assistant', content: 'a'.repeat(MAX_MESSAGE_LENGTH) },
      followUp,
    ]);
  });

  it('does not cut long player messages', () => {
    const messages: NpcChatMessage[] = [
      { role: 'user', content: 'a'.repeat(MAX_MESSAGE_LENGTH + 1) },
    ];
    expect(recentMessages(messages)).toEqual(messages);
  });
});

describe('streamNpcReply', () => {
  let consoleError: jest.SpyInstance;

  beforeEach(() => {
    consoleError = jest.spyOn(console, 'error').mockImplementation(() => {});
  });

  afterEach(() => {
    consoleError.mockRestore();
  });

  it('sends only the messages the server accepts', async () => {
    const messages = conversation(21);
    const fetchFn = mockFetch([sse('done', {})]);
    await streamNpcReply(player, messages, callbacks(), { baseUrl: BASE_URL, fetchFn });

    const init = fetchFn.mock.calls[0][1];
    expect(JSON.parse(init?.body as string).messages).toEqual(messages.slice(2));
  });

  it('sends the conversation, town ID and session token to /llm/stream', async () => {
    const fetchFn = mockFetch([sse('done', {})]);
    await streamNpcReply(player, MESSAGES, callbacks(), { baseUrl: BASE_URL, fetchFn });

    expect(fetchFn).toHaveBeenCalledTimes(1);
    const [url, init] = fetchFn.mock.calls[0];
    expect(url).toBe(`${BASE_URL}/llm/stream`);
    expect(init?.method).toBe('POST');
    expect(init?.headers).toEqual({
      'Content-Type': 'application/json',
      'X-Session-Token': 'secret-token',
    });
    expect(JSON.parse(init?.body as string)).toEqual({ townID: 'town-1', messages: MESSAGES });
  });

  it('passes each token to onToken and then calls onDone', async () => {
    const cb = callbacks();
    const fetchFn = mockFetch([
      sse('token', { token: 'Hey' }),
      sse('token', { token: ' there!' }),
      sse('done', {}),
    ]);
    await streamNpcReply(player, MESSAGES, cb, { baseUrl: BASE_URL, fetchFn });

    expect(cb.onToken.mock.calls).toEqual([['Hey'], [' there!']]);
    expect(cb.onDone).toHaveBeenCalledTimes(1);
    expect(cb.onError).not.toHaveBeenCalled();
  });

  it('handles events split across chunks and several events in one chunk', async () => {
    const cb = callbacks();
    const stream =
      sse('token', { token: 'Hey' }) + sse('token', { token: ' you' }) + sse('done', {});
    const fetchFn = mockFetch([stream.slice(0, 10), stream.slice(10, 50), stream.slice(50)]);
    await streamNpcReply(player, MESSAGES, cb, { baseUrl: BASE_URL, fetchFn });

    expect(cb.onToken.mock.calls).toEqual([['Hey'], [' you']]);
    expect(cb.onDone).toHaveBeenCalledTimes(1);
  });

  it("passes the guide's last message to onTurnLimit at the turn cap", async () => {
    const cb = { ...callbacks(), onTurnLimit: jest.fn() };
    const fetchFn = mockFetch([sse('turn_limit', { message: 'Start over to keep chatting.' })]);
    await streamNpcReply(player, MESSAGES, cb, { baseUrl: BASE_URL, fetchFn });

    expect(cb.onTurnLimit).toHaveBeenCalledWith('Start over to keep chatting.');
    expect(cb.onError).not.toHaveBeenCalled();
    expect(cb.onDone).not.toHaveBeenCalled();
  });

  it('reports the turn cap message through onError without onTurnLimit', async () => {
    const cb = callbacks();
    const fetchFn = mockFetch([sse('turn_limit', { message: 'Start over to keep chatting.' })]);
    await streamNpcReply(player, MESSAGES, cb, { baseUrl: BASE_URL, fetchFn });

    expect(cb.onError).toHaveBeenCalledWith('Start over to keep chatting.');
  });

  it("reports the server's fallback message from an error event", async () => {
    const cb = callbacks();
    const fetchFn = mockFetch([
      sse('token', { token: 'Hmm' }),
      sse('error', { message: 'Server fallback', timedOut: true }),
    ]);
    await streamNpcReply(player, MESSAGES, cb, { baseUrl: BASE_URL, fetchFn });

    expect(cb.onToken).toHaveBeenCalledWith('Hmm');
    expect(cb.onError).toHaveBeenCalledWith('Server fallback');
    expect(cb.onDone).not.toHaveBeenCalled();
  });

  it.each([
    ['the server rejects the request', mockFetch([], { status: 400 })],
    ['the stream ends without a done event', mockFetch([sse('token', { token: 'Hi' })])],
    ['the request fails', jest.fn(() => Promise.reject(new Error('network down')))],
  ])('reports the fallback message once when %s', async (_description, fetchFn) => {
    const cb = callbacks();
    await streamNpcReply(player, MESSAGES, cb, {
      baseUrl: BASE_URL,
      fetchFn: fetchFn as unknown as typeof fetch,
    });

    expect(cb.onError).toHaveBeenCalledTimes(1);
    expect(cb.onError).toHaveBeenCalledWith(FALLBACK_MESSAGE);
    expect(cb.onDone).not.toHaveBeenCalled();
  });

  it('reports the fallback message and cancels the request if the server goes quiet', async () => {
    const cb = callbacks();
    const fetchFn = mockFetch([sse('token', { token: 'Hi' })], { hang: true });
    await streamNpcReply(player, MESSAGES, cb, { baseUrl: BASE_URL, fetchFn, idleTimeoutMs: 20 });

    expect(cb.onToken).toHaveBeenCalledWith('Hi');
    expect(cb.onError).toHaveBeenCalledWith(FALLBACK_MESSAGE);
  });

  it('cancels the request without calling any more callbacks when the caller aborts', async () => {
    const cb = callbacks();
    const caller = new AbortController();
    cb.onToken.mockImplementation(() => caller.abort());
    const fetchFn = mockFetch([sse('token', { token: 'Hi' })], { hang: true });
    await streamNpcReply(player, MESSAGES, cb, {
      baseUrl: BASE_URL,
      fetchFn,
      signal: caller.signal,
    });

    expect(cb.onToken).toHaveBeenCalledTimes(1);
    expect(cb.onDone).not.toHaveBeenCalled();
    expect(cb.onError).not.toHaveBeenCalled();
  });

  it('stops delivering tokens already received in the same chunk once the caller aborts', async () => {
    const cb = callbacks();
    const caller = new AbortController();
    cb.onToken.mockImplementation(() => caller.abort());
    const fetchFn = mockFetch([
      sse('token', { token: 'one' }) + sse('token', { token: 'two' }) + sse('done', {}),
    ]);
    await streamNpcReply(player, MESSAGES, cb, {
      baseUrl: BASE_URL,
      fetchFn,
      signal: caller.signal,
    });

    expect(cb.onToken.mock.calls).toEqual([['one']]);
    expect(cb.onDone).not.toHaveBeenCalled();
    expect(cb.onError).not.toHaveBeenCalled();
  });

  it('logs an error thrown by a callback and reports the fallback message', async () => {
    const cb = callbacks();
    const error = new Error('bug in the chat window');
    cb.onToken.mockImplementation(() => {
      throw error;
    });
    const fetchFn = mockFetch([sse('token', { token: 'Hi' }), sse('done', {})]);
    await streamNpcReply(player, MESSAGES, cb, { baseUrl: BASE_URL, fetchFn });

    expect(consoleError).toHaveBeenCalledWith('NPC reply failed:', error);
    expect(cb.onError).toHaveBeenCalledTimes(1);
    expect(cb.onError).toHaveBeenCalledWith(FALLBACK_MESSAGE);
  });

  it('does not log an error when the caller aborts', async () => {
    const cb = callbacks();
    const caller = new AbortController();
    cb.onToken.mockImplementation(() => caller.abort());
    const fetchFn = mockFetch([sse('token', { token: 'Hi' })], { hang: true });
    await streamNpcReply(player, MESSAGES, cb, {
      baseUrl: BASE_URL,
      fetchFn,
      signal: caller.signal,
    });

    expect(consoleError).not.toHaveBeenCalled();
  });

  it('does not send a request if the signal is already aborted', async () => {
    const cb = callbacks();
    const caller = new AbortController();
    caller.abort();
    const fetchFn = mockFetch([sse('done', {})]);
    await streamNpcReply(player, MESSAGES, cb, {
      baseUrl: BASE_URL,
      fetchFn,
      signal: caller.signal,
    });

    expect(fetchFn).not.toHaveBeenCalled();
    expect(cb.onError).not.toHaveBeenCalled();
  });
});
