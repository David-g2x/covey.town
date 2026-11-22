import NpcTurnLimiter, { MAX_NPC_TURNS } from './NpcTurnLimiter';

describe('NpcTurnLimiter', () => {
  let limiter: NpcTurnLimiter;

  beforeEach(() => {
    limiter = new NpcTurnLimiter();
  });

  it('Allows 8 turns per conversation', () => {
    expect(MAX_NPC_TURNS).toBe(8);
    for (let i = 0; i < MAX_NPC_TURNS; i++) {
      expect(limiter.takeTurn('alice')).toBeDefined();
    }
    expect(limiter.turnsUsed('alice')).toBe(MAX_NPC_TURNS);
    expect(limiter.takeTurn('alice')).toBeUndefined();
    // A refused turn takes nothing
    expect(limiter.turnsUsed('alice')).toBe(MAX_NPC_TURNS);
  });

  it('Counts each player separately', () => {
    limiter.takeTurn('alice');
    limiter.takeTurn('alice');
    limiter.takeTurn('bob');
    expect(limiter.turnsUsed('alice')).toBe(2);
    expect(limiter.turnsUsed('bob')).toBe(1);
    expect(limiter.turnsUsed('carol')).toBe(0);
  });

  it('Gives a turn back when it is refunded, once', () => {
    const limited = new NpcTurnLimiter(1);
    const refund = limited.takeTurn('alice');
    expect(limited.takeTurn('alice')).toBeUndefined();
    refund?.();
    refund?.();
    expect(limited.turnsUsed('alice')).toBe(0);
    expect(limited.takeTurn('alice')).toBeDefined();
    expect(limited.takeTurn('alice')).toBeUndefined();
  });

  it('Starts a conversation over on reset', () => {
    limiter.takeTurn('alice');
    limiter.takeTurn('bob');
    limiter.reset('alice');
    expect(limiter.turnsUsed('alice')).toBe(0);
    expect(limiter.turnsUsed('bob')).toBe(1);
  });

  it('Does not credit a new conversation with a refund from the one before', () => {
    const refund = limiter.takeTurn('alice');
    limiter.reset('alice');
    limiter.takeTurn('alice');
    refund?.();
    expect(limiter.turnsUsed('alice')).toBe(1);
  });

  it('Forgets every player on clear', () => {
    limiter.takeTurn('alice');
    limiter.takeTurn('bob');
    limiter.clear();
    expect(limiter.turnsUsed('alice')).toBe(0);
    expect(limiter.turnsUsed('bob')).toBe(0);
  });
});
