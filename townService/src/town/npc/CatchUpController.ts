import { Body, Controller, Get, Header, Path, Post, Response, Route, Tags } from 'tsoa';
import CatchUpService from '../../llm/CatchUpService';
import InvalidParametersError from '../../lib/InvalidParametersError';
import CoveyTownsStore from '../../lib/TownsStore';
import {
  ActiveConversationAreaInfo,
  CatchUpRequest,
  CatchUpResponse,
} from '../../types/CoveyTownSocket';
import listActiveConversationAreas from './ConversationAreaList';

// tsoa creates a controller per request; the limiter must outlive those instances.
const catchUpService = new CatchUpService();

/**
 * Routes for catching a player up on a conversation they arrived late to (Story 3)
 */
@Route('towns/{townID}/npcs/{npcID}')
@Tags('towns')
// TSOA (which we use to generate the REST API from this file) does not support default exports, so the controller can't be a default export.
// eslint-disable-next-line import/prefer-default-export
export class CatchUpController extends Controller {
  private _townsStore: CoveyTownsStore = CoveyTownsStore.getInstance();

  /** Summarizes only the selected area's retained text in this player's missed window. */
  @Post('catchUp')
  @Response<InvalidParametersError>(400, 'Invalid values specified')
  public async catchUp(
    @Path() townID: string,
    @Path() npcID: string,
    @Header('X-Session-Token') sessionToken: string,
    @Body() request: CatchUpRequest,
  ): Promise<CatchUpResponse> {
    const town = this._townsStore.getTownByID(townID);
    const player = town?.getPlayerBySessionToken(sessionToken);
    if (!town || !player || !town.npcAreaConfig.npcIDs.includes(npcID)) {
      throw new InvalidParametersError('Invalid values specified');
    }
    return catchUpService.summarize(town, npcID, player.id, request);
  }

  /**
   * Lists the conversations the guide can catch the player up on: every conversation area the
   * guide serves that has a topic and at least one player in it, busiest first. The list is
   * empty when no conversation is active.
   *
   * @param townID town the player is in
   * @param npcID the guide to ask
   * @param sessionToken a valid session token for a player in the town
   * @returns the active conversations, each with its topic, its players, when its topic was
   *          set and how many messages its buffer currently retains (at most 500)
   */
  @Get('conversationAreas')
  @Response<InvalidParametersError>(400, 'Invalid values specified')
  public async listConversationAreas(
    @Path() townID: string,
    @Path() npcID: string,
    @Header('X-Session-Token') sessionToken: string,
  ): Promise<ActiveConversationAreaInfo[]> {
    const town = this._townsStore.getTownByID(townID);
    if (
      !town ||
      !town.getPlayerBySessionToken(sessionToken) ||
      !town.npcAreaConfig.npcIDs.includes(npcID)
    ) {
      throw new InvalidParametersError('Invalid values specified');
    }
    return listActiveConversationAreas(town, npcID);
  }
}
