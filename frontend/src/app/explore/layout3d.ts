// Spatial layout for the 3D explore view.
//
// Top-level genres sit at hand-authored positions that encode cultural
// proximity: the Black-American lineage (Blues -> Jazz/Soul/R&B/Funk ->
// Hip-Hop) flows along one side, the rock family (Rock/Metal/Punk/
// Alternative/Indie) clusters opposite, electronic music (Electronic/
// Ambient) sits near Pop and Hip-Hop's dance edge, roots music
// (Country/Folk) near Blues and Rock's origins, and the diaspora styles
// (Reggae/Latin/World) bridge toward Jazz and Funk.
//
// Subgenres ring their parent (fog-of-war reveals them on approach);
// micro-genres ring the subgenre; band artifacts scatter around whichever
// genre they belong to.

import type { Band, Genre } from '@/lib/catalog';
import ringOrderJson from './ring-order.json';

// Affinity-informed sibling order per parent (data/cleaning/genre_affinity.py
// emits this from MusicBrainz tag-vote co-occurrence). Parents not listed
// keep database order.
const RING_ORDER = ringOrderJson as Record<string, string[]>;

export type Vec3 = [number, number, number];

export const MARKER_Y = 1.8;
// Spread applied to the hand-authored cultural map: rings below widened, so
// families need more room or their clusters interpenetrate.
const CULTURAL_SPREAD = 1.6;
const FALLBACK_RING_RADIUS = 210;
// Ring radii are floors — rings grow with child count so neighbours keep at
// least the given arc length between them instead of packing shoulder to
// shoulder on a fixed circle.
const SUBGENRE_RING_RADIUS = 32;
const SUBGENRE_MIN_ARC = 24;
const MICROGENRE_RING_RADIUS = 14;
const MICROGENRE_MIN_ARC = 8;
const BAND_SCATTER_MIN = 7;
const BAND_SCATTER_SPAN = 14;

/** Ring radius that guarantees `minArc` spacing between `count` children. */
function ringRadius(base: number, count: number, minArc: number): number {
  return Math.max(base, (count * minArc) / (2 * Math.PI));
}

// [x, z] per seed genre; ~250m playfield. Related genres are neighbours.
const CULTURAL_XZ: Record<string, [number, number]> = {
  // rock family (north-west)
  Rock: [-70, -40],
  Metal: [-110, -60],
  Punk: [-90, -5],
  Alternative: [-45, -70],
  Indie: [-30, -35],
  // pop straddles rock and R&B/electronic (north)
  Pop: [10, -75],
  // electronic (north-east)
  Electronic: [70, -60],
  Ambient: [105, -40],
  // Black-American lineage (east through south-east)
  'Hip-Hop': [60, -5],
  'R&B': [45, 30],
  Funk: [80, 40],
  Soul: [55, 60],
  Blues: [20, 75],
  Jazz: [-10, 95],
  // roots (south-west)
  Country: [-60, 55],
  Folk: [-85, 30],
  // diaspora bridge (far east)
  Reggae: [110, 10],
  Latin: [115, 60],
  World: [90, 90],
  // art-music outlier (far south)
  Classical: [-45, 105],
};

export function levelOf(genre: Genre, byId: Map<string, Genre>): number {
  let level = 1;
  let current = genre;
  while (current.parent_genre_id) {
    const parent = byId.get(current.parent_genre_id);
    if (!parent || level >= 3) break;
    current = parent;
    level += 1;
  }
  return level;
}

function hashString(str: string): number {
  let hash = 0;
  for (let i = 0; i < str.length; i++) {
    hash = (hash * 31 + str.charCodeAt(i)) | 0;
  }
  return Math.abs(hash);
}

/**
 * Deterministic position for every genre in the tree, keyed by genre id.
 * Children are placed on a ring around their parent, offset by a per-parent
 * hash angle so adjacent families don't align their rings.
 */
export function computeGenreLayout(genres: Genre[]): Map<string, Vec3> {
  const positions = new Map<string, Vec3>();

  const topLevel = genres.filter((g) => !g.parent_genre_id);
  const unplaced = topLevel.filter((g) => !CULTURAL_XZ[g.name]);
  topLevel.forEach((genre) => {
    const known = CULTURAL_XZ[genre.name];
    if (known) {
      positions.set(genre.id, [known[0] * CULTURAL_SPREAD, MARKER_Y, known[1] * CULTURAL_SPREAD]);
    } else {
      // Unknown top-level genres go on an outer ring so they stay reachable.
      const i = unplaced.indexOf(genre);
      const angle = (i / Math.max(unplaced.length, 1)) * Math.PI * 2;
      positions.set(genre.id, [
        Math.cos(angle) * FALLBACK_RING_RADIUS,
        MARKER_Y,
        Math.sin(angle) * FALLBACK_RING_RADIUS,
      ]);
    }
  });

  const childrenOf = (parentId: string) => {
    const kids = genres.filter((g) => g.parent_genre_id === parentId);
    const order = RING_ORDER[parentId];
    if (!order) return kids;
    // Affinity-ordered ids first (culturally close siblings become ring
    // neighbours); ids the emitted order doesn't know keep database order.
    const rank = new Map(order.map((id, i) => [id, i]));
    return kids
      .map((kid, i) => ({ kid, key: rank.has(kid.id) ? rank.get(kid.id)! : order.length + i }))
      .sort((a, b) => a.key - b.key)
      .map((entry) => entry.kid);
  };

  function placeChildren(parent: Genre, base: number, minArc: number, y: number) {
    const parentPos = positions.get(parent.id);
    if (!parentPos) return;
    const children = childrenOf(parent.id);
    const radius = ringRadius(base, children.length, minArc);
    const baseAngle = (hashString(parent.id) % 360) * (Math.PI / 180);
    children.forEach((child, i) => {
      const angle = baseAngle + (i / Math.max(children.length, 1)) * Math.PI * 2;
      positions.set(child.id, [
        parentPos[0] + Math.cos(angle) * radius,
        y,
        parentPos[2] + Math.sin(angle) * radius,
      ]);
      placeChildren(child, MICROGENRE_RING_RADIUS, MICROGENRE_MIN_ARC, MARKER_Y * 0.8);
    });
  }

  topLevel.forEach((genre) => placeChildren(genre, SUBGENRE_RING_RADIUS, SUBGENRE_MIN_ARC, MARKER_Y));
  return positions;
}

/** Deterministic scatter position for a band around its genre's marker. */
export function bandPosition(band: Band, genrePos: Vec3): Vec3 {
  const hash = hashString(band.id);
  const angle = (hash % 3600) / 3600 * Math.PI * 2;
  const radius = BAND_SCATTER_MIN + ((hash >> 8) % 1000) / 1000 * BAND_SCATTER_SPAN;
  return [genrePos[0] + Math.cos(angle) * radius, 0.9, genrePos[2] + Math.sin(angle) * radius];
}

/** Stable hue per genre name for marker colors. */
export function genreColor(name: string): string {
  const hue = hashString(name) % 360;
  return `hsl(${hue}, 70%, 55%)`;
}

/** Band artifact color by popularity tier (mirrors the /graph tier palette). */
export function bandColor(popularity: number | null): string {
  if (popularity === null) return '#5d708c';
  if (popularity >= 75) return '#e8e0cf';
  if (popularity >= 50) return '#d8b36a';
  return '#c96f4a';
}
