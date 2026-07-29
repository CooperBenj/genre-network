# Genre Network

A music discovery tool for people who think "Rock" is a useless label.

Search for music the way you'd describe it to a friend — *"gritty early 80s
UK punk"*, *"mellow jazz from the 1950s"* — and get back real artists with
the reason each one matched. Or paste a line of lyrics and find out what the
song is. Or just browse: 20 top-level genres, opening into subgenres, opening
into the artists inside them.

Every artist has a detail page with their full lineup and who played what,
their discography split by albums/EPs/singles/live records, related artists
worked out from the genre tree, and links out to Spotify, Apple Music,
YouTube, Bandcamp and SoundCloud.

It doesn't play music. It tells you what to go and listen to, and why.

Built on 4,058 artists across 661 genres, sourced from MusicBrainz.

**Status: MVP complete, paused (July 2026).** It works and it's deployed.
There's no active roadmap — see [docs/ROADMAP.md](./docs/ROADMAP.md).

## How it works, briefly

Natural-language search uses Claude as a *query planner*, never as an
oracle: it turns your sentence into a structured genre/era/region/mood plan
constrained to vocabulary that actually exists in the database, and then
ordinary code runs that as a scored SQL query. You can see the plan it
produced. Nothing shown about an artist is generated text — facts come from
MusicBrainz and Wikidata or they don't appear at all.

## Documentation
- [docs/PRD.md](./docs/PRD.md) — what it does, who for, and its known limitations
- [docs/ARCHITECTURE.md](./docs/ARCHITECTURE.md) — the system as actually built
- [docs/DECISIONS.md](./docs/DECISIONS.md) — the decision log, including what was built and then cut
- [docs/ROADMAP.md](./docs/ROADMAP.md) — what shipped, phase by phase
- [docs/DATA_DICTIONARY.md](./docs/DATA_DICTIONARY.md) — the live schema
- [docs/API.md](./docs/API.md) — the API surface
- [docs/CONTRIBUTING.md](./docs/CONTRIBUTING.md) — local setup

## Structure
- `frontend/` — Next.js app (`/discover` search, `/graph` browsing)
- `backend/` — FastAPI service
- `data/` — ingestion, cleaning, and versioned SQL migrations
- `docs/` — this documentation set
