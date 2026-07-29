# Genre Network

A niche, deep, information-rich catalog and discovery engine for hardcore
music fans. Two connected surfaces over one catalog:

- **`/discover`** — search. A free-text query ("gritty early 80s UK punk")
  decomposes into a structured, auditable plan run against real relational
  genre/band data, never an opaque LLM guess. Also identifies a song and
  artist from a lyric fragment.
- **`/graph`** — browse. The genre tree as plain cards: top-level genres,
  then subgenres, then the bands inside. Nothing gated or hidden.

Each links into the other, and both open the same band detail panel
(lineup, sourced facts, discography, related artists). Complements
Spotify/Apple Music rather than competing with them: this product helps you
find what to listen to and explains why it matched; it sends you elsewhere
to actually listen.

## Documentation
- [docs/PRD.md](./docs/PRD.md) — what this product does, for whom, and how success is measured
- [docs/ARCHITECTURE.md](./docs/ARCHITECTURE.md) — system design, stack, and tradeoffs
- [docs/DECISIONS.md](./docs/DECISIONS.md) — architecture decision log
- [docs/ROADMAP.md](./docs/ROADMAP.md) — phased build plan and current status
- [docs/DATA_DICTIONARY.md](./docs/DATA_DICTIONARY.md) — schema and field definitions across data sources
- [docs/API.md](./docs/API.md) — API surface
- [docs/CONTRIBUTING.md](./docs/CONTRIBUTING.md) — local setup and development workflow

## Structure
- `frontend/` — Next.js app (`/discover` search, `/graph` catalog browsing)
- `backend/` — FastAPI service
- `data/` — ingestion, cleaning, and versioned SQL migrations
- `docs/` — this documentation set

## Status
Phase 3 done, Phase 4 (AI layer) in progress — see docs/ROADMAP.md.
