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
 * The serialized messages sent to the LLM are kept within this many characters (about 5,000
 * tokens), dropping the oldest first, so a long conversation can not overflow the context window
 * or make the summary miss its 5-second deadline (Task 4.4)
 */
export const MAX_TRANSCRIPT_LENGTH = 20000;
// Bound the accumulated provider response before parsing; this is not a transcript truncation limit.
export const MAX_CATCH_UP_REPLY_LENGTH = 16000;
