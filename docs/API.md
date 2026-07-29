# API

**Status: MVP complete, paused (July 2026).** Every endpoint below is live.
Nothing here is planned or partial.

Base URLs: `https://genre-network-backend.onrender.com` (production),
`http://localhost:8000` (local default).

## Endpoints
| Method | Path | Description |
|---|---|---|
| GET | /health | Service health check |
| GET | /genres | Returns all rows from the `genres` table in Supabase |
| GET | /bands | Returns all rows from the `bands` table in Supabase, including `genre_id` and `popularity` |
| GET | /bands/{musicbrainz_id}/dossier | Artist dossier proxied from MusicBrainz (in-memory cached, 1 req/s upstream): life-span dates, origin areas, current + former lineup with roles, discography, and streaming/store links (`spotify`, `apple_music`, `youtube`, `bandcamp`, `soundcloud`, `homepage`) where MusicBrainz has URL relations |
| GET | /bands/{musicbrainz_id}/cover | Album artwork thumbnail via Cover Art Archive, keyed off the same cached release-group lookup as the dossier. Returns `{"cover_url": string \| null}` — always `https://` (Cover Art Archive returns `http://`, which an https-hosted frontend blocks as mixed content, so it is upgraded on the way out). Null when the artist's earliest official release has no art on file, or when the lookup couldn't complete — a timeout waiting for a turn in the shared MusicBrainz queue, or a failed Cover Art Archive request. Neither failure case is cached; only a real answer is (see docs/DECISIONS.md) |
| GET | /bands/{musicbrainz_id}/romanization | Official MusicBrainz romanized/transliterated alias for a non-Latin-script artist name (e.g. 坂本龍一 → "Ryūichi Sakamoto"). Returns `{"romanized_name": string \| null}` — null when MusicBrainz has no curated `en`-locale artist-name alias, or under the same queue-timeout condition as `/cover`. The native name is always shown by the frontend; this is surfaced alongside it, never substituted |
| GET | /bands/{musicbrainz_id}/similar | Related artists computed entirely from this project's own relational data — no external recommendation API, nothing that can hallucinate a relationship. Genre proximity dominates: the score is driven by how deep the deepest genre both bands share sits in the tree (micro-genre 100, subgenre 70, top-level 30), and a shared genre is **required** — bands from an unrelated branch are excluded outright, never surfaced by era/region alone. Era, region and descriptor overlap add at most 24 combined, which is less than the smallest gap between proximity tiers, so they can only re-order within a tier. A band with no genre placement returns an empty list rather than a guess. Returns `{"results": [...]}`, each with `band_id`, `name`, `musicbrainz_id`, `genre_path`, `score`, `match_explanation`. `404` if the given mbid isn't a band in this catalog |
| POST | /discover | Natural-language music search: decomposes free text into a structured plan (genre/era/region/mood) via Claude, constrained to real database vocabulary, and executes it as a scored query. See below |
| POST | /discover/lyrics | Identifies a song/artist from a lyric fragment via the official Genius API, then cross-references into this catalog. See below |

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

### Dossier lineup semantics

`lineup[]` comes from MusicBrainz's "member of band" artist-relations,
fetched on the same request as the rest of the dossier (no extra
MusicBrainz call). Each entry:
```json
{
  "name": "Dave Davies",
  "musicbrainz_id": "65710ace-d0ea-45eb-afb7-291e6b13bee5",
  "roles": ["original"],
  "begin": "1964-02",
  "end": "1996",
  "current": false
}
```
`roles` mixes membership-status words (`original`, `additional`, `touring`)
and instrument/role words (`guitar`, `lead vocals`) — MusicBrainz doesn't
separate them, so neither does this endpoint. Current members (`current:
true`, no `end`) are sorted first, then former members by `begin` year.
Empty when MusicBrainz has no member-relation data for that artist (common
for solo artists, or bands with sparse community editing).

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
      "name_script": "latin",
      "descriptor_tags": ["raw", "aggressive"],
      "trivia": { "wikidata_qid": "Q188713", "founded_year": 1978, "founded_place": "London" },
      "popularity": 62,
      "score": 65.0,
      "match_explanation": "Matched because it's filed under UK82; active 1978–1983; based in UK; tagged raw."
    }
  ],
  "schema_status": {
    "era_ready": true,
    "region_ready": true,
    "descriptor_ready": true,
    "name_script_ready": true,
    "trivia_ready": true
  }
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
  its own matched fields, never freely generated. `trivia` is omitted/null
  when Wikidata had no clean structured fact — never invented.
