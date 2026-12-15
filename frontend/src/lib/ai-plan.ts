// AI search, the part with no AI in it.
//
// Claude only turns a sentence into a Plan. Everything here is ordinary code:
// the plan is checked against the catalog's real vocabulary (anything invented
// is dropped and reported), then run as a scored filter over the catalog.
// Results therefore only ever contain real catalog artists, each with the
// reasons it matched.

import { z } from 'zod';
import { artists, genres, getGenre, pathTo, type Artist } from '@/lib/catalog';

export const PlanSchema = z.object({
  summary: z.string().describe('One short sentence restating what the person is looking for.'),
  genres: z.array(z.string()).describe('Genre slugs from the list, most relevant first. Empty if none fit.'),
  tags: z.array(z.string()).describe('Style tags from the list that add detail. Empty if none fit.'),
  countries: z.array(z.string()).describe('ISO 3166 two-letter country codes. Empty unless a place was asked for.'),
  active_from: z.number().int().nullable().describe('Start year of the era asked for, or null.'),
  active_to: z.number().int().nullable().describe('End year of the era asked for, or null.'),
});

export type Plan = z.infer<typeof PlanSchema>;

export type Match = { artist: Artist; score: number; reasons: string[] };

const genreSlugs = new Set(genres.map((g) => g.slug));
export const tagVocabulary = [...new Set(artists.flatMap((a) => a.tags))].sort();
const tagSet = new Set(tagVocabulary);
export const countryVocabulary = [...new Set(artists.map((a) => a.country).filter(Boolean) as string[])].sort();
const countrySet = new Set(countryVocabulary);

/** The vocabulary Claude must choose from, as compact text for the system prompt. */
export function vocabularyText(): string {
  const genreLines = genres.map((g) => `${g.slug} = ${pathTo(g).map((p) => p.name).join(' > ')}`);
  return [
    'GENRES (slug = path):',
    ...genreLines,
    '',
    'TAGS:',
    tagVocabulary.join(', '),
    '',
    'COUNTRIES:',
    countryVocabulary.join(', '),
  ].join('\n');
}

/** Keep only terms the catalog actually has. Returns the cleaned plan and what was dropped. */
export function validatePlan(plan: Plan): { plan: Plan; ignored: string[] } {
  const ignored: string[] = [];
  const keep = (values: string[], allowed: Set<string>, normalise: (v: string) => string) => {
    const kept: string[] = [];
    for (const raw of values) {
      const value = normalise(raw);
      if (allowed.has(value)) {
        if (!kept.includes(value)) kept.push(value);
      } else ignored.push(raw);
    }
    return kept;
  };
  const year = (y: number | null) => (y !== null && y >= 1000 && y <= 2100 ? y : null);
  let from = year(plan.active_from);
  let to = year(plan.active_to);
  if (from !== null && to !== null && to < from) [from, to] = [to, from];
  return {
    plan: {
      summary: plan.summary.slice(0, 300),
      genres: keep(plan.genres, genreSlugs, (v) => v.trim().toLowerCase()).slice(0, 8),
      tags: keep(plan.tags, tagSet, (v) => v.trim().toLowerCase()).slice(0, 8),
      countries: keep(plan.countries, countrySet, (v) => v.trim().toUpperCase()).slice(0, 10),
      active_from: from,
      active_to: to,
    },
    ignored,
  };
}

const GENRE_POINTS = 3;
const TAG_POINTS = 2;

/**
 * Countries and era are hard filters. Genres and tags add points; when any
 * were asked for, an artist needs at least one of them. Ties go to the
 * better-known artist.
 */
export function runPlan(plan: Plan, limit = 30): Match[] {
  const now = new Date().getFullYear();
  const wantsStyle = plan.genres.length + plan.tags.length > 0;
  const wantsEra = plan.active_from !== null || plan.active_to !== null;
  const matches: Match[] = [];

  for (const artist of artists) {
    const reasons: string[] = [];
    if (plan.countries.length) {
      if (!artist.country || !plan.countries.includes(artist.country)) continue;
      reasons.push(`from ${artist.country}`);
    }
    if (wantsEra) {
      if (!artist.from) continue;
      const start = artist.from;
      const end = artist.to ?? now;
      if (plan.active_to !== null && start > plan.active_to) continue;
      if (plan.active_from !== null && end < plan.active_from) continue;
      reasons.push(`active ${start}–${artist.to ?? 'now'}`);
    }

    let score = 0;
    for (const slug of plan.genres) {
      if (artist.genres.includes(slug)) {
        score += GENRE_POINTS;
        reasons.push(getGenre(slug)?.name ?? slug);
      }
    }
    for (const tag of plan.tags) {
      if (artist.tags.includes(tag)) {
        score += TAG_POINTS;
        reasons.push(`tagged “${tag}”`);
      }
    }
    if (wantsStyle && score === 0) continue;
    if (!wantsStyle && !wantsEra && !plan.countries.length) continue;
    matches.push({ artist, score, reasons });
  }

  // artists is already sorted best known first, and sort is stable.
  return matches.sort((a, b) => b.score - a.score).slice(0, limit);
}
