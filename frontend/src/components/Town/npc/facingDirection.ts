import { PlayerLocation } from '../../../types/CoveyTownSocket';

/**
 * Faces a center point, preferring the horizontal axis on diagonal ties.
 *
 * @param from the current center and direction of the character turning
 * @param to the center of the character to face
 * @returns the facing direction, preserving the current direction when centers are identical
 */
export default function facingDirection(
  from: PlayerLocation,
  to: { x: number; y: number },
): PlayerLocation['rotation'] {
  const dx = to.x - from.x;
  const dy = to.y - from.y;
  if (dx === 0 && dy === 0) return from.rotation;
  if (Math.abs(dx) >= Math.abs(dy)) return dx > 0 ? 'right' : 'left';
  return dy > 0 ? 'front' : 'back';
}
