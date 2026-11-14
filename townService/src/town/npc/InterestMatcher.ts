import { ActivityKind, ActivitySummary, GameKind } from '../../types/CoveyTownSocket';

/** RecommendationRequest.interests is limited to 300 characters; longer text is cut off here */
export const MAX_INTERESTS_LENGTH = 300;

/** Words a player may use for a kind of activity without naming one */
const kindWords: Record<ActivityKind, string[]> = {
  game: ['game', 'gaming', 'play', 'playing', 'match', 'compete', 'competitive', 'strategy'],
  conversation: [
    ...['conversation', 'chat', 'chatting', 'talk', 'talking', 'discuss', 'discussing'],
    ...['discussion', 'speak', 'social', 'socialize', 'meet', 'people'],
  ],
  video: ['video', 'watch', 'watching', 'movie', 'film', 'stream', 'show', 'tv', 'youtube'],
};

const gameNames: Record<GameKind, string> = {
  TicTacToe: 'tic tac toe',
  ConnectFour: 'connect four',
};

/** Words of at least this length lose a plural 's', so "games" matches "game" */
const MIN_PLURAL_LENGTH = 4;

/**
 * Splits text into comparable words: lower case, no punctuation, no plural 's'. The same
 * function is used for what the player typed and for the text of each activity, so a word that
 * is shortened oddly (e.g. "news" to "new") still matches itself.
 */
function wordsOf(text: string): string[] {
  return text
    .toLowerCase()
    .replace(/['’]/g, '')
    .split(/[^\p{L}\p{N}]+/u)
    .filter(word => word.length > 1)
    .map(word =>
      word.length >= MIN_PLURAL_LENGTH && word.endsWith('s') && !word.endsWith('ss')
        ? word.slice(0, -1)
        : word,
    );
}

/**
 * Words that say nothing about what a player is interested in ("I want something fun to do").
 * A request made only of these has no keywords.
 */
const fillerWords = new Set(
  wordsOf(
    'a an the this that some any something anything ' +
      'i im id me my we you it is are am be do ' +
      'to of for in on at with and or but into about ' +
      'want wanna would like love can could please maybe just ' +
      'really kind sort thing mood feel feeling look looking find ' +
      'interest interested recommend activity activities fun good',
  ),
);

/**
 * Turns the free text a player typed in "Find an Activity" into keywords.
 *
 * @param interests the player's text; only its first MAX_INTERESTS_LENGTH characters are read
 * @returns the distinct words that describe an interest, in the order typed; empty if the text
 *          is missing or made up only of filler words
 */
export function parseInterests(interests: string | undefined): string[] {
  if (typeof interests !== 'string') {
    return [];
  }
  const keywords = wordsOf(interests.slice(0, MAX_INTERESTS_LENGTH)).filter(
    word => !fillerWords.has(word),
  );
  return [...new Set(keywords)];
}

/** Every word a keyword may match for one activity */
function searchableWords(activity: ActivitySummary): Set<string> {
  const texts = [activity.areaName, ...kindWords[activity.kind]];
  // A video's description is its URL, which says nothing about what the video is
  if (activity.kind === 'conversation' && activity.description) {
    texts.push(activity.description);
  }
  if (activity.gameKind) {
    texts.push(gameNames[activity.gameKind]);
  }
  return new Set(texts.flatMap(wordsOf));
}

/** An activity that matches at least one of a player's keywords */
export interface ActivityMatch {
  activity: ActivitySummary;
  /** The keywords this activity matched, in the order the player typed them */
  matchedKeywords: string[];
}

/**
 * Finds the activities that match a player's keywords. A keyword matches an activity when it is
 * a whole word of the area's name, the conversation's topic, the game's name, or a word for the
 * activity's kind (e.g. "watch" for a video). Player names are never matched.
 *
 * @param activities live activities, e.g. `TownActivitySnapshot.activities`
 * @param keywords keywords from `parseInterests`
 * @returns the matching activities, best first: most keywords matched, then most occupants, then
 *          by area name. Empty if there are no keywords or nothing matches.
 */
export function filterActivities(
  activities: ActivitySummary[],
  keywords: string[],
): ActivityMatch[] {
  const matches: ActivityMatch[] = [];
  activities.forEach(activity => {
    const words = searchableWords(activity);
    const matchedKeywords = keywords.filter(keyword => words.has(keyword));
    if (matchedKeywords.length > 0) {
      matches.push({ activity, matchedKeywords });
    }
  });
  return matches.sort(
    (a, b) =>
      b.matchedKeywords.length - a.matchedKeywords.length ||
      b.activity.occupantCount - a.activity.occupantCount ||
      a.activity.areaName.localeCompare(b.activity.areaName),
  );
}
