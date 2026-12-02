import { Body, Controller, Header, Path, Post, Response, Route, Tags } from 'tsoa';
import InvalidParametersError from '../../lib/InvalidParametersError';
import CoveyTownsStore from '../../lib/TownsStore';
import { StreamReply, streamClaudeReply } from '../../llm/ClaudeClient';
import recommendActivity from '../../llm/RecommendationService';
import { RecommendationRequest, RecommendationResponse } from '../../types/CoveyTownSocket';
import { TURN_LIMIT_MESSAGE } from './NpcTurnLimiter';

/**
 * Routes for asking a town's AI Town Guide for help
 */
@Route('towns/{townID}/npcs/{npcID}')
@Tags('towns')
// TSOA (which we use to generate the REST API from this file) does not support default exports, so the controller can't be a default export.
// eslint-disable-next-line import/prefer-default-export
export class NpcController extends Controller {
  private _townsStore: CoveyTownsStore = CoveyTownsStore.getInstance();

  private _streamReply: StreamReply;

  /**
   * @param streamReply how to reach the LLM; replaced in tests
   */
  constructor(streamReply: StreamReply = streamClaudeReply) {
    super();
    this._streamReply = streamReply;
  }

  /**
   * Asks the guide to recommend something to do in the town right now.
   *
   * The reply's `status` says what the guide did: 'ok' recommends `activity`, 'follow_up' asks
   * whether `activity` would do instead of what the player asked for (send the player's reply
   * with `isFollowUp` set), 'town_quiet' means nothing is happening, 'no_longer_active' means
   * the picked activity has ended, 'llm_unavailable' carries a fallback message, and
   * 'turn_limit' means the player has used all their turns in this conversation.
   *
   * Each request is one of the player's turns with the guide, shared with free chat (see
   * NpcTurnLimiter). An 'llm_unavailable' reply gives its turn back.
   *
   * @param townID town the player is in
   * @param npcID the guide to ask
   * @param sessionToken a valid session token for a player in the town
   * @param requestBody what the player is interested in
   * @returns the guide's reply, as the text of one chat bubble
   */
  @Post('recommendation')
  @Response<InvalidParametersError>(400, 'Invalid values specified')
  public async recommendActivity(
    @Path() townID: string,
    @Path() npcID: string,
    @Header('X-Session-Token') sessionToken: string,
    @Body() requestBody: RecommendationRequest,
  ): Promise<RecommendationResponse> {
    const town = this._townsStore.getTownByID(townID);
    const player = town?.getPlayerBySessionToken(sessionToken);
    if (!town || !player || !town.npcAreaConfig.npcIDs.includes(npcID)) {
      throw new InvalidParametersError('Invalid values specified');
    }
    const refundTurn = town.takeNpcTurn(player.id);
    if (!refundTurn) {
      return { status: 'turn_limit', text: TURN_LIMIT_MESSAGE };
    }
    try {
      const response = await recommendActivity(town, requestBody, {
        streamReply: this._streamReply,
      });
      if (response.status === 'llm_unavailable') {
        refundTurn();
      }
      return response;
    } catch (err) {
      refundTurn();
      throw err;
    }
  }
}
