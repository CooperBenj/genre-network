# Genre Network

Pick a genre. Narrow it until it means something. Save the artists. That is the whole product.

Live: https://genre-network.vercel.app

As of December 2026: 3,961 artists, 357 genres, 20 of them top level.

## What it does

- Browse genres down to three levels, no account needed.
- Open an artist: country, years, genres, similar artists, links to listen elsewhere.
- With an account: save artists, add ones the catalog lacks, mark them listened, see which genres you have opened.
- Ask AI: describe music in a sentence ("gritty early 80s UK punk"). Claude turns it into genres, tags, places and years from the catalog, the page shows that plan, and ordinary code finds the artists. Past questions are kept on your profile.

It plays no music. Other companies have that covered.

## How it works

**Data pipeline.** `data/pipeline/run.py` extracts artists from the MusicBrainz API, places them in a hand-written genre tree, quarantines unusable records with a reason, and only writes the catalog when eight quality gates pass. Each run leaves a report in `data/pipeline/last_run.json`.

**Site.** Next.js renders pages from that catalog. Accounts and saved items live in Supabase, protected by row level security. Vercel serves it. There is no application server to fall asleep.

**AI search.** One route, `/api/ai-search`. Claude only writes a search plan, restricted by structured output to vocabulary the catalog has; anything else is dropped. Plain code runs the plan, so every result is a real artist with stated reasons. Signed in only, 20 a day.

Next.js 16, React 19, Tailwind 4, Supabase, Claude API, Python, Vercel. [Architecture](docs/ARCHITECTURE.md) has the diagram.

## Run it

1. Create a Supabase project. Run `supabase/schema.sql` in its SQL editor.
2. Turn off email confirmation under Authentication.
3. Copy `frontend/.env.example` to `frontend/.env.local` and fill it in. `ANTHROPIC_API_KEY` is optional; without it, AI search falls back to keyword matching.
4. `cd frontend && npm install && npm run dev`

Tests: `cd frontend && npm test`, and `python3 -m unittest discover data/pipeline/tests` from the root.

Rebuild the catalog: `python3 data/pipeline/run.py` (first run downloads from MusicBrainz, about an hour).

## Docs

- [Product](docs/PRD.md)
- [Architecture](docs/ARCHITECTURE.md)
- [Decisions](docs/DECISIONS.md)
- [Data](docs/DATA_DICTIONARY.md)
- [Routes](docs/API.md)
- [Contributing](docs/CONTRIBUTING.md)
- [Roadmap](docs/ROADMAP.md)
