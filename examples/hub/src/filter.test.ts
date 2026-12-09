import { describe, expect, it } from 'vitest';

import { bestMatch, filterWords, matchesFilter } from './filter';

const asteroids = { id: 'asteroids', modules: ['collision', 'particles'], title: 'Asteroids' };
const jetpack = { id: 'jetpack', modules: [], title: 'Jetpack Joyride' };
const pacman = { id: 'pacman', modules: [], title: 'Pac-Man' };

describe('filterWords', () => {
  it('lowercases and splits on any whitespace', () => {
    expect(filterWords('  Space   COLLISION ')).toEqual(['space', 'collision']);
  });

  it('returns no words for a blank query', () => {
    expect(filterWords('   ')).toEqual([]);
  });
});

describe('matchesFilter', () => {
  it('matches everything when there are no words', () => {
    expect(matchesFilter(asteroids, [])).toBe(true);
  });

  it('matches by title, directory name or module', () => {
    expect(matchesFilter(asteroids, filterWords('Aster'))).toBe(true);
    expect(matchesFilter(pacman, filterWords('pacman'))).toBe(true);
    expect(matchesFilter(asteroids, filterWords('particles'))).toBe(true);
  });

  it('needs every word to match', () => {
    expect(matchesFilter(asteroids, filterWords('asteroids collision'))).toBe(true);
    expect(matchesFilter(asteroids, filterWords('asteroids audio'))).toBe(false);
  });

  it('does not search the summary', () => {
    const withSummary = { ...asteroids, summary: 'rock splitting' };
    expect(matchesFilter(withSummary, ['rock'])).toBe(false);
  });
});

describe('bestMatch', () => {
  it('prefers a title that starts with the query over an earlier substring match', () => {
    expect(bestMatch([jetpack, pacman], filterWords('pac'))).toBe(pacman);
  });

  it('falls back to the first match in catalogue order', () => {
    expect(bestMatch([asteroids, jetpack], filterWords('collision'))).toBe(asteroids);
  });

  it('returns undefined when nothing matches', () => {
    expect(bestMatch([asteroids], filterWords('zzz'))).toBeUndefined();
  });
});
