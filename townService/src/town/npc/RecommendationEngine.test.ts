import {
  ActivitySummary,
  RecommendationRequest,
  TownActivitySnapshot,
} from '../../types/CoveyTownSocket';
import { decideRecommendation, mostPopularActivity } from './RecommendationEngine';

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

const connectFour = activity({
  areaName: 'Connect Four 1',
  kind: 'game',
  gameKind: 'ConnectFour',
  gameStatus: 'IN_PROGRESS',
  occupantCount: 3,
});
const musicChat = activity({
  areaName: 'Foyer Table 1',
  description: 'Music and concerts',
  occupantCount: 2,
});
const video = activity({ areaName: 'Basement TV', kind: 'video' });

/** Sorted as a real snapshot is: most occupants first */
const LIVE = [connectFour, musicChat, video];

function decide(request: RecommendationRequest, activities: ActivitySummary[] = LIVE) {
  const snapshot: TownActivitySnapshot = {
    townID: 'town-1',
    generatedAt: '2026-11-09T12:00:00.000Z',
    totalPlayers: 6,
    activities,
  };
  return decideRecommendation(snapshot, request);
}

describe('mostPopularActivity', () => {
  it('Returns undefined when there are no activities', () => {
    expect(mostPopularActivity([])).toBeUndefined();
  });
  it('Returns the activity with the most occupants, wherever it is in the list', () => {
    expect(mostPopularActivity([video, connectFour, musicChat])).toBe(connectFour);
  });
  it('Prefers a game in progress among activities with the same number of occupants', () => {
    const chat = activity({ areaName: 'A Table', occupantCount: 2 });
    const waitingGame = activity({
      areaName: 'B Game',
      kind: 'game',
      gameStatus: 'WAITING_TO_START',
      occupantCount: 2,
    });
    const liveGame = activity({
      areaName: 'C Game',
      kind: 'game',
      gameStatus: 'IN_PROGRESS',
      occupantCount: 2,
    });
    expect(mostPopularActivity([chat, waitingGame, liveGame])).toBe(liveGame);
  });
  it('Does not prefer a game in progress over an activity with more occupants', () => {
    const liveGame = activity({ areaName: 'Game', kind: 'game', gameStatus: 'IN_PROGRESS' });
    expect(mostPopularActivity([musicChat, liveGame])).toBe(musicChat);
  });
  it('Returns the first of several equally popular activities', () => {
    const first = activity({ areaName: 'A Table' });
    const second = activity({ areaName: 'B Table' });
    expect(mostPopularActivity([first, second])).toBe(first);
  });
});

describe('decideRecommendation', () => {
  describe('when the town has no live activities', () => {
    it.each<[string, RecommendationRequest]>([
      ['no interests', {}],
      ['interests', { interests: 'music' }],
      ['a reply to a follow-up question', { interests: 'music', isFollowUp: true }],
      ['a picked activity', { interactableID: 'Foyer Table 1' }],
    ])('Says the town is quiet for a request with %s', (_label, request) => {
      expect(decide(request, [])).toEqual({ status: 'town_quiet' });
    });
  });

  describe('when the player picked an activity', () => {
    it('Recommends it if it is still live', () => {
      expect(decide({ interactableID: 'Foyer Table 1' })).toEqual({
        status: 'ok',
        activity: musicChat,
        reason: 'picked',
      });
    });
    it('Says it is no longer active if it has ended', () => {
      expect(decide({ interactableID: 'Foyer Table 9' })).toEqual({ status: 'no_longer_active' });
    });
    it('Recommends the picked activity even if the interests match another one', () => {
      expect(decide({ interactableID: 'Basement TV', interests: 'music' })).toEqual({
        status: 'ok',
        activity: video,
        reason: 'picked',
      });
    });
  });

  describe('when a live activity matches the interests', () => {
    it('Recommends the best match, not the most popular activity', () => {
      expect(decide({ interests: 'I would like to talk about music' })).toEqual({
        status: 'ok',
        activity: musicChat,
        reason: 'matched',
      });
    });
    it('Treats a word for a kind of activity as a match, whatever the rest says', () => {
      // There is no research discussion, but there is a discussion
      expect(decide({ interests: 'a research discussion' })).toEqual({
        status: 'ok',
        activity: musicChat,
        reason: 'matched',
      });
    });
    it('Recommends a match in the reply to a follow-up question', () => {
      expect(decide({ interests: "no, I'd rather watch something", isFollowUp: true })).toEqual({
        status: 'ok',
        activity: video,
        reason: 'matched',
      });
    });
  });

  describe('when nothing matches the interests', () => {
    it('Asks a follow-up question that suggests the most popular activity', () => {
      expect(decide({ interests: 'a gardening workshop' })).toEqual({
        status: 'follow_up',
        activity: connectFour,
      });
    });
    it('Recommends the most popular activity if nothing matches after the follow-up', () => {
      expect(decide({ interests: 'gardening', isFollowUp: true })).toEqual({
        status: 'ok',
        activity: connectFour,
        reason: 'most_popular',
      });
    });
    it.each(['yes', 'no', 'sure, why not'])(
      'Recommends the most popular activity when the reply to the follow-up is "%s"',
      interests => {
        expect(decide({ interests, isFollowUp: true })).toEqual({
          status: 'ok',
          activity: connectFour,
          reason: 'most_popular',
        });
      },
    );
  });

  describe('when the interests have no keywords', () => {
    it.each<[string, RecommendationRequest]>([
      ['no interests field', {}],
      ['empty interests', { interests: '' }],
      ['interests made of spaces', { interests: '   ' }],
      // No follow-up: the player asked for nothing in particular, so nothing failed to match
      ['interests made only of filler words', { interests: 'something fun, please' }],
      ['a filler-only question', { interests: 'anything fun?' }],
      ['an empty reply to a follow-up question', { interests: '', isFollowUp: true }],
    ])('Recommends the most popular activity for %s', (_label, request) => {
      expect(decide(request)).toEqual({
        status: 'ok',
        activity: connectFour,
        reason: 'most_popular',
      });
    });
  });
});
