import { describe, expect, it } from 'vitest';

import { bestMatch, filterWords, matchesFilter, moduleQuery } from './filter';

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

  it('matches a module query by exact module name only', () => {
    const platformer3d = { id: 'platformer-3d', modules: ['collision-3d'], title: '3D Platformer' };
    expect(matchesFilter(asteroids, filterWords(moduleQuery('collision')))).toBe(true);
    expect(matchesFilter(platformer3d, filterWords(moduleQuery('collision')))).toBe(false);
    expect(matchesFilter(platformer3d, filterWords(moduleQuery('collision-3d')))).toBe(true);
  });

  it('reads a module query typed in any case', () => {
    expect(matchesFilter(asteroids, filterWords('Module:Collision'))).toBe(true);
  });

  it('matches nothing for a module query with no name', () => {
    expect(matchesFilter(asteroids, filterWords('module:'))).toBe(false);
  });

  it('combines a module query with plain words', () => {
    expect(matchesFilter(asteroids, filterWords('module:collision aster'))).toBe(true);
    expect(matchesFilter(asteroids, filterWords('module:collision pong'))).toBe(false);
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

  it('opens the first example using the module for a module query', () => {
    expect(bestMatch([jetpack, asteroids], filterWords(moduleQuery('particles')))).toBe(asteroids);
  });

  it('returns undefined when nothing matches', () => {
    expect(bestMatch([asteroids], filterWords('zzz'))).toBeUndefined();
  });
});
