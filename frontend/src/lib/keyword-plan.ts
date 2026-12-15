// The free backup for AI search: builds the same kind of Plan as Claude, from
// plain word matching. Used when there is no API key, the credit has run out,
// or the Claude call fails, so search keeps working either way.

import { genres } from '@/lib/catalog';
import { countryVocabulary, tagVocabulary, type Plan } from '@/lib/ai-plan';

// Words people use for places, beyond the country names themselves.
const PLACE_WORDS: Record<string, string[]> = {
  uk: ['GB'], britain: ['GB'], british: ['GB'], england: ['GB'], english: ['GB'], scottish: ['GB'],
  us: ['US'], usa: ['US'], america: ['US'], american: ['US'],
  scandinavian: ['SE', 'NO', 'DK', 'FI', 'IS'], nordic: ['SE', 'NO', 'DK', 'FI', 'IS'],
  swedish: ['SE'], norwegian: ['NO'], danish: ['DK'], finnish: ['FI'], icelandic: ['IS'],
  german: ['DE'], french: ['FR'], italian: ['IT'], spanish: ['ES'], irish: ['IE'], dutch: ['NL'],
  canadian: ['CA'], australian: ['AU'], jamaican: ['JM'], brazilian: ['BR'], mexican: ['MX'],
  japanese: ['JP'], korean: ['KR'], nigerian: ['NG'], cuban: ['CU'],
};

const regionNames = new Intl.DisplayNames(['en'], { type: 'region' });
const countryNames = countryVocabulary.map((code) => [(regionNames.of(code) ?? '').toLowerCase(), code] as const);

const fold = (text: string) =>
  text
    .normalize('NFKD')
    .replace(/\p{M}/gu, '')
    .toLowerCase();

/** Finds `phrase` as whole words in `text`. */
const has = (text: string, phrase: string) =>
  phrase.length > 1 && new RegExp(`(^|[^a-z0-9])${phrase.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}([^a-z0-9]|$)`).test(text);

/** "early 80s" -> 1980-1984, "1990s" -> 1990-1999, "1977" -> 1977-1977. */
function years(text: string): [number | null, number | null] {
  const decade = text.match(/\b(early|mid|late)?[\s-]*(?:(19|20)?(\d)0)'?s\b/);
  if (decade) {
    const century = decade[2] ? Number(decade[2]) * 100 : Number(decade[3]) >= 3 ? 1900 : 2000;
    const start = century + Number(decade[3]) * 10;
    if (decade[1] === 'early') return [start, start + 4];
    if (decade[1] === 'mid') return [start + 3, start + 7];
    if (decade[1] === 'late') return [start + 5, start + 9];
    return [start, start + 9];
  }
  const year = text.match(/\b(19[0-9]{2}|20[0-2][0-9])\b/);
  return year ? [Number(year[1]), Number(year[1])] : [null, null];
}

export function keywordPlan(query: string): Plan {
  let text = fold(query);

  // Longest names first, and remove each match, so "uk garage" is a genre and not the UK.
  const matchedGenres: string[] = [];
  for (const g of [...genres].sort((a, b) => b.name.length - a.name.length)) {
    const name = fold(g.name);
    if (has(text, name)) {
      matchedGenres.push(g.slug);
      text = text.replace(name, ' ');
    }
  }
  const matchedTags = [...tagVocabulary]
    .sort((a, b) => b.length - a.length)
    .filter((tag) => has(text, tag) && !matchedGenres.some((slug) => slug === tag.replace(/[^a-z0-9]+/g, '-')));

  const countries = new Set<string>();
  for (const [word, codes] of Object.entries(PLACE_WORDS)) if (has(text, word)) codes.forEach((c) => countries.add(c));
  for (const [name, code] of countryNames) if (name && has(text, name)) countries.add(code);

  const [from, to] = years(text);
  return {
    summary: 'Matched by keywords: genres, tags, places and decades found in your words.',
    genres: matchedGenres,
    tags: matchedTags.slice(0, 8),
    countries: [...countries],
    active_from: from,
    active_to: to,
  };
}
