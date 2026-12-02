import { InteractableID, PlayerID } from '../types/CoveyTownSocket';

/**
 * Most messages kept for one conversation area. Older messages are dropped first.
 *
 * This is per area, unlike `Town._chatMessages`, which caps the whole town at 200 and so lets
 * a busy area push a quiet area's history out.
 */
export const MAX_MESSAGES_PER_AREA = 500;

/**
 * A chat message whose author and time were set by the **server**, not by the client that sent
 * it. The town's existing `chatMessage` socket payload is client-supplied: its `author`, `sid`
 * and `dateCreated` can all be faked, so it must never be captured here directly.
 *
 * Task 2.10 (#25) stamps messages in the `chatMessage` handler; they reach the buffer through
 * `Town.captureStampedMessage`.
 */
export interface StampedChatMessage {
  /** userName of the sender, read from the player's session by the server */
  author: string;
  playerID: PlayerID;
  body: string;
  /** Server clock time the message arrived, in epoch milliseconds */
  timestamp: number;
  /**
   * The ID the message was delivered to occupants with, so a late joiner's history uses the same
   * ID as the live copy and the client can de-duplicate the two
   */
  sid?: string;
}

/** The part of a session a catch-up summary covers */
export interface CatchUpWindow {
  /** The area's topicSetAt */
  start: number;
  /** The earlier of the player's entry time and now */
  end: number;
  /**
   * Messages within [start, end], oldest first. Shallow copies, so a caller that edits one
   * does not change the area's stored history or what a later `getWindow` returns.
   */
  messages: ReadonlyArray<Readonly<StampedChatMessage>>;
}

/**
 * The read-only face of a `ConversationChatBuffer`: what a caller outside `Town` may do.
 *
 * `startSession`, `clear`, `recordEntry`, `recordExit` and `captureMessage` are deliberately
 * absent. The session lifecycle belongs to `Town`, which drives it from the interactable
 * entry/exit paths, and messages go in through `Town.captureStampedMessage`.
 */
export interface ConversationChatBufferView {
  hasSession(areaID: InteractableID): boolean;
  sessionVersion(areaID: InteractableID): number | undefined;
  getWindow(areaID: InteractableID, playerID: PlayerID, now?: number): CatchUpWindow | undefined;
  topicSetAt(areaID: InteractableID): number | undefined;
  messageCount(areaID: InteractableID): number;
}

/** One conversation area's live session: from the topic being set until the area empties */
interface AreaSession {
  version: number;
  topicSetAt: number;
  messages: StampedChatMessage[];
  /**
   * Entry time of each player currently in the area. A player who leaves and comes back keeps
   * only their latest entry, so their window runs from topicSetAt to that re-entry: it includes
   * what they missed while away, and also re-summarizes what they saw before leaving (the buffer
   * does not track what a player has read).
   */
  entryTimes: Map<PlayerID, number>;
}

/**
 * Per-area text chat history for one town, held in memory.
 *
 * A session starts when a conversation area's topic is set and ends when the last occupant
 * leaves, at which point the history is deleted and the next session starts empty.
 */
export default class ConversationChatBuffer implements ConversationChatBufferView {
  private readonly _sessions: Map<InteractableID, AreaSession> = new Map();

  private _nextSessionVersion = 0;

  private readonly _clock: () => number;

  /**
   * @param clock source of server time; injectable so that tests are deterministic
   */
  constructor(clock: () => number = Date.now) {
    this._clock = clock;
  }

  /** Current server time, from this buffer's clock */
  public now(): number {
    return this._clock();
  }

  /** @returns true if the area has a live session */
  public hasSession(areaID: InteractableID): boolean {
    return this._sessions.has(areaID);
  }

  /** Server-only identity: distinguishes sessions even if their topics and timestamps match. */
  public sessionVersion(areaID: InteractableID): number | undefined {
    return this._sessions.get(areaID)?.version;
  }

