# Contributing / Local Setup

**This is a paused, MVP-complete personal project (July 2026).** There is no
active roadmap and no backlog. If you are picking it up — human or AI — read
docs/PRD.md and docs/ARCHITECTURE.md as a description of what exists and
works, not as a brief for what to build next. docs/DECISIONS.md records what
was tried and rejected; check it before re-proposing something.

## Requirements
Node 22+, Python 3.12+, a Supabase project, an Anthropic API key.
Optionally a Genius API token — without it, lyric search returns a clean
503 and nothing else is affected.

## Setup
1. `cd frontend && npm install`
2. `cd backend && python3 -m venv .venv && source .venv/bin/activate && pip install -r requirements.txt -r requirements-dev.txt`
3. Copy `backend/.env.example` to `backend/.env` and fill in credentials.
   Use the Supabase **service-role** key: Row Level Security is enabled on
   every table, so an anon key makes backend writes fail silently.

## Running locally
- Backend: `uvicorn main:app --reload` → localhost:8000/health
- Frontend: `npm run dev` → localhost:3000

## Tests
- Backend: `pytest` (from `backend/`), `ruff check .`, `black --check .`
- Frontend: `npm run lint`, `npm run build`

Two backend suites are credential-gated and **skip silently** when their
env vars are missing: the `/discover` eval suite needs `ANTHROPIC_API_KEY`,
and the live half of the lyric suite needs `GENIUS_ACCESS_TOKEN`. A green
run does not mean they executed — check the skip count.

## Database changes
Every file in `data/migrations/` is applied by hand in the Supabase SQL
editor; supabase-py/PostgREST cannot run DDL. Never assume a migration has
been applied — the scripts detect a missing column and refuse cleanly.

## Git Workflow
That's the only rule that matters: **commit and push to `develop` freely; never merge to `main` without explicit human instruction.**

- `develop` is the working branch — commit and push there directly, any time, no feature-branch/PR ceremony needed for this solo project.
- `main` is production only. Never merge anything into `main` without the user explicitly asking for it — always ask first, every time, no exceptions.
- Vercel deploys `develop` as a preview environment, `main` as production.
- Render deploys from `main` only.

This applies to anyone, or any AI tool (including Claude Code), contributing to this repo.
