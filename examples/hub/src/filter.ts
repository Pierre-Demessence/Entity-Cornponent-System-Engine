import type { ExampleEntry } from '../../manifest';

/** Normalise what the reader typed into the words every match must contain. */
export function filterWords(query: string): string[] {
  return query.trim().toLowerCase().split(/\s+/).filter(word => word !== '');
}

/** Whether an example matches every word, by title, directory name or module used. */
export function matchesFilter(entry: Pick<ExampleEntry, 'id' | 'modules' | 'title'>, words: readonly string[]): boolean {
  const haystack = [entry.title, entry.id, ...entry.modules].join(' ').toLowerCase();
  return words.every(word => haystack.includes(word));
}

type FilterEntry = Pick<ExampleEntry, 'id' | 'modules' | 'title'>;

/** The match to open on Enter: a title starting with the query beats one that only contains it. */
export function bestMatch<T extends FilterEntry>(entries: readonly T[], words: readonly string[]): T | undefined {
  const matches = entries.filter(entry => matchesFilter(entry, words));
  const prefix = words.join(' ');
  return matches.find(entry => entry.title.toLowerCase().startsWith(prefix)) ?? matches[0];
}
