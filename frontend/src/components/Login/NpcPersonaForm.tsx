import {
  Badge,
  Box,
  Checkbox,
  Collapse,
  Flex,
  FormControl,
  FormErrorMessage,
  FormHelperText,
  FormLabel,
  Heading,
  Input,
  Select,
  SimpleGrid,
  Text,
  useRadio,
  useRadioGroup,
  UseRadioProps,
} from '@chakra-ui/react';
import React from 'react';
import {
  appearanceLabels,
  APPEARANCE_ORDER,
  NPC_NAME_MAX_LENGTH,
  NpcModelSprite,
  personalityLabels,
  PERSONALITY_ORDER,
  personalityProfiles,
} from '../Town/npc/npcDisplay';
import { NpcAppearanceID, NpcConfig, NpcPersonality } from '../../types/CoveyTownSocket';

// Palette from the Figma "Character Select" frame
const colors = {
  parchment: '#ebe1c0',
  parchmentBorder: '#cdbf94',
  panel: '#dfd2ae',
  panelBorder: '#c9b98a',
  card: '#fbf9f4',
  previewModel: '#e6ebf6',
  previewGrid: 'rgba(120, 140, 190, 0.14)',
  previewInfo: '#f7f3e8',
  accent: '#6b5bd6',
  accentSoft: '#ece7fb',
  ink: '#2d2a3e',
  muted: '#6f6a80',
  online: '#48bb78',
};

const MALE_MODELS = APPEARANCE_ORDER.slice(0, 3);
const FEMALE_MODELS = APPEARANCE_ORDER.slice(3);

export interface NpcPersonaFormProps {
  /** Whether the "Customize AI Town Guide" toggle is on */
  isEnabled: boolean;
  onEnabledChange: (isEnabled: boolean) => void;
  /** The guide being configured; `name` is shown as typed (it is trimmed on submit) */
  config: NpcConfig;
  onConfigChange: (config: NpcConfig) => void;
  /** Disables every control, e.g. while the town is being created */
  isDisabled?: boolean;
}

/** One selectable character-model card; a radio input under the hood */
function ModelCard(props: UseRadioProps & { appearance: NpcAppearanceID }): JSX.Element {
  const { appearance, ...radioProps } = props;
  const { getInputProps, getCheckboxProps } = useRadio(radioProps);
  return (
    <Box as='label' cursor={radioProps.isDisabled ? 'not-allowed' : 'pointer'}>
      <input {...getInputProps()} data-testid={`npcModel-${appearance}`} />
      <Flex
        {...getCheckboxProps()}
        direction='column'
        align='center'
        bg={colors.card}
        borderWidth='2px'
        borderColor='transparent'
        borderRadius='sm'
        pt='3'
        pb='1'
        px='1'
        h='100%'
        transition='border-color 0.15s'
        _hover={{ borderColor: colors.panelBorder }}
        _checked={{ borderColor: colors.accent }}
        _focus={{ boxShadow: 'outline' }}
        _disabled={{ opacity: 0.6 }}>
        <NpcModelSprite appearance={appearance} scale={2.5} />
        <Text mt='2' fontSize='10px' color={colors.ink} textAlign='center' lineHeight='short'>
          {appearanceLabels[appearance]}
        </Text>
      </Flex>
    </Box>
  );
}

function ModelRow({
  label,
  models,
  getRadioProps,
  isDisabled,
}: {
  label: string;
  models: NpcAppearanceID[];
  getRadioProps: ReturnType<typeof useRadioGroup>['getRadioProps'];
  isDisabled: boolean;
}): JSX.Element {
  return (
    <Box>
      <Text fontSize='10px' color={colors.muted} mb='1'>
        {label}
      </Text>
      <SimpleGrid columns={3} spacing='1.5'>
        {models.map(appearance => (
          <ModelCard
            key={appearance}
            appearance={appearance}
            {...getRadioProps({ value: appearance })}
            isDisabled={isDisabled}
          />
        ))}
      </SimpleGrid>
    </Box>
  );
}

