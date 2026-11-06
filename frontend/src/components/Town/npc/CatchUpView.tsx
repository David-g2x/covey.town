import { Button, FormControl, FormLabel, Select, Text } from '@chakra-ui/react';
import React, { useEffect, useState } from 'react';
import { CatchUpRequest, InteractableID } from '../../../types/CoveyTownSocket';

/** One conversation the player can catch up on, shown as "<topic> · <playerNames>" */
export type CatchUpOption = {
  interactableID: InteractableID;
  topic: string;
  playerNames: string[];
};

export const NO_CONVERSATIONS_MESSAGE = 'There are no current conversations yet.';

export type CatchUpViewProps = {
  conversations: CatchUpOption[];
  onSubmit: (request: CatchUpRequest, option: CatchUpOption) => void;
  disabled?: boolean;
};

export function describeConversation({ topic, playerNames }: CatchUpOption): string {
  return playerNames.length > 0 ? `${topic} · ${playerNames.join(' & ')}` : topic;
}

/** "Catch Up" picker: pick an active conversation area to get a summary of what was said */
export default function CatchUpView({
  conversations,
  onSubmit,
  disabled = false,
}: CatchUpViewProps): JSX.Element {
  const [selectedID, setSelectedID] = useState<InteractableID>('');

  // Drop the selection if that conversation ended
  useEffect(() => {
    if (selectedID && !conversations.some(c => c.interactableID === selectedID)) {
      setSelectedID('');
    }
  }, [conversations, selectedID]);

  if (conversations.length === 0) {
    return (
      <Text fontSize='sm' color='gray.600'>
        {NO_CONVERSATIONS_MESSAGE}
      </Text>
    );
  }

  const submit = (event: React.FormEvent) => {
    event.preventDefault();
    const option = conversations.find(c => c.interactableID === selectedID);
    if (option) {
      onSubmit({ interactableID: option.interactableID }, option);
    }
  };

  return (
    <form onSubmit={submit} aria-label='Catch up on a conversation'>
      <FormControl>
        <FormLabel htmlFor='npc-catch-up-select' fontSize='sm'>
          Which conversation did you miss?
        </FormLabel>
        <Select
          id='npc-catch-up-select'
          size='sm'
          placeholder='Choose a conversation'
          value={selectedID}
          onChange={event => setSelectedID(event.target.value)}>
          {conversations.map(option => (
            <option key={option.interactableID} value={option.interactableID}>
              {describeConversation(option)}
            </option>
          ))}
        </Select>
      </FormControl>
      <Button
        type='submit'
        size='sm'
        colorScheme='blue'
        mt={2}
        width='100%'
        isDisabled={disabled || !selectedID}>
        Catch me up
      </Button>
    </form>
  );
}
