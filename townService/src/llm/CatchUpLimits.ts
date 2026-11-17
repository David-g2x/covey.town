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
// Bound the accumulated provider response before parsing; this is not a transcript truncation limit.
export const MAX_CATCH_UP_REPLY_LENGTH = 16000;
