import { NpcConfig } from '../types/CoveyTownSocket';
import { defaultNpcConfig, parseNpcAppearance, resolveNpcConfig } from './NpcConfig';

describe('NpcConfig', () => {
  describe('defaultNpcConfig', () => {
    it('Matches the defaults in the design: Jane Doe, sky-explorer-female, friendly-helper', () => {
      expect(defaultNpcConfig).toEqual({
        name: 'Jane Doe',
        appearance: 'sky-explorer-female',
        personality: 'friendly-helper',
      });
    });
  });

  describe('resolveNpcConfig', () => {
    it('Returns the defaults when no input is given', () => {
      expect(resolveNpcConfig()).toEqual(defaultNpcConfig);
    });
    it('Returns the defaults when the input is empty', () => {
      expect(resolveNpcConfig({})).toEqual(defaultNpcConfig);
    });
    it('Applies a full configuration as given', () => {
      const full: NpcConfig = {
        name: 'Guide',
        appearance: 'tech-friend-male',
        personality: 'calm-mentor',
      };
      expect(resolveNpcConfig(full)).toEqual(full);
    });
    it('Fills in the defaults for the fields a partial configuration leaves out', () => {
      expect(resolveNpcConfig({ name: 'Partial' })).toEqual({
        name: 'Partial',
        appearance: defaultNpcConfig.appearance,
        personality: defaultNpcConfig.personality,
      });
    });
    it.each(['name', 'appearance', 'personality'] as const)(
      'Falls back to the base when %s is explicitly undefined',
      field => {
        expect(resolveNpcConfig({ [field]: undefined })).toEqual(defaultNpcConfig);
      },
    );
    it('Merges over the given base rather than the defaults', () => {
      const base: NpcConfig = {
        name: 'Current',
        appearance: 'cozy-guide-male',
        personality: 'witty-sidekick',
      };
      expect(resolveNpcConfig({ personality: 'curious-explorer' }, base)).toEqual({
        name: 'Current',
        appearance: 'cozy-guide-male',
        personality: 'curious-explorer',
      });
    });
    it('Does not modify the defaults or the base that was passed in', () => {
      const base: NpcConfig = { ...defaultNpcConfig, name: 'Base' };
      resolveNpcConfig({ name: 'Other', appearance: 'tech-friend-male' }, base);
      expect(base).toEqual({
        name: 'Base',
        appearance: defaultNpcConfig.appearance,
        personality: defaultNpcConfig.personality,
      });
      expect(defaultNpcConfig).toEqual({
        name: 'Jane Doe',
        appearance: 'sky-explorer-female',
        personality: 'friendly-helper',
      });
    });
    it('Returns a new object each time, so that callers can not share state', () => {
      const first = resolveNpcConfig({ name: 'First' });
      const second = resolveNpcConfig({ name: 'Second' });
      expect(first).not.toBe(second);
      expect(first.name).toBe('First');
      expect(second.name).toBe('Second');
    });
  });

  describe('parseNpcAppearance', () => {
    it.each([
      'sky-explorer-male',
      'cozy-guide-male',
      'tech-friend-male',
      'sky-explorer-female',
      'cozy-guide-female',
      'tech-friend-female',
    ])('Accepts %s', id => {
      expect(parseNpcAppearance(id)).toBe(id);
    });
    it('Ignores surrounding whitespace', () => {
      expect(parseNpcAppearance('  cozy-guide-male \n')).toBe('cozy-guide-male');
    });
    it.each([undefined, '', '   ', 'cozy-guide', 'Cozy-Guide-Male', 'toString', '__proto__'])(
      'Rejects %p',
      value => {
        expect(parseNpcAppearance(value)).toBeUndefined();
      },
    );
  });
});
