# Data

## catalog.json

Generated. Do not edit.

`genres`: `slug`, `name`, `parent` (null at the top).

`artists`:

| Field | Meaning |
|---|---|
| id | MusicBrainz ID |
| name | Artist name |
| country | ISO code, may be null |
| type | Person, Group and so on |
| from, to | Active years, may be null |
| rank | Total tag votes |
| tags | Up to six recognised tags |
| genres | Slugs the artist is listed under |

## Database

Defined in `supabase/schema.sql`. Row level security on both tables.

`saved_artists`: `id`, `user_id`, `artist_id` (null if typed by hand), `name`, `listened`, `created_at`. One row per user and catalog artist.

`visited_genres`: `user_id`, `genre_slug`, `visited_at`. One row per user and genre.

Deleting a user deletes their rows.

A project carried over from July also holds the old tables. Nothing here reads them.
