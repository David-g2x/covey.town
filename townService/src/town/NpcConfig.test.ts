import { NpcConfig } from '../types/CoveyTownSocket';
import { defaultNpcConfig, resolveNpcConfig } from './NpcConfig';

describe('NpcConfig', () => {
  describe('defaultNpcConfig', () => {
    it('Matches the defaults in the design: Jane Doe, sky-explorer-female, friendly-helper', () => {
      expect(defaultNpcConfig).toEqual({
        name: 'Jane Doe',
        appearance: 'sky-explorer-female',
        personality: 'friendly-helper',
      });
    });
    it('Has no domainContext', () => {
      expect(defaultNpcConfig.domainContext).toBeUndefined();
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
        domainContext: 'Knows the library hours',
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
    it.each(['name', 'appearance', 'personality', 'domainContext'] as const)(
      'Falls back to the base when %s is explicitly undefined',
      field => {
        expect(resolveNpcConfig({ [field]: undefined })).toEqual(defaultNpcConfig);
      },
    );
    it('Keeps a domainContext that is only in the base', () => {
      const base: NpcConfig = { ...defaultNpcConfig, domainContext: 'Kept' };
      expect(resolveNpcConfig({ name: 'Renamed' }, base)).toEqual({
        name: 'Renamed',
        appearance: base.appearance,
        personality: base.personality,
        domainContext: 'Kept',
      });
    });
    it('Merges over the given base rather than the defaults', () => {
      const base: NpcConfig = {
        name: 'Current',
        appearance: 'cozy-guide-male',
        personality: 'witty-sidekick',
        domainContext: 'Current context',
      };
      expect(resolveNpcConfig({ personality: 'curious-explorer' }, base)).toEqual({
        name: 'Current',
        appearance: 'cozy-guide-male',
        personality: 'curious-explorer',
        domainContext: 'Current context',
      });
    });
    it('Does not modify the defaults or the base that was passed in', () => {
      const base: NpcConfig = { ...defaultNpcConfig, name: 'Base' };
      resolveNpcConfig({ name: 'Other', domainContext: 'Added' }, base);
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
});
