import { PlayerID } from '../../types/CoveyTownSocket';

/** How many messages a player may send the guide in one conversation (Story 2) */
export const MAX_NPC_TURNS = 8;

/** The guide's last reply once a player has used all their turns */
export const TURN_LIMIT_MESSAGE =
  "We've covered a lot! Start over if you'd like to keep chatting with me.";

/** Gives back a turn the guide did not answer; only the first call has any effect */
export type RefundTurn = () => void;

/** The turns one player has used in their current conversation */
type Conversation = { used: number };

/**
 * Counts each player's turns with the town guide, so a conversation ends after MAX_NPC_TURNS
 * messages (the 8-turn cap of Story 2). A turn is one player message the guide answers: a free
 * chat message or a recommendation request. Catch-up summaries have their own cooldown and are
 * not counted.
 *
 * The count belongs to one conversation: `Town` resets it whenever the player's chat with the
 * guide starts or ends, which is when the player opens, closes or walks away from the chat.
 */
export default class NpcTurnLimiter {
  private _conversations = new Map<PlayerID, Conversation>();

  private readonly _maxTurns: number;

  constructor(maxTurns: number = MAX_NPC_TURNS) {
    this._maxTurns = maxTurns;
  }

  /** How many turns the player has used in their current conversation */
  public turnsUsed(playerID: PlayerID): number {
    return this._conversations.get(playerID)?.used ?? 0;
  }

  /**
   * Takes one of the player's turns. Synchronous, so two requests sent at once can not both take
   * the last turn.
   *
   * @returns a function that gives the turn back if the guide fails to answer, or undefined if
   *          the player has no turns left (nothing is taken)
   */
  public takeTurn(playerID: PlayerID): RefundTurn | undefined {
    let conversation = this._conversations.get(playerID);
    if (!conversation) {
      conversation = { used: 0 };
      this._conversations.set(playerID, conversation);
    }
    if (conversation.used >= this._maxTurns) {
      return undefined;
    }
    conversation.used += 1;
    const takenFrom = conversation;
    let refunded = false;
    return () => {
      // A refund for a conversation that has since been reset must not credit the new one
      if (!refunded && this._conversations.get(playerID) === takenFrom) {
        refunded = true;
        takenFrom.used -= 1;
      }
    };
  }

  /** Starts the player's next conversation with all their turns */
  public reset(playerID: PlayerID): void {
    this._conversations.delete(playerID);
  }

  /** Forgets every player's conversation */
  public clear(): void {
    this._conversations.clear();
  }
}
