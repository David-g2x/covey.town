import { ActivitySummary } from '../../types/CoveyTownSocket';
import { filterActivities, MAX_INTERESTS_LENGTH, parseInterests } from './InterestMatcher';

function activity(overrides: Partial<ActivitySummary> & { areaName: string }): ActivitySummary {
  return {
    interactableID: overrides.areaName,
    kind: 'conversation',
    occupantCount: 1,
    playerNames: ['Alex'],
    location: { zone: 'Foyer', center: { x: 0, y: 0 } },
    ...overrides,
  };
}

const musicChat = activity({
  areaName: 'Foyer Table 1',
  description: 'Music and concerts',
  occupantCount: 2,
});
const cookingChat = activity({ areaName: 'Foyer Table 2', description: 'Cooking tips' });
const connectFour = activity({
  areaName: 'Connect Four 1',
  kind: 'game',
  gameKind: 'ConnectFour',
  occupantCount: 3,
});
const ticTacToe = activity({ areaName: 'Tic Tac Toe 1', kind: 'game', gameKind: 'TicTacToe' });
const video = activity({
  areaName: 'Basement TV',
  kind: 'video',
  description: 'https://example.com/music-video',
});
const ALL = [musicChat, cookingChat, connectFour, ticTacToe, video];

/** The area names of the activities that match the text, best first */
function matching(interests: string, activities = ALL): string[] {
  return filterActivities(activities, parseInterests(interests)).map(
    match => match.activity.areaName,
  );
}

describe('parseInterests', () => {
  it('Returns no keywords when there is no text', () => {
    expect(parseInterests(undefined)).toEqual([]);
    expect(parseInterests('')).toEqual([]);
    expect(parseInterests('  \n ')).toEqual([]);
  });
  it('Lowercases words and removes punctuation', () => {
    expect(parseInterests('Chess, MUSIC... (jazz)!')).toEqual(['chess', 'music', 'jazz']);
  });
  it('Drops filler words', () => {
    expect(parseInterests("I'm in the mood for a quick strategy game")).toEqual([
      'quick',
      'strategy',
      'game',
    ]);
  });
  it('Returns no keywords for a request made only of filler words', () => {
    expect(parseInterests('I want to do something fun, please!')).toEqual([]);
    expect(parseInterests('Can you recommend any activities?')).toEqual([]);
  });
  it('Removes a plural s', () => {
    expect(parseInterests('games movies')).toEqual(['game', 'movie']);
  });
  it('Removes repeated keywords', () => {
    expect(parseInterests('music Music games game')).toEqual(['music', 'game']);
  });
  it('Drops single characters', () => {
    expect(parseInterests('connect 4 x o')).toEqual(['connect']);
  });
  it('Keeps words written in other alphabets', () => {
    expect(parseInterests('música, 音楽')).toEqual(['música', '音楽']);
  });
  it('Reads only the first 300 characters', () => {
    const interests = `${'x'.repeat(MAX_INTERESTS_LENGTH - 5)} jazz music`;
    expect(parseInterests(interests)).toEqual(['x'.repeat(MAX_INTERESTS_LENGTH - 5), 'jazz']);
  });
  it('Returns no keywords when given something that is not a string', () => {
    expect(parseInterests(42 as unknown as string)).toEqual([]);
  });
});

describe('filterActivities', () => {
  it('Returns nothing when there are no keywords', () => {
    expect(filterActivities(ALL, [])).toEqual([]);
  });
  it('Returns nothing when there are no activities', () => {
    expect(filterActivities([], ['music'])).toEqual([]);
  });
  it('Returns nothing when no activity matches', () => {
    expect(matching('gardening')).toEqual([]);
  });
  it('Matches a word of a conversation topic', () => {
    expect(matching('cooking')).toEqual(['Foyer Table 2']);
  });
  it('Matches a topic whatever its case or plural', () => {
    expect(matching('a CONCERT')).toEqual(['Foyer Table 1']);
  });
  it('Matches a word of the area name', () => {
    expect(matching('basement')).toEqual(['Basement TV']);
  });
  it('Matches the name of a game', () => {
    expect(matching('tic tac toe')).toEqual(['Tic Tac Toe 1']);
  });
  it.each([
    ['play', ['Connect Four 1', 'Tic Tac Toe 1']],
    ['strategy games', ['Connect Four 1', 'Tic Tac Toe 1']],
    ['chatting', ['Foyer Table 1', 'Foyer Table 2']],
    ['talk to people', ['Foyer Table 1', 'Foyer Table 2']],
    ['watch a movie', ['Basement TV']],
  ])('Matches "%s" by kind of activity', (interests, expected) => {
    expect(matching(interests)).toEqual(expected);
  });
  it('Matches whole words only', () => {
    expect(matching('cook')).toEqual([]);
    expect(matching('base')).toEqual([]);
  });
  it('Does not match the text of a video URL', () => {
    expect(matching('music')).toEqual(['Foyer Table 1']);
  });
  it('Does not match player names', () => {
    expect(matching('Alex')).toEqual([]);
  });
  it('Reports which keywords each activity matched', () => {
    expect(filterActivities(ALL, parseInterests('a chat about music or cooking'))).toEqual([
      { activity: musicChat, matchedKeywords: ['chat', 'music'] },
      { activity: cookingChat, matchedKeywords: ['chat', 'cooking'] },
    ]);
  });

  describe('order', () => {
    it('Puts the activity that matches the most keywords first', () => {
      // Connect Four has the most occupants but matches only one keyword
      expect(matching('play tic tac toe')).toEqual(['Tic Tac Toe 1', 'Connect Four 1']);
    });
    it('Orders equal matches by number of occupants', () => {
      expect(matching('game')).toEqual(['Connect Four 1', 'Tic Tac Toe 1']);
    });
    it('Orders equal matches with equal occupants by area name', () => {
      const first = activity({ areaName: 'Foyer Table 3', description: 'Jazz' });
      const second = activity({ areaName: 'Foyer Table 4', description: 'Jazz' });
      expect(matching('jazz', [second, first])).toEqual(['Foyer Table 3', 'Foyer Table 4']);
    });
    it('Does not change the list it is given', () => {
      const activities = [ticTacToe, connectFour];
      filterActivities(activities, ['game']);
      expect(activities).toEqual([ticTacToe, connectFour]);
    });
  });
});
