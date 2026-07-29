# Architecture: Genre Network

## Stack (as actually built — see DECISIONS.md for why several originally-planned
pieces below were deferred or dropped)
- Backend: Python, FastAPI, a single `backend/main.py` (no framework beyond FastAPI/Starlette)
- Database: PostgreSQL via Supabase; genre/band relationships are adjacency tables (`genres.parent_genre_id`, `bands.genre_id`), not a graph database or pgvector — see DECISIONS.md's "Postgres-modeled graph, not Neo4j"
- Frontend: Next.js 16 (App Router), React 19, Tailwind CSS 4
- Auth / DB hosting: Supabase (Postgres + GoTrue auth + PostgREST, Row Level Security on **every** public table — user-owned tables are scoped to `auth.uid()`, and the public catalog tables are read-only to the anon key; see `data/migrations/0004_public_table_rls.sql`)
- **The backend must run with the service-role key** (`SUPABASE_SERVICE_ROLE_KEY`). Since RLS landed on the public tables, an anon key makes every backend write — notably the `search_log` insert — fail with PostgREST error `42501`. `backend/main.py`'s `get_supabase()` prefers the service-role key and falls back to `SUPABASE_KEY`; that fallback exists so old deployments boot, not because an anon key is workable.
- Frontend hosting: Vercel. Backend hosting: Render (https://genre-network-backend.onrender.com)
- Linting: ESLint (frontend), Ruff + Black (backend), enforced in CI
- No Redis, no containerization, no custom graph database — deliberately deferred; revisit only if a specific need materializes (see DECISIONS.md)

## Interfaces
- **`/discover` (primary, July 2026).** Natural-language music search — the
  front door. A free-text query decomposes into a structured, validated plan
  (genre/era/region/mood) via the AI, executed as a real scored query against
  relational data. Also hosts lyric-based search (`POST /discover/lyrics`,
  via the official Genius API) as an alternate search mode. See DECISIONS.md
  for the full query-planner architecture and its "LLM decomposes, code
  executes" core principle.
- **`/graph` (catalog browsing).** Plain card browsing of the genre tree:
  top-level genres as cards, click for subgenres, click down to the bands
  inside. No gating — every genre that exists is browsable immediately. The
  viewed genre lives in the URL (`/graph?genre=<id>`, optionally
  `&band=<id>` to highlight one), so every level is linkable. Simplified in
  July 2026 from a "descent" interface with depth meters, per-band
  "recovery", and fog-of-war gating; see DECISIONS.md.
- **`/explore`** — a 3D first-person spatial field — was built, made
  primary for one release, then **removed entirely** in July 2026 after
  direct user testing showed the interaction model didn't serve this
  product's real users. See DECISIONS.md for the full reasoning; it is not
  in the codebase, not behind a flag, fully deleted (recoverable via git
  history if ever needed).
- **The two surfaces are connected in both directions**, deliberately:
  a `/discover` result card links to `/graph?genre=<id>&band=<id>` ("view
  in catalog"), and a `/graph` genre links to `/discover?genre=<id>`
  ("search within this genre", which pre-scopes the browse list). Both
  read the scope from the URL rather than component state, so the two
  entry paths are one code path.
- Both surfaces share the same components and backend endpoints — one code
  path, not forked per interface:
  - `frontend/src/components/band-card.tsx` — the single band card design
  - `frontend/src/components/band-detail.tsx` — the detail panel
  - `frontend/src/lib/discover.ts`'s `bandToResult()` — adapts a `bands`
    row into the card's shape
  - `/bands/{mbid}/dossier`, `/cover`, `/romanization`, `/similar`

## Data sources (as actually integrated — not aspirational)
- **MusicBrainz** — primary source for bands, genres tags, life-span/era,
  lineup (member relations), release/discography data, and name-romanization
  aliases. Proxied live through the backend (cached, 1 req/sec, see
  DECISIONS.md's concurrency-audit entry for the rate-limit/timeout design).
- **Cover Art Archive** — album artwork, keyed off MusicBrainz release-group
  IDs (`GET /bands/{mbid}/cover`).
- **Wikidata** — sourced trivia (founding year/place, notable awards),
  matched by MusicBrainz artist ID (`P434`, exact) via SPARQL — never
  LLM-generated (`data/cleaning/enrich_band_trivia.py`).
- **Genius** (official API only — scraping is against their Terms of
  Service, confirmed before integrating) — song/artist identification from
  a lyric fragment for `/discover/lyrics`. Never returns or stores lyric
  text; Genius's API doesn't provide it regardless.
- **Not integrated, despite being listed in earlier drafts of this doc:**
  Last.fm, Discogs, Spotify, Reddit, YouTube. These were aspirational
  Phase-4+ ideas, not implemented — removed from this list rather than
  left as a misleading claim.

## AI layer (as actually built)
- **the AI as query planner, never oracle** — `/discover`'s entire AI
  surface. The AI only decomposes free text into a structured plan
  constrained to real, live database vocabulary; every proposed value is
  re-validated against that vocabulary in code before it can affect a
  query, and every result traces to specific matched columns, not further
  LLM output. See docs/DECISIONS.md for the full architecture.
- **AI-assisted genre taxonomy generation** (`data/ingestion/seed_genre_tree.py`)
  and **closed-vocabulary descriptor-tag classification**
  (`data/cleaning/enrich_descriptor_tags.py`, band's name withheld from the
  model so it can't rely on outside knowledge of a specific artist) — both
  one-time/re-runnable enrichment passes, not live-serving.
- **Not built:** a trained popularity/recommendation model (deliberately —
  popularity uses a growth-velocity statistical proxy, not ML, per
  DECISIONS.md), news summarization, an MCP server. These remain Phase 4+
  ideas; do not assume they exist.

## Repo structure
```
genre-network/
├── frontend/       Next.js app — /discover, /graph, /login, /auth/callback
│                    (/ redirects to /discover when signed in; /explore is gone)
├── frontend-overlay/  separate, minimal, unrelated tracked skeleton (see the project notes)
├── backend/        FastAPI app (single main.py) + pytest suite
├── data/
│   ├── ingestion/  per-source pull scripts (MusicBrainz, seed data)
│   ├── cleaning/   entity resolution, genre reconciliation, enrichment
│   │               (descriptor tags, trivia, name_script), all
│   │               report-before-apply, idempotent, resumable-cache pattern
│   └── migrations/ versioned SQL files — supabase-py/PostgREST has no DDL
│                    support, so each one is a manual paste into the
│                    Supabase SQL editor; scripts detect and refuse cleanly
│                    if the migration they depend on hasn't landed yet
├── docs/
└── .github/workflows/   CI: frontend (lint+build), backend (ruff+black+pytest)
```

## Git strategy
Commit and push to `develop` freely — no feature-branch/PR ceremony required for this solo project.

- `develop` is the working branch; commit and push there directly, any time.
- `main` is production only. Never merge `develop` into `main` without explicit human instruction — always ask first, every time, no exceptions.
- Vercel deploys `develop` as a preview environment, `main` as production.
- Render deploys from `main` only.
