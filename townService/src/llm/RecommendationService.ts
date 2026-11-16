import buildActivitySnapshot, { ActivitySnapshotSource } from '../town/npc/ActivitySnapshot';
import { MAX_INTERESTS_LENGTH } from '../town/npc/InterestMatcher';
import { decideRecommendation, RecommendationDecision } from '../town/npc/RecommendationEngine';
import {
  ActivitySummary,
  GameKind,
  NpcConfig,
  RecommendationRequest,
  RecommendationResponse,
  TownActivitySnapshot,
} from '../types/CoveyTownSocket';
import { DEFAULT_TIMEOUT_MS, StreamReply, streamClaudeReply } from './ClaudeClient';
import { FALLBACK_MESSAGE } from './LLMRouter';
import { buildSystemPrompt, sanitizeUntrustedText } from './PromptBuilder';

export const TOWN_QUIET_MESSAGE =
  'The town is quiet right now: there are no ongoing activities yet. Please check back later, once more players have joined.';
export const NO_LONGER_ACTIVE_MESSAGE =
  'That activity has just ended. Ask me again and I will find you something else!';
/** What the player is taken to have said when they gave no interests */
export const DEFAULT_PLAYER_MESSAGE = 'Can you recommend an activity for me?';

/** At most this many players are named in a reply the server writes itself */
const MAX_NAMES_IN_TEMPLATE = 3;

const gameNames: Record<GameKind, string> = {
  TicTacToe: 'Tic-Tac-Toe',
  ConnectFour: 'Connect Four',
};

/** The parts of a `Town` a recommendation is made from */
export type RecommendationSource = ActivitySnapshotSource & { npcConfig: NpcConfig };

export type RecommendationOptions = {
  /** Replaced in tests */
  streamReply?: StreamReply;
  /** The longest the whole reply may take before the fallback message is sent instead */
  timeoutMs?: number;
  /** When the request is made, in epoch milliseconds */
  now?: number;
};

type ActivityDecision = Extract<RecommendationDecision, { activity: ActivitySummary }>;

/** "Alex", "Alex and Sam", "Alex, Sam and Priya", "Alex, Sam, Priya and 2 others" */
function listNames(names: string[]): string {
  const shown = names.slice(0, MAX_NAMES_IN_TEMPLATE);
  const hidden = names.length - shown.length;
  if (hidden > 0) {
    return `${shown.join(', ')} and ${hidden} other${hidden === 1 ? '' : 's'}`;
  }
  return shown.length > 1
    ? `${shown.slice(0, -1).join(', ')} and ${shown[shown.length - 1]}`
    : shown.join('');
}

/** What is going on in an activity, e.g. "a game of Connect Four" */
function describeKind(activity: ActivitySummary): string {
  if (activity.kind === 'game') {
    return activity.gameKind ? `a game of ${gameNames[activity.gameKind]}` : 'a game';
  }
  if (activity.kind === 'video') {
    return 'a video to watch';
  }
  return activity.description ? `a conversation about "${activity.description}"` : 'a conversation';
}

/**
 * A recommendation written by the server, used when the LLM's reply leaves out the activity's
 * name or zone: Story 2 requires every recommendation to say what the activity is and where.
 */
export function recommendationText(activity: ActivitySummary): string {
  const players =
    activity.playerNames.length > 0 ? `, with ${listNames(activity.playerNames)}` : '';
  const openSeat = activity.hasOpenSeat ? ' There is an open seat, so you can join in.' : '';
  return `There is ${describeKind(activity)} at ${activity.areaName} in the ${
    activity.location.zone
  }${players}.${openSeat}`;
}

/** A follow-up question written by the server, used when the LLM's reply is not a question */
export function followUpText(activity: ActivitySummary): string {
  return `Nothing like that is happening right now. Would you be up for ${describeKind(
    activity,
  )} at ${activity.areaName} in the ${activity.location.zone} instead?`;
}

function includesIgnoringCase(text: string, part: string): boolean {
  return text.toLowerCase().includes(part.toLowerCase());
}

