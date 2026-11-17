import { ChakraProvider } from '@chakra-ui/react';
import '@testing-library/jest-dom';
import { fireEvent, render, screen } from '@testing-library/react';
import React, { useState } from 'react';
import { NpcConfig } from '../../types/CoveyTownSocket';
import {
  appearanceLabels,
  APPEARANCE_ORDER,
  defaultNpcConfig,
  NPC_NAME_MAX_LENGTH,
  personalityLabels,
  PERSONALITY_ORDER,
  personalityProfiles,
} from '../Town/npc/npcDisplay';
import NpcPersonaForm from './NpcPersonaForm';

/** Renders the form with real state, reporting every change to the given spies */
function Harness({
  onConfig,
  onEnabled,
  isDisabled,
}: {
  onConfig?: (config: NpcConfig) => void;
  onEnabled?: (isEnabled: boolean) => void;
  isDisabled?: boolean;
}): JSX.Element {
  const [config, setConfig] = useState<NpcConfig>({ ...defaultNpcConfig });
  const [isEnabled, setIsEnabled] = useState(true);
  return (
    <ChakraProvider>
      <NpcPersonaForm
        config={config}
        isEnabled={isEnabled}
        isDisabled={isDisabled}
        onConfigChange={c => {
          setConfig(c);
          onConfig?.(c);
        }}
        onEnabledChange={e => {
          setIsEnabled(e);
          onEnabled?.(e);
        }}
      />
    </ChakraProvider>
  );
}

const nameField = () => screen.getByLabelText('AI Town Guide Name') as HTMLInputElement;
const personalitySelect = () => screen.getByLabelText('Personality Type') as HTMLSelectElement;
const toggle = () => screen.getByLabelText(/Customize AI Town Guide/) as HTMLInputElement;
const modelRadio = (id: string) => screen.getByTestId(`npcModel-${id}`) as HTMLInputElement;

describe('NpcPersonaForm', () => {
  it('starts with the default guide selected', () => {
    render(<Harness />);
    expect(nameField().value).toBe(defaultNpcConfig.name);
    expect(personalitySelect().value).toBe(defaultNpcConfig.personality);
    expect(modelRadio(defaultNpcConfig.appearance).checked).toBe(true);
    expect(toggle().checked).toBe(true);
    expect(
      screen.getByText('This name will appear in your town and guide chat.'),
    ).toBeInTheDocument();
  });

  it('offers all six character models, labelled as in the design', () => {
    render(<Harness />);
    expect(screen.getByText('Male Models')).toBeInTheDocument();
    expect(screen.getByText('Female Models')).toBeInTheDocument();
    APPEARANCE_ORDER.forEach(id => {
      expect(screen.getByText(appearanceLabels[id])).toBeInTheDocument();
      expect(modelRadio(id)).toHaveAttribute('type', 'radio');
    });
  });

  it('offers all four personalities', () => {
    render(<Harness />);
    const options = Array.from(personalitySelect().options).map(o => [o.value, o.text]);
    expect(options).toEqual(PERSONALITY_ORDER.map(p => [p, personalityLabels[p]]));
  });

  it('limits the name to the length the server accepts', () => {
    render(<Harness />);
    expect(nameField()).toHaveAttribute('maxLength', String(NPC_NAME_MAX_LENGTH));
  });

  it('reports a new name and shows it in the guide header', () => {
    const onConfig = jest.fn();
    render(<Harness onConfig={onConfig} />);
    fireEvent.change(nameField(), { target: { value: 'Rover' } });
    expect(onConfig).toHaveBeenLastCalledWith({ ...defaultNpcConfig, name: 'Rover' });
    expect(screen.getByTestId('npcHeaderName')).toHaveTextContent('Rover');
  });

  it('shows an error instead of the helper text when the name is blank', () => {
    render(<Harness />);
    fireEvent.change(nameField(), { target: { value: '  ' } });
    expect(screen.getByText('Please enter a name for your guide.')).toBeInTheDocument();
    expect(nameField()).toHaveAttribute('aria-invalid', 'true');
  });

  it('selects exactly one character model at a time', () => {
    const onConfig = jest.fn();
    render(<Harness onConfig={onConfig} />);
    fireEvent.click(modelRadio('tech-friend-male'));
    expect(onConfig).toHaveBeenLastCalledWith({
      ...defaultNpcConfig,
      appearance: 'tech-friend-male',
    });
    expect(modelRadio('tech-friend-male').checked).toBe(true);
    expect(modelRadio(defaultNpcConfig.appearance).checked).toBe(false);
  });

  it('shows the selected model in the header avatar and the preview card', () => {
    render(<Harness />);
    const shownIn = (testId: string) =>
      screen
        .getByTestId(testId)
        .querySelector('[data-appearance]')
        ?.getAttribute('data-appearance');
    expect(shownIn('npcHeaderAvatar')).toBe(defaultNpcConfig.appearance);
    expect(shownIn('npcPreviewSprite')).toBe(defaultNpcConfig.appearance);

    fireEvent.click(modelRadio('cozy-guide-male'));
    expect(shownIn('npcHeaderAvatar')).toBe('cozy-guide-male');
    expect(shownIn('npcPreviewSprite')).toBe('cozy-guide-male');
  });

  it('updates the preview card when the personality changes', () => {
    const onConfig = jest.fn();
    render(<Harness onConfig={onConfig} />);
    fireEvent.change(personalitySelect(), { target: { value: 'witty-sidekick' } });
    expect(onConfig).toHaveBeenLastCalledWith({
      ...defaultNpcConfig,
      personality: 'witty-sidekick',
    });
    expect(screen.getByTestId('npcPreviewPersonality')).toHaveTextContent(
      personalityLabels['witty-sidekick'],
    );
    expect(screen.getByText(personalityProfiles['witty-sidekick'].tagline)).toBeInTheDocument();
    personalityProfiles['witty-sidekick'].traits.forEach(trait =>
      expect(screen.getAllByText(trait).length).toBeGreaterThan(0),
    );
  });

  it('disables the guide inputs when the toggle is turned off', () => {
    const onEnabled = jest.fn();
    render(<Harness onEnabled={onEnabled} />);
    fireEvent.click(toggle());
    expect(onEnabled).toHaveBeenLastCalledWith(false);
    expect(nameField()).toBeDisabled();
    expect(personalitySelect()).toBeDisabled();
    expect(modelRadio('cozy-guide-female')).toBeDisabled();
  });

  it('disables every control, including the toggle, while the town is being created', () => {
    render(<Harness isDisabled />);
    expect(toggle()).toBeDisabled();
    expect(nameField()).toBeDisabled();
    expect(personalitySelect()).toBeDisabled();
  });
});
