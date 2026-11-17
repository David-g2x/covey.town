import { performance } from 'perf_hooks';
import listActiveConversationAreas, {
  ConversationAreaListSource,
} from '../town/npc/ConversationAreaList';
import {
  CatchUpBullet,
  CatchUpRequest,
  CatchUpResponse,
  NpcConfig,
} from '../types/CoveyTownSocket';
import { buildCatchUpSystemPrompt, serializeCatchUpTranscript } from './CatchUpPrompt';
import { DEFAULT_TIMEOUT_MS, StreamReply, streamClaudeReply } from './ClaudeClient';
import {
  CATCH_UP_BULLET_KINDS,
  CATCH_UP_COOLDOWN_MS,
  MAX_CATCH_UP_BULLETS,
  MAX_CATCH_UP_BULLET_LENGTH,
  MAX_CATCH_UP_REPLY_LENGTH,
  MILLISECONDS_PER_SECOND,
} from './CatchUpLimits';

export type CatchUpSource = ConversationAreaListSource & { npcConfig: NpcConfig };
type ModelReply = { summary: string; bullets: CatchUpBullet[] };

function hasOnlyKeys(value: unknown, keys: string[]): value is Record<string, unknown> {
  return (
    typeof value === 'object' &&
    value !== null &&
    !Array.isArray(value) &&
    Object.keys(value).length === keys.length &&
    keys.every(key => Object.prototype.hasOwnProperty.call(value, key))
  );
}

/** Structural and exact author allowlist checks; semantic grounding still needs model evaluation. */
export function validateCatchUpReply(raw: string, authors: Set<string>): ModelReply {
  const value: unknown = JSON.parse(raw);
  if (
    !hasOnlyKeys(value, ['summary', 'bullets']) ||
    typeof value.summary !== 'string' ||
    !value.summary.trim() ||
    /[\r\n\u2028\u2029]/.test(value.summary) ||
    !Array.isArray(value.bullets) ||
    value.bullets.length > MAX_CATCH_UP_BULLETS
  ) {
    throw new Error('Invalid catch-up reply');
  }
  const attributed = new Set<string>();
  const texts = new Set<string>();
  value.bullets.forEach((bullet: unknown) => {
    if (
      !hasOnlyKeys(bullet, ['kind', 'text', 'raisedBy']) ||
      !CATCH_UP_BULLET_KINDS.includes(bullet.kind as CatchUpBullet['kind']) ||
      typeof bullet.text !== 'string' ||
      !bullet.text.trim() ||
      bullet.text.length > MAX_CATCH_UP_BULLET_LENGTH ||
      texts.has(bullet.text.trim()) ||
      !Array.isArray(bullet.raisedBy) ||
      bullet.raisedBy.length === 0 ||
      new Set(bullet.raisedBy).size !== bullet.raisedBy.length ||
      bullet.raisedBy.some(author => typeof author !== 'string' || !authors.has(author))
    ) {
      throw new Error('Invalid catch-up bullet or attribution');
    }
    texts.add(bullet.text.trim());
    bullet.raisedBy.forEach(author => attributed.add(author));
  });
  // Match literal names without case sensitivity (including punctuation and Unicode).
  // Do not attempt to infer people from prose with a capitalized-word heuristic.
  const prose = [value.summary, ...value.bullets.map(bullet => bullet.text)].join(' ');
  authors.forEach(author => {
    const escaped = author.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
    const named = new RegExp(`(^|[^\\p{L}\\p{N}_])${escaped}($|[^\\p{L}\\p{N}_])`, 'iu');
    if (named.test(prose) && !attributed.has(author)) {
      throw new Error('Named author missing from raisedBy');
    }
  });
  return value as ModelReply;
}

