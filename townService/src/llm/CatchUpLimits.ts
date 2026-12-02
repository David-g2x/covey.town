import { CatchUpBullet } from '../types/CoveyTownSocket';

export const MILLISECONDS_PER_SECOND = 1000;
export const CATCH_UP_COOLDOWN_MS = 30 * MILLISECONDS_PER_SECOND;
export const MAX_CATCH_UP_BULLETS = 5;
export const MAX_CATCH_UP_BULLET_LENGTH = 300;
export const CATCH_UP_BULLET_KINDS: ReadonlyArray<CatchUpBullet['kind']> = [
  'point',
  'decision',
  'question',
];
/**
 * Each message body (and the topic) is cut to this many characters before the transcript is sent
 * to the LLM, so one long paste cannot crowd out the rest of the conversation (Task 4.4)
 */
export const MAX_TRANSCRIPT_MESSAGE_LENGTH = 500;
/**
 * The whole serialized transcript sent to the LLM (topic, messages and omitted count) is kept
 * within this many characters (about 5,000 tokens), dropping the oldest messages first, so a long
 * conversation can not overflow the context window or slow the summary down (Task 4.4)
 */
export const MAX_TRANSCRIPT_LENGTH = 20000;
/**
 * A summary must finish within this time, including its one corrective attempt. It is longer than
 * the 5 seconds other LLM calls get because the whole reply is needed before any of it can be
 * shown. Keep it below CATCH_UP_COOLDOWN_MS, which starts with the request, so that a player can
 * not have two summaries running at once.
 */
export const CATCH_UP_TIMEOUT_MS = 20 * MILLISECONDS_PER_SECOND;
// Bound the accumulated provider response before parsing; this is not a transcript truncation limit.
export const MAX_CATCH_UP_REPLY_LENGTH = 16000;
