import { PlayerLocation } from '../types/CoveyTownSocket';

export const NPC_PATROL_SPEED = 65;
export const NPC_PATROL_PAUSE_MS = 350;

type Waypoint = Pick<PlayerLocation, 'x' | 'y'>;

/** The checkpoints the NPC follows, copied from the sandbox. */
const DEFAULT_NPC_WAYPOINTS: readonly Waypoint[] = [
  { x: 3371, y: 831 },
  { x: 3539, y: 919 },
  { x: 3677, y: 925 },
  { x: 3678, y: 1261 },
  { x: 3479, y: 1249 },
  { x: 3485, y: 1045 },
  { x: 3403, y: 1050 },
  { x: 3421, y: 1236 },
  { x: 3340, y: 1255 },
  { x: 3274, y: 1249 },
  { x: 3278, y: 1065 },
  { x: 3187, y: 1056 },
  { x: 3185, y: 1243 },
  { x: 3122, y: 1253 },
  { x: 3022, y: 1241 },
  { x: 3000, y: 979 },
  { x: 3090, y: 972 },
  { x: 3094, y: 882 },
  { x: 3001, y: 875 },
  { x: 3002, y: 817 },
  { x: 3197, y: 820 },
  { x: 3190, y: 876 },
  { x: 3305, y: 874 },
  { x: 3299, y: 990 },
  { x: 3452, y: 994 },
  { x: 3456, y: 928 },
];

export { DEFAULT_NPC_WAYPOINTS as defaultNpcWaypoints };

/** Tracks the NPC's position and moves it along the route. */
export default class NpcPatrol {
  private readonly _waypoints: Waypoint[];

  private readonly _speed: number;

  private readonly _pauseDurationMs: number;

  private _location: PlayerLocation;

  private _targetIndex = 1;

  private _direction = 1;

  private _pauseRemainingMs = 0;

  constructor(waypoints: readonly Waypoint[], speed: number, pauseDurationMs = 0) {
    if (waypoints.length < 2) {
      throw new Error('A patrol needs at least two checkpoints');
    }
    if (!Number.isFinite(speed) || speed <= 0) {
      throw new Error('Patrol speed must be finite and greater than zero');
    }
    if (!Number.isFinite(pauseDurationMs) || pauseDurationMs < 0) {
      throw new Error('Checkpoint pause must be finite and nonnegative');
    }

    waypoints.forEach((point, index) => {
      if (!Number.isFinite(point.x) || !Number.isFinite(point.y) || point.x < 0 || point.y < 0) {
        throw new Error('Checkpoint coordinates must be finite and nonnegative');
      }

      const next = waypoints[(index + 1) % waypoints.length];
      const distance = Math.hypot(next.x - point.x, next.y - point.y);
      if (!Number.isFinite(distance) || distance === 0) {
        throw new Error('Each patrol segment must have a finite, positive length');
      }
    });

    this._waypoints = waypoints.map(point => ({ x: point.x, y: point.y }));
    this._speed = speed;
    this._pauseDurationMs = pauseDurationMs;
    this._location = {
      ...this._waypoints[0],
      rotation: 'front',
      moving: false,
    };
  }

  /** Returns a copy of the NPC's position, facing direction, and moving flag. */
  public get location(): PlayerLocation {
    return { ...this._location };
  }

  /** Moves the NPC based on how much time has passed, including pauses. */
  public advance(elapsedMs: number): PlayerLocation {
    if (!Number.isFinite(elapsedMs) || elapsedMs < 0) {
      throw new Error('Elapsed time must be finite and nonnegative');
    }

    let remainingMs = elapsedMs;

    while (remainingMs > 0) {
      if (this._pauseRemainingMs > 0) {
        const waitingMs = Math.min(remainingMs, this._pauseRemainingMs);
        this._pauseRemainingMs -= waitingMs;
        remainingMs -= waitingMs;
        this._location.moving = this._pauseRemainingMs === 0;
      } else {
        const target = this._waypoints[this._targetIndex];
        const dx = target.x - this._location.x;
        const dy = target.y - this._location.y;
        const distance = Math.hypot(dx, dy);
        const travelMs = (distance / this._speed) * 1000;

        if (Math.abs(dx) > Math.abs(dy)) {
          this._location.rotation = dx > 0 ? 'right' : 'left';
        } else {
          this._location.rotation = dy > 0 ? 'front' : 'back';
        }
        this._location.moving = true;

        if (remainingMs < travelMs) {
          const step = (this._speed * remainingMs) / 1000;
          this._location.x += (dx / distance) * step;
          this._location.y += (dy / distance) * step;
          remainingMs = 0;
        } else {
          this._location.x = target.x;
          this._location.y = target.y;
          remainingMs -= travelMs;

          // Reverse the route after completing a full loop.
          if (this._targetIndex === 0) {
            this._direction *= -1;
          }

          this._targetIndex =
            (this._targetIndex + this._direction + this._waypoints.length) % this._waypoints.length;
          this._pauseRemainingMs = this._pauseDurationMs;
          this._location.moving = this._pauseRemainingMs === 0;
        }
      }
    }

    return this.location;
  }
}
