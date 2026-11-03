import { Box, Heading, Text } from '@chakra-ui/react';
import React from 'react';
import ConversationAreaController, {
  useConversationAreaTopic,
} from '../../../classes/interactable/ConversationAreaController';
import { useOurConversationArea } from '../../../classes/TownController';
import { ChatProvider } from '../../VideoCall/VideoFrontend/components/ChatProvider';
import ChatInput from '../../VideoCall/VideoFrontend/components/ChatWindow/ChatInput/ChatInput';
import MessageList from '../../VideoCall/VideoFrontend/components/ChatWindow/MessageList/MessageList';

/* Width of the town-wide chat aside in TownMap, so this panel can sit beside it when it is open */
const TOWN_CHAT_WIDTH_PX = 250;
const PANEL_MARGIN_PX = 16;

function ConversationAreaChatPanel({
  area,
  leftOffsetPx,
}: {
  area: ConversationAreaController;
  leftOffsetPx: number;
}): JSX.Element {
  const topic = useConversationAreaTopic(area);
  return (
    <Box
      data-testid='conversation-area-chat'
      position='fixed'
      bottom={`${PANEL_MARGIN_PX}px`}
      left={`${leftOffsetPx}px`}
      width='300px'
      height='360px'
      zIndex={1000}
      bg='white'
      borderWidth='1px'
      borderRadius='md'
      boxShadow='lg'
      display='flex'
      flexDirection='column'
      overflow='hidden'>
      <Box px={3} py={2} bg='gray.100' borderBottomWidth='1px'>
        <Heading as='h3' size='sm' noOfLines={1} title={topic}>
          {topic}
        </Heading>
        <Text fontSize='xs' color='gray.600' noOfLines={1}>
          Conversation at {area.id}
        </Text>
      </Box>
      <ChatProvider interactableID={area.id}>
        <MessageList />
        <ChatInput />
      </ChatProvider>
    </Box>
  );
}

/**
 * Shows a chat panel scoped to the conversation area our player is standing in, while that area
 * has a topic. The panel appears on entering and disappears on leaving; its messages are only
 * delivered to (and readable by) occupants of that area, and are cleared when the session ends.
 *
 * @param townChatOpen whether the town-wide chat aside is open, so the panel can avoid covering it
 */
export default function ConversationAreaChat({
  townChatOpen,
}: {
  townChatOpen: boolean;
}): JSX.Element {
  const area = useOurConversationArea();
  if (!area) {
    return <></>;
  }
  const leftOffsetPx = townChatOpen ? TOWN_CHAT_WIDTH_PX + PANEL_MARGIN_PX : PANEL_MARGIN_PX;
  // Keyed by area ID so moving between areas remounts the panel with a fresh channel
  return <ConversationAreaChatPanel key={area.id} area={area} leftOffsetPx={leftOffsetPx} />;
}