/** What the LLM is asked to do in this reply. Written by the server only, never by players. */
function taskFor(decision: ActivityDecision): string {
  const rules = [
    'Give its exact name and its zone, word for word as they appear in <town_activities>.',
    'For a game, only say the player can join if hasOpenSeat is true; otherwise they can watch.',
    'Write plain text with no Markdown.',
  ];
  if (decision.status === 'follow_up') {
    return [
      'Nothing happening in town matches what the player asked for.',
      'Tell them so in a few words, then ask one short question: would they be up for the activity in <town_activities> instead?',
      ...rules,
      'Your reply must end with that question.',
    ].join(' ');
  }
  if (decision.reason === 'most_popular') {
    return [
      'Recommend the activity in <town_activities> as the most popular thing happening in town right now.',
      'If the player asked for something else, say briefly that nothing like it is happening.',
      ...rules,
    ].join(' ');
  }
  return [
    'Recommend the activity in <town_activities> to the player and say who is there.',
    ...rules,
  ].join(' ');
}

/**
 * The LLM's reply, or the server's own text when the reply misses what Story 2 requires: a
 * recommendation must name the activity and its zone, and a follow-up must be a question.
 * An area name that contains its zone ("Foyer Table 1") counts as naming both.
 */
function checkedReply(decision: ActivityDecision, reply: string): string {
  const { activity } = decision;
  if (decision.status === 'follow_up') {
    return reply.includes('?') ? reply : followUpText(activity);
  }
  const saysWhere =
    includesIgnoringCase(reply, activity.areaName) &&
    includesIgnoringCase(reply, activity.location.zone);
  return saysWhere ? reply : recommendationText(activity);
}

/**
 * Asks the LLM to word the guide's reply in the town's NPC persona.
 *
 * @throws Error if the LLM fails, replies with nothing, or takes longer than timeoutMs in total
 */
async function wordReply(
  source: RecommendationSource,
  snapshot: TownActivitySnapshot,
  decision: ActivityDecision,
  request: RecommendationRequest,
  streamReply: StreamReply,
  timeoutMs: number,
): Promise<string> {
  // Only the chosen activity is listed, so the LLM cannot recommend a different one
  const system = [
    buildSystemPrompt(source.npcConfig, { ...snapshot, activities: [decision.activity] }),
    '',
    `Instructions for this reply: ${taskFor(decision)}`,
  ].join('\n');
  // The player's own words stay in the player's turn, and never join the instructions above
  const playerMessage =
    sanitizeUntrustedText(request.interests ?? '', MAX_INTERESTS_LENGTH) || DEFAULT_PLAYER_MESSAGE;

  // The client's own timeout restarts on every chunk, so a slow trickle could run far past it
  const abortController = new AbortController();
  let timedOut = false;
  const deadline = setTimeout(() => {
    timedOut = true;
    abortController.abort();
  }, timeoutMs);
  let reply = '';
  try {
    for await (const token of streamReply(system, [{ role: 'user', content: playerMessage }], {
      signal: abortController.signal,
      timeoutMs,
    })) {
      reply += token;
    }
  } finally {
    clearTimeout(deadline);
  }
  if (timedOut) {
    throw new Error(`The LLM took longer than ${timeoutMs}ms to finish its reply`);
  }
  if (reply.trim() === '') {
    throw new Error('The LLM replied with nothing');
  }
  return reply.trim();
}

/**
 * Answers a player's request for something to do: looks at what is happening in the town right
 * now, decides what to recommend (see `decideRecommendation`), and has the LLM word the reply.
 *
 * The LLM is only called when there is an activity to talk about. If it fails or takes longer
 * than 5 seconds, the reply is the fallback message with status 'llm_unavailable'.
 *
 * @param source the town the player is in
 * @param request what the player asked for
 */
export default async function recommendActivity(
  source: RecommendationSource,
  request: RecommendationRequest,
  {
    streamReply = streamClaudeReply,
    timeoutMs = DEFAULT_TIMEOUT_MS,
    now = Date.now(),
  }: RecommendationOptions = {},
): Promise<RecommendationResponse> {
  const snapshot = buildActivitySnapshot(source, now);
  const decision = decideRecommendation(snapshot, request);
  if (decision.status === 'town_quiet') {
    return { status: 'town_quiet', text: TOWN_QUIET_MESSAGE };
  }
  if (decision.status === 'no_longer_active') {
    return { status: 'no_longer_active', text: NO_LONGER_ACTIVE_MESSAGE };
  }
  try {
    const reply = await wordReply(source, snapshot, decision, request, streamReply, timeoutMs);
    return {
      status: decision.status,
      text: checkedReply(decision, reply),
      activity: decision.activity,
    };
  } catch (err) {
    // eslint-disable-next-line no-console
    console.error('LLM recommendation failed:', (err as Error).message);
    return { status: 'llm_unavailable', text: FALLBACK_MESSAGE };
  }
}
