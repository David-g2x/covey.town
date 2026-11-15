import {
  ActivitySummary,
  RecommendationRequest,
  TownActivitySnapshot,
} from '../../types/CoveyTownSocket';
import { filterActivities, parseInterests } from './InterestMatcher';

/**
 * Why an activity was chosen:
 * - 'picked': the player picked it from the list
 * - 'matched': it is the best match for the player's interests
 * - 'most_popular': nothing matched, or the player's interests had no keywords
 */
export type RecommendationReason = 'picked' | 'matched' | 'most_popular';

/** What the guide should do for one recommendation request, before any reply is worded */
export type RecommendationDecision =
  | { status: 'town_quiet' }
  | { status: 'no_longer_active' }
  /** Recommend this activity */
  | { status: 'ok'; activity: ActivitySummary; reason: RecommendationReason }
  /** Ask the player whether this activity would do instead of what they asked for */
  | { status: 'follow_up'; activity: ActivitySummary };

/**
 * The most popular activity: the one with the most occupants. Among activities with the same
 * number of occupants a game in progress wins, and after that the earliest in the list.
 *
 * @returns undefined if there are no activities
 */
export function mostPopularActivity(activities: ActivitySummary[]): ActivitySummary | undefined {
  const inProgress = (activity: ActivitySummary) => activity.gameStatus === 'IN_PROGRESS';
  return activities.reduce<ActivitySummary | undefined>((best, activity) => {
    if (
      !best ||
      activity.occupantCount > best.occupantCount ||
      (activity.occupantCount === best.occupantCount && inProgress(activity) && !inProgress(best))
    ) {
      return activity;
    }
    return best;
  }, undefined);
}

/**
 * Decides what the guide recommends, following Story 2's fallback hierarchy:
 *
 * 1. No live activities: the town is quiet.
 * 2. The player picked an activity: recommend it, unless it has ended since.
 * 3. A live activity matches the player's interests: recommend the best match.
 * 4. The player's interests have keywords and nothing matches: ask one follow-up question that
 *    suggests the most popular activity instead.
 * 5. Nothing matches the reply to that question either, or the interests have no keywords
 *    (none given, or only filler words such as "anything fun?"): recommend the most popular
 *    activity.
 *
 * @param snapshot the town's live activities at the time of the request
 * @param request what the player asked for
 */
export function decideRecommendation(
  snapshot: TownActivitySnapshot,
  request: RecommendationRequest,
): RecommendationDecision {
  const mostPopular = mostPopularActivity(snapshot.activities);
  if (!mostPopular) {
    return { status: 'town_quiet' };
  }
  if (request.interactableID !== undefined) {
    const picked = snapshot.activities.find(
      activity => activity.interactableID === request.interactableID,
    );
    return picked
      ? { status: 'ok', activity: picked, reason: 'picked' }
      : { status: 'no_longer_active' };
  }
  const keywords = parseInterests(request.interests);
  const [bestMatch] = filterActivities(snapshot.activities, keywords);
  if (bestMatch) {
    return { status: 'ok', activity: bestMatch.activity, reason: 'matched' };
  }
  // Decided on keywords, not on the raw text: "anything fun?" asks for nothing in particular,
  // so a follow-up saying that nothing like it is happening would be wrong
  if (keywords.length > 0 && !request.isFollowUp) {
    return { status: 'follow_up', activity: mostPopular };
  }
  return { status: 'ok', activity: mostPopular, reason: 'most_popular' };
}