/**
 * Town-creation inputs for the AI Town Guide: its name, character model and personality,
 * plus the toggle that turns the guide's customization on or off.
 */
export default function NpcPersonaForm({
  isEnabled,
  onEnabledChange,
  config,
  onConfigChange,
  isDisabled = false,
}: NpcPersonaFormProps): JSX.Element {
  const controlsDisabled = isDisabled || !isEnabled;
  const displayName = config.name.trim() || 'Your guide';
  const profile = personalityProfiles[config.personality];
  const nameIsInvalid = isEnabled && config.name.trim().length === 0;

  const { getRootProps, getRadioProps } = useRadioGroup({
    name: 'npcAppearance',
    value: config.appearance,
    onChange: value => onConfigChange({ ...config, appearance: value as NpcAppearanceID }),
  });

  return (
    <Box>
      <FormControl isInvalid={nameIsInvalid} isDisabled={controlsDisabled} mb='3'>
        <FormLabel htmlFor='npcName'>AI Town Guide Name</FormLabel>
        <Input
          id='npcName'
          name='npcName'
          placeholder='AI Town Guide Name'
          maxLength={NPC_NAME_MAX_LENGTH}
          value={config.name}
          onChange={e => onConfigChange({ ...config, name: e.target.value })}
        />
        {nameIsInvalid ? (
          <FormErrorMessage>Please enter a name for your guide.</FormErrorMessage>
        ) : (
          <FormHelperText>This name will appear in your town and guide chat.</FormHelperText>
        )}
      </FormControl>

      <Box bg='gray.50' borderRadius='md' p='3'>
        <Flex align='flex-start' justify='space-between' gap='3'>
          <Box>
            <FormLabel
              htmlFor='npcEnabled'
              m='0'
              fontWeight='bold'
              display='flex'
              alignItems='center'>
              Customize AI Town Guide
              <Badge ml='2' colorScheme='purple' variant='subtle' fontSize='9px'>
                New
              </Badge>
            </FormLabel>
            <Text fontSize='xs' color='gray.500'>
              Give visitors a friendly guide who can answer questions about your town.
            </Text>
          </Box>
          <Checkbox
            id='npcEnabled'
            name='npcEnabled'
            isChecked={isEnabled}
            isDisabled={isDisabled}
            onChange={e => onEnabledChange(e.target.checked)}
          />
        </Flex>

        <Collapse in={isEnabled} animateOpacity>
          <Box
            data-testid='npcPersonaPanel'
            mt='4'
            bg={colors.parchment}
            borderWidth='1px'
            borderColor={colors.parchmentBorder}
            borderRadius='md'
            p='3'>
            {/* Guide header */}
            <Flex
              align='center'
              gap='3'
              pb='3'
              mb='3'
              borderBottomWidth='1px'
              borderColor={colors.parchmentBorder}>
              <Flex
                align='center'
                justify='center'
                boxSize='36px'
                borderRadius='full'
                bg='#8fb3e6'
                borderWidth='2px'
                borderColor='white'
                overflow='hidden'
                data-testid='npcHeaderAvatar'>
                <NpcModelSprite appearance={config.appearance} scale={1.3} />
              </Flex>
              <Box>
                <Text
                  fontWeight='bold'
                  fontSize='sm'
                  color={colors.ink}
                  data-testid='npcHeaderName'>
                  {displayName}
                </Text>
                <Text fontSize='10px' color={colors.muted}>
                  AI Town Guide
                </Text>
              </Box>
            </Flex>

            {/* Character select */}
            <Box
              bg={colors.panel}
              borderWidth='1px'
              borderColor={colors.panelBorder}
              borderRadius='md'
              p='2'>
              <Flex align='center' gap='3' my='2'>
                <Box flex='1' h='1px' bg={colors.panelBorder} />
                <Heading
                  as='h3'
                  fontFamily='Georgia, "Times New Roman", serif'
                  fontSize='sm'
                  letterSpacing='wider'
                  textTransform='uppercase'
                  color={colors.ink}>
                  Character Select
                </Heading>
                <Box flex='1' h='1px' bg={colors.panelBorder} />
              </Flex>

              {/* Preview */}
              <SimpleGrid
                columns={2}
                bg={colors.card}
                borderWidth='1px'
                borderColor={colors.panelBorder}
                borderRadius='sm'
                overflow='hidden'
                mb='2'>
                <Flex
                  direction='column'
                  justify='space-between'
                  minH='170px'
                  p='2'
                  bg={colors.previewModel}
                  backgroundImage={`linear-gradient(${colors.previewGrid} 1px, transparent 1px), linear-gradient(90deg, ${colors.previewGrid} 1px, transparent 1px)`}
                  backgroundSize='12px 12px'>
                  <Text
                    fontSize='9px'
                    fontWeight='semibold'
                    letterSpacing='wider'
                    color={colors.muted}
                    textTransform='uppercase'>
                    Character Model
                  </Text>
                  <Flex justify='center' py='2' data-testid='npcPreviewSprite'>
                    <NpcModelSprite appearance={config.appearance} scale={4.5} />
                  </Flex>
                  <Text fontSize='xs' fontWeight='bold' color={colors.ink} noOfLines={1}>
                    {displayName}
                  </Text>
                </Flex>
                <Box p='3' bg={colors.previewInfo}>
                  <Flex align='center' gap='1.5' mb='2'>
                    <Box boxSize='6px' borderRadius='full' bg={colors.online} />
                    <Text fontSize='9px' letterSpacing='wider' color={colors.muted}>
                      ACTIVE NPC
                    </Text>
                  </Flex>
                  <Text fontSize='9px' letterSpacing='wider' color={colors.muted}>
                    PERSONALITY
                  </Text>
                  <Text
                    fontSize='lg'
                    color={colors.ink}
                    lineHeight='short'
                    data-testid='npcPreviewPersonality'>
                    {personalityLabels[config.personality]}
                  </Text>
                  <Text fontSize='xs' color={colors.accent} mb='2'>
                    {profile.tagline}
                  </Text>
                  <Text fontSize='10px' color={colors.muted} mb='2'>
                    {profile.describe(displayName)}
                  </Text>
                  <Flex wrap='wrap' gap='1'>
                    {profile.traits.map(trait => (
                      <Box
                        key={trait}
                        px='2'
                        py='0.5'
                        borderRadius='full'
                        bg={colors.accentSoft}
                        color={colors.accent}
                        fontSize='9px'>
                        {trait}
                      </Box>
                    ))}
                  </Flex>
                </Box>
              </SimpleGrid>

              {/* Model picker */}
              <Box {...getRootProps()} role='radiogroup' aria-label='Character Model'>
                <ModelRow
                  label='Male Models'
                  models={MALE_MODELS}
                  getRadioProps={getRadioProps}
                  isDisabled={controlsDisabled}
                />
                <Box h='3' />
                <ModelRow
                  label='Female Models'
                  models={FEMALE_MODELS}
                  getRadioProps={getRadioProps}
                  isDisabled={controlsDisabled}
                />
              </Box>

              <FormControl mt='3' isDisabled={controlsDisabled}>
                <FormLabel htmlFor='npcPersonality' fontSize='sm' color={colors.ink} mb='1'>
                  Personality Type
                </FormLabel>
                <Select
                  id='npcPersonality'
                  name='npcPersonality'
                  bg={colors.card}
                  borderColor={colors.panelBorder}
                  value={config.personality}
                  onChange={e =>
                    onConfigChange({ ...config, personality: e.target.value as NpcPersonality })
                  }>
                  {PERSONALITY_ORDER.map(personality => (
                    <option key={personality} value={personality}>
                      {personalityLabels[personality]}
                    </option>
                  ))}
                </Select>
              </FormControl>
            </Box>
          </Box>
        </Collapse>
      </Box>
    </Box>
  );
}
