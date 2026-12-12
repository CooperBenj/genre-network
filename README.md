# Genre Network

A personal music discovery tool. Pick a genre, drill down into the styles
inside it, save artists, mark what you've listened to, and see how much of the
tree you've explored.

4,058 artists from MusicBrainz, arranged in a three-level genre tree.

**Stack:** Next.js 16, React 19, Tailwind 4, Supabase (auth and Postgres with
row-level security), deployed on Vercel.

## Setup

1. Create a Supabase project and run `supabase/schema.sql` in its SQL editor.
2. In Supabase, under Authentication, turn **Confirm email** off (the built-in
   mail service is heavily rate limited) and set the Site URL to the deployed
   address.
3. Set `NEXT_PUBLIC_SUPABASE_URL` and `NEXT_PUBLIC_SUPABASE_KEY` (see
   `frontend/.env.example`) in Vercel and in `frontend/.env.local`.
4. `cd frontend && npm install && npm run dev`

`/api/keepalive` reports whether the database is reachable.

## Catalog

The catalog is a static file, so browsing needs no database. Edit
`data/catalog/tree.txt` and run `python3 data/catalog/build_catalog.py` to
rebuild `frontend/src/data/catalog.json`. The script reads a local, uncommitted
MusicBrainz cache in `data/cleaning/.mb_cache/`.

## Older code

`backend/`, the rest of `data/`, and `docs/` belong to the earlier version and
are not used by the current app.
