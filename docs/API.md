# API

## Endpoints
| Method | Path | Description |
|---|---|---|
| GET | /health | Service health check |
| GET | /genres | Returns all rows from the `genres` table in Supabase |
| GET | /bands | Returns all rows from the `bands` table in Supabase, including `genre_id` and `popularity` |
| GET | /bands/{musicbrainz_id}/dossier | Artist dossier proxied from MusicBrainz (in-memory cached, 1 req/s upstream): life-span dates, origin areas, discography, and streaming/store links (`spotify`, `apple_music`, `youtube`, `bandcamp`, `soundcloud`, `homepage`) where MusicBrainz has URL relations |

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

Additional endpoints are documented here as they ship.
