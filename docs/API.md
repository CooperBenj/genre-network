# API

## Endpoints
| Method | Path | Description |
|---|---|---|
| GET | /health | Service health check |
| GET | /genres | Returns all rows from the `genres` table in Supabase |
| GET | /bands | Returns all rows from the `bands` table in Supabase, including `genre_id` and `popularity` |
| GET | /bands/{musicbrainz_id}/dossier | Artist dossier proxied from MusicBrainz (in-memory cached, 1 req/s upstream): life-span dates, origin areas, release-group discography, and streaming/store links (`spotify`, `apple_music`, `youtube`, `bandcamp`, `soundcloud`, `homepage`) where MusicBrainz has URL relations |

Additional endpoints are documented here as they ship.
