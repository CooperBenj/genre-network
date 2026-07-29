# Architecture: Genre Network

**Status: MVP complete, paused (July 2026).** This describes the system as
it actually runs. Technologies that were considered and never built are not
listed here at all — see docs/DECISIONS.md if you want the reasoning behind
what was rejected.

## Stack

- **Backend**: Python 3.12, FastAPI, a single `backend/main.py`. No ORM, no
  service layer, no framework beyond FastAPI/Starlette.
- **Database**: PostgreSQL via Supabase. Genre and band relationships are
  plain adjacency columns (`genres.parent_genre_id`, `bands.genre_id`).
- **Frontend**: Next.js 16 (App Router), React 19, Tailwind CSS 4.
- **Auth**: Supabase GoTrue, email/password. Route protection lives in
  `frontend/src/proxy.ts`.
- **Row Level Security** is enabled on every public table. User-owned tables
  are scoped to `auth.uid()`; the catalog tables (`genres`, `bands`) are
  world-readable and writable by nobody through PostgREST.
- **Hosting**: Vercel (frontend, `develop` = preview, `main` = production),
  Render (backend, from `main`), Supabase (database + auth).
- **Linting**: ESLint (frontend), Ruff + Black (backend), enforced in CI.

The backend must run with `SUPABASE_SERVICE_ROLE_KEY`. Because RLS is on
across the board, an anon key makes backend writes — notably the
`search_log` insert — fail with PostgREST `42501`, silently.

## Interfaces

- **`/discover`** — natural-language search plus lyric search. A free-text
  query is decomposed by the AI into a structured genre/era/region/mood
  plan, validated against live database vocabulary, then executed as a
  scored relational query. Lyric mode identifies a song and artist through
  the official Genius API and cross-references the artist into the catalog.
- **`/graph`** — card browsing of the genre tree, top-level genres down to
  the bands filed under each. Nothing gated. The viewed genre lives in the
  URL (`/graph?genre=<id>`, optionally `&band=<id>` to highlight one).
- **`/login`**, **`/auth/callback`** — auth. `/` redirects to `/discover`
  when signed in.

The two surfaces link into each other in both directions and share their
components, so a band cannot look or behave differently depending on how it
was reached:

- `frontend/src/components/band-card.tsx` — the single band card
- `frontend/src/components/band-detail.tsx` — the detail overlay, opened
  in place from either surface without a page navigation
- `frontend/src/lib/discover.ts`'s `bandToResult()` — adapts a `bands` row
  into the card's shape
- Backend: `/bands/{mbid}/dossier`, `/cover`, `/romanization`, `/similar`

## Data sources

- **MusicBrainz** — the primary source: artists, genre tags, life-span,
  lineup (member relations), discography, and romanization aliases. Proxied
  live through the backend with an in-memory cache and a 1 req/sec limit.
- **Cover Art Archive** — album artwork, keyed off MusicBrainz
  release-group IDs.
- **Wikidata** — sourced band facts (founding year/place, awards), matched
  by MusicBrainz artist ID (property `P434`, exact). The enrichment script
  works but has not been run against the live database, so this column is
  currently empty.
- **Genius** — official API only, for song/artist identification from a
  lyric fragment. Never returns or stores lyric text.

## AI usage

Two places, both narrow:

- **the AI as `/discover`'s query planner.** It decomposes free text into a
  structured plan constrained to real database vocabulary. Every proposed
  value is re-validated in code before it can affect a query, and results
  trace to matched columns rather than to model output. The AI never
  describes a band and never ranks results.
- **the AI for one-time enrichment**, run offline rather than in the
  request path: genre-taxonomy generation (`data/ingestion/seed_genre_tree.py`)
  and closed-vocabulary descriptor tagging
  (`data/cleaning/enrich_descriptor_tags.py`, where the band's name is
  withheld from the model so it cannot draw on outside knowledge).

Related artists are computed in plain Python from our own genre tree — no
model, no external recommendation API.

## Repo structure

```
genre-network/
├── frontend/          Next.js app — /discover, /graph, /login, /auth/callback
├── frontend-overlay/  separate, minimal, unrelated tracked skeleton (see the project notes)
├── backend/           FastAPI app (single main.py) + pytest suite
├── data/
│   ├── ingestion/     MusicBrainz pulls, genre-tree and band seeding, popularity backfill
│   ├── cleaning/      genre reconciliation and confidence scoring, era/region/name-script
│   │                  derivation, descriptor tags, Wikidata trivia. All report-then-apply,
│   │                  idempotent, resumable-cache
│   ├── migrations/    versioned SQL, applied by hand
│   ├── embeddings/    README only — no code, not in use
│   └── analytics/     README only — no code, not in use
├── docs/
└── .github/workflows/ CI: frontend (lint+build), backend (ruff+black+pytest)
```

Migrations are a manual paste into the Supabase SQL editor —
supabase-py/PostgREST has no DDL support. Scripts detect a missing
column or table and refuse cleanly rather than half-writing.

## Git strategy

- `develop` is the working branch — commit and push directly, no PR
  ceremony.
- `main` is production. Never merge into it without explicit human
  instruction, every time.
- Vercel deploys `develop` as preview and `main` as production; Render
  deploys the backend from `main`.
