import { ActiveConversationAreaInfo } from '../../types/CoveyTownSocket';
import ConversationArea from '../ConversationArea';
import { ConversationChatBufferView } from '../ConversationChatBuffer';
import InteractableArea from '../InteractableArea';
import NpcAreaConfig from './NpcAreaConfig';

/** The parts of a `Town` the list of conversations is built from */
export interface ConversationAreaListSource {
  interactables: InteractableArea[];
  npcAreaConfig: NpcAreaConfig;
  conversationChatBuffer: ConversationChatBufferView;
}

/**
 * Lists the conversations a guide can catch a player up on: the "Catch Up on a Conversation"
 * list of Story 3.
 *
 * A conversation area is listed only if it has a topic and at least one occupant, has a live
 * chat session, and is served by this guide, which also leaves out the areas the town's config
 * excludes. The busiest conversations come first; areas with the same number of occupants are
 * ordered by name, so that the order does not depend on the order of the tilemap.
 *
 * @param source the town to list conversations for
 * @param npcID the guide the player is asking; must be one the town's config defines
 * @throws Error if the town has no such guide
 */
export default function listActiveConversationAreas(
  source: ConversationAreaListSource,
  npcID: string,
): ActiveConversationAreaInfo[] {
  const servedAreas = new Set(source.npcAreaConfig.areasServedBy(npcID));
  const conversations: ActiveConversationAreaInfo[] = [];
  source.interactables.forEach(area => {
    if (!(area instanceof ConversationArea) || !servedAreas.has(area.id)) {
      return;
    }
    // A session runs from the topic being set, with someone inside, until the area empties
    const topicSetAt = source.conversationChatBuffer.topicSetAt(area.id);
    if (!area.topic || area.occupants.length === 0 || topicSetAt === undefined) {
      return;
    }
    conversations.push({
      interactableID: area.id,
      areaName: area.id,
      topic: area.topic,
      occupantCount: area.occupants.length,
      playerNames: area.occupants.map(occupant => occupant.userName),
      topicSetAt,
      messageCount: source.conversationChatBuffer.messageCount(area.id),
    });
  });
  return conversations.sort(
    (a, b) => b.occupantCount - a.occupantCount || a.areaName.localeCompare(b.areaName),
  );
}
