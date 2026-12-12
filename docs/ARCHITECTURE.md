# Architecture

December 2026.

```
MusicBrainz cache (local) -> build_catalog.py -> catalog.json -> Next.js on Vercel
                                                        browser -> Supabase (auth, saved items)
```

## Catalog

`data/catalog/tree.txt` defines the genres by hand. Each genre lists the MusicBrainz tags that count toward it.

`build_catalog.py` places an artist in a top-level genre when that branch holds at least 30% of the votes of the artist's strongest branch. Narrower genres need 25%, and their parent. An artist can sit in several places, because artists do.

The output is committed. Only server code imports it, so browsers never download the whole thing.

## Site

- Server rendered: genre pages, artist pages, search.
- Client side: auth state, save button, visit tracking, profile.
- Similar artists: most shared genres, ties broken by rank, top eight. No model involved.

## Accounts

The browser talks to Supabase directly with the public key. That key is meant to be public. Row level security limits each user to their own rows.

## Keeping it up

Free Supabase projects pause when idle. A Vercel cron calls `/api/keepalive` daily, which runs a trivial query.

If Supabase is down, browsing still works. Accounts do not.

## Not in use

`backend/`, `data/ingestion/`, `data/cleaning/` and `data/migrations/` belong to the July 2026 version. CI still lints and tests the backend. The catalog builder does read the cache under `data/cleaning/.mb_cache/`, which is not in git.
