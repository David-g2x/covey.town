import NpcPatrol, { defaultNpcWaypoints, NPC_PATROL_SPEED, NPC_PATROL_PAUSE_MS } from './NpcPatrol';

describe('NpcPatrol', () => {
  it('starts at the first sandbox checkpoint, standing still', () => {
    const patrol = new NpcPatrol(defaultNpcWaypoints, NPC_PATROL_SPEED, NPC_PATROL_PAUSE_MS);

    expect(patrol.location).toEqual({
      ...defaultNpcWaypoints[0],
      rotation: 'front',
      moving: false,
    });
  });

  it('moves 65 pixels in one second along the sandbox route', () => {
    const patrol = new NpcPatrol(defaultNpcWaypoints, NPC_PATROL_SPEED, NPC_PATROL_PAUSE_MS);
    const start = defaultNpcWaypoints[0];
    const location = patrol.advance(1000);

    expect(Math.hypot(location.x - start.x, location.y - start.y)).toBeCloseTo(65);
    expect(location.rotation).toBe('right');
    expect(location.moving).toBe(true);
  });

  it('moves at the same speed diagonally', () => {
    // These points are exactly 500 pixels apart.
    const patrol = new NpcPatrol(
      [
        { x: 0, y: 0 },
        { x: 300, y: 400 },
      ],
      100,
    );

    const location = patrol.advance(1000);

    expect(location.x).toBeCloseTo(60);
    expect(location.y).toBeCloseTo(80);
    expect(location.rotation).toBe('front');
    expect(location.moving).toBe(true);
  });

  it('reaches the first target, pauses, and then continues', () => {
    const patrol = new NpcPatrol(defaultNpcWaypoints, NPC_PATROL_SPEED, NPC_PATROL_PAUSE_MS);
    const start = defaultNpcWaypoints[0];
    const target = defaultNpcWaypoints[1];
    const travelMs = (Math.hypot(target.x - start.x, target.y - start.y) / NPC_PATROL_SPEED) * 1000;

    expect(patrol.advance(travelMs)).toEqual({
      ...target,
      rotation: 'right',
      moving: false,
    });

    expect(patrol.advance(300).moving).toBe(false);

    // Finish the remaining 50 ms of waiting, then walk for 100 ms.
    const location = patrol.advance(150);

    expect(Math.hypot(location.x - target.x, location.y - target.y)).toBeCloseTo(
      NPC_PATROL_SPEED * 0.1,
    );
    expect(location.moving).toBe(true);
  });

  it('handles delayed updates the same as frequent updates', () => {
    const delayed = new NpcPatrol(defaultNpcWaypoints, NPC_PATROL_SPEED, NPC_PATROL_PAUSE_MS);
    const frequent = new NpcPatrol(defaultNpcWaypoints, NPC_PATROL_SPEED, NPC_PATROL_PAUSE_MS);

    delayed.advance(10000);

    for (let count = 0; count < 100; count++) {
      frequent.advance(100);
    }

    expect(frequent.location.x).toBeCloseTo(delayed.location.x);
    expect(frequent.location.y).toBeCloseTo(delayed.location.y);
    expect(frequent.location.rotation).toBe(delayed.location.rotation);
    expect(frequent.location.moving).toBe(delayed.location.moving);
  });

  it('reverses after one full sandbox loop, then goes forward again', () => {
    // No pauses here so the loop time only includes walking.
    const patrol = new NpcPatrol(defaultNpcWaypoints, NPC_PATROL_SPEED);
    const start = defaultNpcWaypoints[0];
    let loopDistance = 0;

    defaultNpcWaypoints.forEach((point, index) => {
      const next = defaultNpcWaypoints[(index + 1) % defaultNpcWaypoints.length];
      loopDistance += Math.hypot(next.x - point.x, next.y - point.y);
    });

    const loopMs = (loopDistance / NPC_PATROL_SPEED) * 1000;

    // After one loop, walk 100 ms toward the last checkpoint.
    const reversed = patrol.advance(loopMs + 100);

    expect(reversed.x).toBeGreaterThan(start.x);
    expect(reversed.y).toBeGreaterThan(start.y);
    expect(reversed.rotation).toBe('front');

    // Finish the reverse loop, then walk 100 ms toward checkpoint 1.
    const forward = patrol.advance(loopMs);

    expect(forward.rotation).toBe('right');
    expect(Math.hypot(forward.x - start.x, forward.y - start.y)).toBeCloseTo(
      NPC_PATROL_SPEED * 0.1,
    );
  });

  it('keeps patrols independent and protects stored coordinates', () => {
    const route = defaultNpcWaypoints.map(point => ({ ...point }));
    const first = new NpcPatrol(route, NPC_PATROL_SPEED);
    const second = new NpcPatrol(route, NPC_PATROL_SPEED);

    route[1].x = 999;
    expect(first.advance(1000)).toEqual(
      new NpcPatrol(defaultNpcWaypoints, NPC_PATROL_SPEED).advance(1000),
    );

    const snapshot = first.location;
    snapshot.x = 999;

    expect(first.location.x).not.toBe(999);
    expect(second.location).toEqual({
      ...defaultNpcWaypoints[0],
      rotation: 'front',
      moving: false,
    });
  });
  describe('input validation', () => {
    it.each([
      [
        'adjacent duplicate checkpoints',
        [
          { x: 0, y: 0 },
          { x: 0, y: 0 },
          { x: 1, y: 1 },
        ],
      ],
      [
        'identical first and last checkpoints',
        [
          { x: 0, y: 0 },
          { x: 1, y: 1 },
          { x: 0, y: 0 },
        ],
      ],
      [
        'overflowing segment distance',
        [
          { x: 0, y: 0 },
          { x: Number.MAX_VALUE, y: Number.MAX_VALUE },
        ],
      ],
    ])('rejects %s', (_description, route) => {
      expect(() => new NpcPatrol(route, NPC_PATROL_SPEED)).toThrow(
        'Each patrol segment must have a finite, positive length',
      );
    });

    it.each([0, 1])('rejects a route with %s checkpoints', checkpointCount => {
      const route = defaultNpcWaypoints.slice(0, checkpointCount);

      expect(() => new NpcPatrol(route, NPC_PATROL_SPEED)).toThrow(
        'A patrol needs at least two checkpoints',
      );
    });

    it.each([0, -1, NaN, Infinity, -Infinity])('rejects invalid speed %s', speed => {
      expect(() => new NpcPatrol(defaultNpcWaypoints, speed)).toThrow(
        'Patrol speed must be finite and greater than zero',
      );
    });

    it.each([-1, NaN, Infinity, -Infinity])('rejects invalid pause %s', pauseMs => {
      expect(() => new NpcPatrol(defaultNpcWaypoints, NPC_PATROL_SPEED, pauseMs)).toThrow(
        'Checkpoint pause must be finite and nonnegative',
      );
    });

    describe.each(['x', 'y'] as const)('%s coordinate', axis => {
      it.each([-1, NaN, Infinity, -Infinity])('rejects invalid coordinate %s', value => {
        const route = defaultNpcWaypoints.map(point => ({ ...point }));
        route[0][axis] = value;

        expect(() => new NpcPatrol(route, NPC_PATROL_SPEED)).toThrow(
          'Checkpoint coordinates must be finite and nonnegative',
        );
      });
    });

    it.each([-1, NaN, Infinity, -Infinity])('rejects invalid elapsed time %s', elapsedMs => {
      const patrol = new NpcPatrol(defaultNpcWaypoints, NPC_PATROL_SPEED, NPC_PATROL_PAUSE_MS);
      const startingLocation = patrol.location;

      expect(() => patrol.advance(elapsedMs)).toThrow(
        'Elapsed time must be finite and nonnegative',
      );
      expect(patrol.location).toEqual(startingLocation);
    });
  });
});
