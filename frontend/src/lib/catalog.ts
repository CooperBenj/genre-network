// The whole catalog is a static file built by data/catalog/build_catalog.py.
// Import this from server components only, so it never ships to the browser.

import data from '@/data/catalog.json';

export type Genre = { slug: string; name: string; parent: string | null };

export type Artist = {
  id: string;
  name: string;
  country: string | null;
  type: string | null;
  from: number | null;
  to: number | null;
  rank: number;
  tags: string[];
  genres: string[];
};

export const genres = data.genres as Genre[];
/** Already sorted, best known first. */
export const artists = data.artists as Artist[];

const genreBySlug = new Map(genres.map((g) => [g.slug, g]));
const artistById = new Map(artists.map((a) => [a.id, a]));

export const getGenre = (slug: string) => genreBySlug.get(slug);
export const getArtist = (id: string) => artistById.get(id);
export const childrenOf = (slug: string | null) => genres.filter((g) => g.parent === slug);
export const artistsIn = (slug: string) => artists.filter((a) => a.genres.includes(slug));

/** Top-level genre first, ending with the genre itself. */
export function pathTo(genre: Genre): Genre[] {
  const parent = genre.parent ? getGenre(genre.parent) : undefined;
  return parent ? [...pathTo(parent), genre] : [genre];
}

const regions = new Intl.DisplayNames(['en'], { type: 'region' });
const NOT_COUNTRIES: Record<string, string> = { XW: 'Worldwide', XE: 'Europe', SU: 'Soviet Union' };

export function describe(artist: Artist): string {
  const code = artist.country;
  const place = code ? (NOT_COUNTRIES[code] ?? regions.of(code)) : null;
  const years = artist.from ? `${artist.from}–${artist.to ?? ''}` : null;
  return [place, years].filter(Boolean).join(' · ');
}

const fold = (text: string) =>
  text
    .normalize('NFKD')
    .replace(/\p{M}/gu, '')
    .toLowerCase();

export function search(query: string) {
  const q = fold(query.trim());
  if (q.length < 2) return { genres: [], artists: [] };
  return {
    genres: genres.filter((g) => fold(g.name).includes(q)).slice(0, 30),
    artists: artists.filter((a) => fold(a.name).includes(q)).slice(0, 60),
  };
}
