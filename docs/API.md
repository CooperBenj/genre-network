# API

## Endpoints
| Method | Path | Description |
|---|---|---|
| GET | /health | Service health check |
| GET | /genres | Returns all rows from the `genres` table in Supabase |
| GET | /bands | Returns all rows from the `bands` table in Supabase, including `genre_id` and `popularity` |
| GET | /bands/{musicbrainz_id}/dossier | Artist dossier proxied from MusicBrainz (in-memory cached, 1 req/s upstream): life-span dates, origin areas, discography, and streaming/store links (`spotify`, `apple_music`, `youtube`, `bandcamp`, `soundcloud`, `homepage`) where MusicBrainz has URL relations |
| GET | /bands/{musicbrainz_id}/cover | Album artwork thumbnail via Cover Art Archive, keyed off the same cached release-group lookup as the dossier. Returns `{"cover_url": string \| null}` — null when the artist's earliest official release has no art on file |
| POST | /discover | Natural-language music search: decomposes free text into a structured plan (genre/era/region/mood) via Claude, constrained to real database vocabulary, and executes it as a scored query. See below |

### Dossier discography semantics

Only release groups with at least one **official** release are counted —
MusicBrainz carries hundreds of bootleg recordings for major artists, and the
artist-lookup `inc=release-groups` shortcut additionally caps at 25 entries,
both of which used to inflate release counts. The endpoint browses
`/ws/2/release?artist=…&status=official` (paged, deduped by release group)
instead.

Each `release_groups[]` entry carries a `category` —
`album | ep | single | live | compilation | other` — where secondary types
outrank the primary (a "Live Album" is `live`, not `album`; `album` means
*studio* album). `release_counts` aggregates those categories for display,
e.g. `"3 STUDIO ALBUMS · 12 SINGLES · 4 COMPILATIONS"`.

### POST /discover

**Request**
```json
{ "query": "gritty early 80s UK punk", "user_id": "uuid-or-null" }
```
`user_id` is optional — passed from the client's Supabase session when
signed in, used only for `search_log` attribution; omit or send `null` when
signed out.

**Response**
```json
{
  "query": "gritty early 80s UK punk",
  "plan": {
    "genre_candidates": ["UK82", "Punk Rock", "Street Punk", "Punk", "Post-Punk"],
    "era_range": { "start_year": 1980, "end_year": 1984 },
    "region": "UK",
    "mood_descriptors": ["gritty", "raw"],
    "ambiguity_note": null
  },
  "results": [
    {
      "band_id": "uuid",
      "name": "Example Band",
      "musicbrainz_id": "uuid",
      "country": "GB",
      "genre_id": "uuid",
      "genre_path": ["Punk", "UK82"],
      "era": { "start": 1978, "end": 1983 },
      "region": "UK",
      "descriptor_tags": ["raw", "aggressive"],
      "popularity": 62,
      "score": 65.0,
      "match_explanation": "Matched because it's filed under UK82; active 1978–1983; based in UK; tagged raw."
    }
  ],
  "schema_status": { "era_ready": true, "region_ready": true, "descriptor_ready": true }
}
```

- `plan` is the *validated* plan — every genre/region/descriptor Claude
  proposed has already been checked against the real database vocabulary and
  dropped if it didn't match (docs/DECISIONS.md). This is what was actually
  executed, not the model's raw output.
- `results` is capped at 30, ranked by a transparent weighted-overlap score
  (genre and region are hard filters when specified; era and mood are soft
  ranking boosts — see `backend/main.py` `_execute_plan` for the exact
  weights and rationale). Every result's `match_explanation` is built from
  its own matched fields, never freely generated.
- `schema_status` reports whether `bands.active_start_year`, `bands.region`,
  and `bands.descriptor_tags` exist yet — see docs/DECISIONS.md for the
  current migration-dependent limitations this implies (region-filtered
  queries return zero results until `region_ready` is true).
- Every call is logged to `search_log` (query text, validated plan, result
  count) — see docs/DATA_DICTIONARY.md.
- `400` if `query` is empty; `502` if the Claude call itself fails.

Additional endpoints are documented here as they ship.