/** Deadline wins even when an injected/provider stream ignores abort or keeps sending chunks. */
async function collectReply(
  system: string,
  transcript: string,
  streamReply: StreamReply,
  timeoutMs: number,
): Promise<string> {
  const abort = new AbortController();
  const startedAt = performance.now();
  let timer: NodeJS.Timeout | undefined;
  const deadline = new Promise<never>((_resolve, reject) => {
    timer = setTimeout(() => {
      abort.abort();
      reject(new Error('Catch-up deadline exceeded'));
    }, timeoutMs);
  });
  const collect = async () => {
    let reply = '';
    for await (const chunk of streamReply(system, [{ role: 'user', content: transcript }], {
      signal: abort.signal,
      timeoutMs,
    })) {
      if (abort.signal.aborted || performance.now() - startedAt >= timeoutMs) {
        throw new Error('Catch-up cancelled');
      }
      reply += chunk;
      if (reply.length > MAX_CATCH_UP_REPLY_LENGTH) {
        throw new Error('Catch-up reply too large');
      }
    }
    if (performance.now() - startedAt >= timeoutMs) throw new Error('Catch-up deadline exceeded');
    return reply;
  };
  try {
    return await Promise.race([collect(), deadline]);
  } finally {
    clearTimeout(timer);
    abort.abort();
  }
}

/** One process-local limiter; weak town keys allow deleted towns and their state to be collected. */
export default class CatchUpService {
  private readonly _requests = new WeakMap<CatchUpSource, Map<string, number>>();

  /**
   * Summarizes the selected area's retained messages in the requesting player's missed window.
   * Empty, inactive and rate-limited requests do not call the LLM.
   *
   * @param source the town whose conversation buffer and NPC configuration to use
   * @param npcID the authenticated guide serving the selected area
   * @param playerID the server-resolved player, used for window selection and cooldown
   * @param request the conversation area selected by the player
   * @returns the summary or a status explaining why no summary was produced
   */
  public async summarize(
    source: CatchUpSource,
    npcID: string,
    playerID: string,
    request: CatchUpRequest,
    {
      now = Date.now(),
      streamReply = streamClaudeReply,
      timeoutMs = DEFAULT_TIMEOUT_MS,
    }: { now?: number; streamReply?: StreamReply; timeoutMs?: number } = {},
  ): Promise<CatchUpResponse> {
    const base: CatchUpResponse = {
      status: 'no_active_area',
      interactableID: request.interactableID,
      bullets: [],
    };
    const requests = this._requests.get(source) ?? new Map<string, number>();
    this._requests.set(source, requests);
    requests.forEach((at, id) => {
      if (now - at >= CATCH_UP_COOLDOWN_MS) requests.delete(id);
    });
    const previous = requests.get(playerID);
    if (previous !== undefined) {
      return {
        ...base,
        status: 'rate_limited',
        retryAfterSec: Math.ceil(
          (CATCH_UP_COOLDOWN_MS - (now - previous)) / MILLISECONDS_PER_SECOND,
        ),
      };
    }
    // Reserve synchronously before any await: simultaneous requests share this cooldown.
    // Every authenticated attempt counts, including empty/inactive/error results.
    requests.set(playerID, now);
    const area = listActiveConversationAreas(source, npcID).find(
      candidate => candidate.interactableID === request.interactableID,
    );
    if (!area) return base;
    const window = source.conversationChatBuffer.getWindow(area.interactableID, playerID, now);
    if (!window) return base;
    const version = source.conversationChatBuffer.sessionVersion(area.interactableID);
    const sessionIsCurrent = () =>
      source.conversationChatBuffer.sessionVersion(area.interactableID) === version &&
      listActiveConversationAreas(source, npcID).some(
        candidate =>
          candidate.interactableID === area.interactableID && candidate.topic === area.topic,
      );
    const metadata = {
      ...base,
      topic: area.topic,
      windowStart: window.start,
      windowEnd: window.end,
    };
    if (window.messages.length === 0) return { ...metadata, status: 'nothing_missed' };
    try {
      const raw = await collectReply(
        buildCatchUpSystemPrompt(source.npcConfig),
        serializeCatchUpTranscript(area.topic, window),
        streamReply,
        Math.min(timeoutMs, DEFAULT_TIMEOUT_MS),
      );
      // A transcript snapshot is valid only for the session selected before the LLM call.
      if (!sessionIsCurrent()) return base;
      const reply = validateCatchUpReply(
        raw,
        new Set(window.messages.map(message => message.author)),
      );
      return { ...metadata, ...reply, status: 'ok' };
    } catch {
      if (!sessionIsCurrent()) return base;
      return { ...metadata, status: 'llm_unavailable' };
    }
  }
}
