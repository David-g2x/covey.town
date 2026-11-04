import { Button, FormControl, FormHelperText, FormLabel, Textarea } from '@chakra-ui/react';
import React, { useState } from 'react';
import { RecommendationRequest } from '../../../types/CoveyTownSocket';

/** RecommendationRequest.interests is limited to 300 characters */
export const MAX_INTERESTS_LENGTH = 300;

export type FindActivityViewProps = {
  /** Asks the guide for a recommendation; interests is left out when the player typed none */
  onSubmit: (request: RecommendationRequest) => void;
  disabled?: boolean;
};

/**
 * "Find an Activity" picker: the player can say what they are in the mood for, or leave it blank
 * to let the guide pick the most popular activity.
 */
export default function FindActivityView({
  onSubmit,
  disabled = false,
}: FindActivityViewProps): JSX.Element {
  const [interests, setInterests] = useState('');

  const submit = (event: React.FormEvent) => {
    event.preventDefault();
    const trimmed = interests.trim();
    onSubmit(trimmed ? { interests: trimmed } : {});
    setInterests('');
  };

  return (
    <form onSubmit={submit} aria-label='Find an activity'>
      <FormControl>
        <FormLabel htmlFor='npc-activity-interests' fontSize='sm'>
          What are you in the mood for?
        </FormLabel>
        <Textarea
          id='npc-activity-interests'
          size='sm'
          placeholder='e.g. a quick strategy game, or a chat about music'
          value={interests}
          maxLength={MAX_INTERESTS_LENGTH}
          onChange={event => setInterests(event.target.value)}
          resize='none'
          rows={2}
        />
        <FormHelperText fontSize='xs' mt={1}>
          Optional · {interests.length}/{MAX_INTERESTS_LENGTH}
        </FormHelperText>
      </FormControl>
      <Button type='submit' size='sm' colorScheme='blue' mt={2} width='100%' isDisabled={disabled}>
        Recommend an activity
      </Button>
    </form>
  );
}
