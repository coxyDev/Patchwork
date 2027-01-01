import { describe, expect, it } from 'vitest';
import { MODULE_TYPES } from '@patchwork/shared';
import { matchesQuery, searchModules } from './palette';

describe('palette search', () => {
  it('shows everything for an empty query', () => {
    expect(searchModules('')).toEqual([...MODULE_TYPES]);
    expect(searchModules('   ')).toEqual([...MODULE_TYPES]);
  });

  it('finds modules by name, ignoring case', () => {
    expect(searchModules('WAVEFOLD')).toContain('fold');
    expect(searchModules('euclid')[0]).toBe('euclid');
  });

  it('finds modules by what they do, not just their name', () => {
    expect(searchModules('random')).toEqual(expect.arrayContaining(['wander', 'bernoulli', 'samplehold']));
    expect(matchesQuery('chaos', 'lorenz')).toBe(true);
  });

  it('needs every word to match', () => {
    expect(matchesQuery('kick', 'kick drum')).toBe(true);
    expect(matchesQuery('kick', 'kick banana')).toBe(false);
  });

  it('ranks a name match above a description-only match', () => {
    const hits = searchModules('delay');
    expect(hits[0]).toBe('delay');
  });

  it('returns nothing for gibberish', () => {
    expect(searchModules('zzzqqq')).toEqual([]);
  });
});
