# Architecture

December 2026.

```
Batch, by hand: the catalog
  MusicBrainz API -> extract -> raw JSON -> transform -> quality gates -> catalog.json (committed)
                                 │                           └-> last_run.json
                                 └-> load_artists -> warehouse raw.mb_artist

Batch, daily on GitHub Actions: releases
  MusicBrainz search + browse -> ingest_releases -> warehouse raw.mb_release_group
                                        └-> ops: runs, watermarks, checks, rotation state

Online
  browser -> Next.js on Vercel (pages rendered from catalog.json)
  browser -> Supabase (auth, saved artists, visited genres)
  browser -> /api/ai-search -> Claude (plan only) -> plain filter over catalog.json
                            -> Supabase (history, daily limit)
```

## Catalog pipeline

`data/pipeline/run.py` runs four steps, Python standard library only.

1. **Extract.** `artist_ids.txt` lists 4,058 MusicBrainz artists. Any not yet in `data/raw/musicbrainz/` is downloaded at one request a second. Raw responses are kept untouched, so later steps can rerun without the network.
2. **Transform.** `tree.txt` defines the genres by hand; each genre lists the MusicBrainz tags that count toward it. An artist is placed under a top-level genre when that branch holds at least 30% of the votes of the artist's strongest branch. Narrower genres need 25%, and their parent. An artist can sit in several places, because artists do. Records that cannot be used are quarantined with a reason, not dropped silently.
3. **Check.** Eight quality gates: unique ids, every genre and parent exists, subgenre implies parent, plausible years, two-letter countries, a minimum artist count, and at least 90% of artists placed. Any failure stops the load.
4. **Load.** Writes `frontend/src/data/catalog.json`. Every run writes `data/pipeline/last_run.json`, pass or fail.

The output is committed. Only server code imports it, so browsers never download the whole thing.

## Warehouse

Postgres in the same Supabase project, in schemas the public API does not expose. Tables are created by numbered files in `data/warehouse/migrations/`, applied once each by `migrate.py`.

- `raw`: source records exactly as received, append-only. A record is stored again only when its content changed, judged by a hash of the fields that matter, so reruns add nothing and every past version is kept.
- `ops`: the pipeline's own records. Each run with its metrics and error, the incremental watermark, check results, and when each artist was last read in full.

## Release ingestion

`ingest_releases.py`, daily at 09:17 UTC from `.github/workflows/pipeline.yml`. Two passes:

1. **Incremental.** Searches MusicBrainz for albums, EPs and singles by catalog artists, 80 artists per query, dated from the last watermark minus 14 days (entries are often added late) to 60 days ahead (announced releases). About 50 requests, saved batch by batch so a run that dies halfway keeps its work. The watermark only moves when every batch is in and the checks pass.
2. **Reconcile.** Reads the complete release list of the artists checked longest ago, until a request budget runs out. This catches anything the date window cannot see, and on a new database it is the backfill.

MusicBrainz allows about one request a second and often answers "busy". Busy spells usually clear within seconds, so the client paces every request and retries with short waits (2 to 15 seconds) for up to five minutes. A search batch that still fails is skipped and tried once more at the end; if it is still missing, the run carries on with reconcile and then fails, so the watermark stays put and the alert goes out. The job stops itself after 90 minutes, before GitHub's 120-minute limit. Search returns at most 500 results per query; a batch over that is split in half until it fits.

What to do when something breaks is in the [Runbook](RUNBOOK.md).

## Site

- Server rendered: genre pages, artist pages, name search, the Ask AI page shell.
- Client side: auth state, save button, visit tracking, profile, the Ask AI form.
- Similar artists: most shared genres, ties broken by rank, top eight. No model involved.

## AI search

`/api/ai-search` is the only server endpoint that does real work.

1. Checks the Supabase session token and a limit of 20 searches per user per day, counted from `ai_searches`.
2. Sends the sentence to Claude Haiku 5.5, the cheapest current model, with the catalog's genre slugs, tags and country codes in the system prompt, which is cached. Structured output forces the reply into a fixed plan shape: genres, tags, countries, year range, one-line summary.
3. `lib/ai-plan.ts` drops anything in the plan the catalog does not have, then runs it as a scored filter: countries and years filter, genres score 3, tags score 2. The page shows the plan and each artist's reasons.
4. Saves the question and plan to `ai_searches`, which the profile lists.

If there is no API key, the credit has run out, or Claude errors or declines, `lib/keyword-plan.ts` builds the same kind of plan by matching genre names, tags, place words and decades, and the page says which one answered.

Neither writes the result list, so nothing can invent an artist.

## Accounts

The browser talks to Supabase directly with the public key. That key is meant to be public. Row level security limits each user to their own rows. The AI route uses the same key plus the user's token, so the same rules apply to it.

## Keeping it up

Free Supabase projects pause when idle. A Vercel cron calls `/api/keepalive` daily, which runs a trivial query.

If Supabase is down, browsing still works. Accounts and AI search do not. If the Anthropic key is missing or out of credit, search uses keyword matching and everything else works.