- `schema_status` reports whether each enrichment column
  (`bands.active_start_year`/`region`/`descriptor_tags`/`name_script`/`trivia`)
  exists yet — see docs/DECISIONS.md for the migration-dependent limitations
  this implies (region-filtered queries return zero results until
  `region_ready` is true).
- Every call is logged to `search_log` (query text, validated plan, result
  count) — see docs/DATA_DICTIONARY.md.
- `400` if `query` is empty; `502` if the Claude call itself fails.

### POST /discover/lyrics

**Request**
```json
{ "lyric_fragment": "we don't need no education", "user_id": "uuid-or-null" }
```

**Response — artist in the catalog**
```json
{
  "query": "we don't need no education",
  "matched_song": { "title": "Another Brick in the Wall, Pt. 2", "artist_name": "Pink Floyd" },
  "catalog_match": {
    "band_id": "uuid", "name": "Pink Floyd", "musicbrainz_id": "uuid",
    "genre_path": ["Rock"], "era": { "start": 1965, "end": 2014 }, "region": "UK",
    "descriptor_tags": [], "popularity": 91, "score": 100.0,
    "match_explanation": "Identified from the lyric \"we don't need no education\" — matched to \"Another Brick in the Wall, Pt. 2\" by Pink Floyd."
  },
  "message": null
}
```

**Response — song identified, artist not in the catalog**
```json
{
  "query": "...",
  "matched_song": { "title": "...", "artist_name": "..." },
  "catalog_match": null,
  "message": "Found the song (\"...\" by ...), but this artist isn't in our catalog yet."
}
```

- Identifies the song/artist via the official Genius API (`/search`) —
  never scrapes Genius (against their Terms of Service) and never fetches,
  stores, or displays lyric text (Genius's API doesn't provide it
  regardless — see docs/DECISIONS.md). `catalog_match`, when present, has
  the same shape as a `/discover` result.
- Cross-references the returned artist name against `bands.name`
  (normalized match) — Genius exposes no MusicBrainz ID to match on
  exactly, a disclosed precision limitation (docs/DECISIONS.md).
- **Hit selection prefers the catalog.** Genius ranks partly on song
  *title*, so its top hit for a famous lyric can be an obscure song named
  after that line. This endpoint answers with the highest-ranked hit whose
  primary artist is in this catalog (so it can return a real band page),
  and only falls back to Genius's own top hit when no hit matches. When the
  top hit is already in the catalog, Genius's ranking is used unchanged.
- An unmatched fragment (`matched_song: null`) and a matched-song-but-
  uncataloged-artist (`catalog_match: null`, `matched_song` present) are
  both real, distinct, honestly-reported outcomes — never a silent failure.
- `400` if `lyric_fragment` is empty. `503` if `GENIUS_ACCESS_TOKEN` isn't
  configured. `502` if the Genius call itself fails.

## Frontend routes and the URL contract

The two surfaces read their state from the URL, which is what makes them
linkable to each other (docs/DECISIONS.md). These are a real contract, not
incidental:

| Route | Params | Meaning |
|---|---|---|
| `/discover` | — | Search. Description mode by default. |
| `/discover` | `?genre=<genre_id>` | Browse list pre-scoped to that genre and its descendants. Target of `/graph`'s "search within this genre". |
| `/graph` | — | Top-level genre cards. |
| `/graph` | `?genre=<genre_id>` | That genre's subgenre cards and the bands filed directly under it. |
| `/graph` | `?genre=<id>&band=<band_id>` | As above, with that band's card highlighted and scrolled into view. Target of `/discover`'s "view in catalog". |

An unknown or malformed `genre` id degrades to the unscoped view rather
than erroring.

Additional endpoints are documented here as they ship.