  /**
   * Starts a session for an area whose topic was just set, discarding anything held for a
   * previous session.
   *
   * @param areaID the conversation area
   * @param at when the topic was set; defaults to now
   */
  public startSession(areaID: InteractableID, at: number = this.now()): void {
    this._nextSessionVersion += 1;
    this._sessions.set(areaID, {
      version: this._nextSessionVersion,
      topicSetAt: at,
      messages: [],
      entryTimes: new Map(),
    });
  }

  /**
   * Records that a player is in the area from this moment. Called when a player walks in, and
   * for each player already inside when the topic is set.
   *
   * A second entry replaces the first: see `AreaSession.entryTimes`.
   *
   * @param at when the player entered; defaults to now
   */
  public recordEntry(areaID: InteractableID, playerID: PlayerID, at: number = this.now()): void {
    this._sessions.get(areaID)?.entryTimes.set(playerID, at);
  }

  /** Records that a player is no longer in the area, so a later catch-up runs up to now */
  public recordExit(areaID: InteractableID, playerID: PlayerID): void {
    this._sessions.get(areaID)?.entryTimes.delete(playerID);
  }

  /**
   * Appends a message to an area's history, dropping the oldest once the area is at
   * `MAX_MESSAGES_PER_AREA`.
   *
   * @param message a message the **server** stamped; never a client-supplied payload
   * @throws Error if the area has no session, which covers an unknown area ID and any area
   *         that is not a conversation area, since only those get sessions
   */
  public captureMessage(areaID: InteractableID, message: StampedChatMessage): void {
    const session = this._sessions.get(areaID);
    if (!session) {
      throw new Error(
        `Cannot capture a message for "${areaID}": it is not a conversation area with a live session`,
      );
    }
    session.messages.push(message);
    while (session.messages.length > MAX_MESSAGES_PER_AREA) {
      session.messages.shift();
    }
  }

  /**
   * The window a catch-up summary should cover: from the topic being set until the earlier of
   * the player's entry time and now.
   *
   * A player who is in the area gets what was said before they walked in. A player outside it
   * gets everything so far. A player who was already there when the topic was set gets an
   * empty window, which is the "you have not missed anything" case.
   *
   * Both ends are inclusive: a message stamped at exactly the player's entry time is counted
   * as missed, since it is not knowable whether they saw it.
   *
   * @param now defaults to the buffer's clock
   * @returns the window, or undefined if the area has no session
   */
  public getWindow(
    areaID: InteractableID,
    playerID: PlayerID,
    now: number = this.now(),
  ): CatchUpWindow | undefined {
    const session = this._sessions.get(areaID);
    if (!session) {
      return undefined;
    }
    const start = session.topicSetAt;
    const entry = session.entryTimes.get(playerID);
    const end = Math.max(start, Math.min(entry ?? now, now));
    return {
      start,
      end,
      messages: session.messages
        .filter(eachMessage => eachMessage.timestamp >= start && eachMessage.timestamp <= end)
        .map(eachMessage => ({ ...eachMessage })),
    };
  }

  /**
   * Every message kept for the area's current session, oldest first, so a player who walks in
   * late can see the whole conversation so far. Shallow copies, like `getWindow`.
   *
   * @returns the messages, or an empty list if the area has no session
   */
  public getMessages(areaID: InteractableID): StampedChatMessage[] {
    return (this._sessions.get(areaID)?.messages ?? []).map(eachMessage => ({ ...eachMessage }));
  }

  /**
   * @returns how many messages are currently kept for the area (at most
   *          `MAX_MESSAGES_PER_AREA`), 0 if no session
   */
  public messageCount(areaID: InteractableID): number {
    return this._sessions.get(areaID)?.messages.length ?? 0;
  }

  /** @returns when the area's topic was set, or undefined if it has no session */
  public topicSetAt(areaID: InteractableID): number | undefined {
    return this._sessions.get(areaID)?.topicSetAt;
  }

  /**
   * Deletes an area's session and its history, so the next topic starts empty. Called when the
   * last occupant leaves. Doing nothing for an area with no session makes this safe to repeat.
   */
  public clear(areaID: InteractableID): void {
    this._sessions.delete(areaID);
  }
}
