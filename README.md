# Genre Network

Pick a genre. Narrow it until it means something. Save the artists. That is the whole product.

Live: https://genre-network.vercel.app

As of December 2026: 3,961 artists, 357 genres, 20 of them top level.

## What it does

- Browse genres down to three levels, no account needed.
- Open an artist: country, years, genres, similar artists, links to listen elsewhere.
- With an account: save artists, add ones the catalog lacks, mark them listened, see which genres you have opened.

It plays no music. Other companies have that covered.

## How it works

The catalog is a JSON file built ahead of time from MusicBrainz data. Accounts and saved items live in Supabase. Vercel serves the site. There is no application server to fall asleep.

Next.js 16, React 19, Tailwind 4, Supabase, Vercel.

## Run it

1. Create a Supabase project. Run `supabase/schema.sql` in its SQL editor.
2. Turn off email confirmation under Authentication.
3. Copy `frontend/.env.example` to `frontend/.env.local` and fill it in.
4. `cd frontend && npm install && npm run dev`

## Docs

- [Product](docs/PRD.md)
- [Architecture](docs/ARCHITECTURE.md)
- [Decisions](docs/DECISIONS.md)
- [Data](docs/DATA_DICTIONARY.md)
- [Routes](docs/API.md)
- [Contributing](docs/CONTRIBUTING.md)
- [Roadmap](docs/ROADMAP.md)
