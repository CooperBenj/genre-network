# Architecture: Genre Network

## Stack
- Backend: Python, FastAPI
- Database: PostgreSQL with pgvector; graph relationships via adjacency tables
- Cache: Redis (introduced Phase 1-2)
- Frontend: Next.js, React, Tailwind CSS
- Graph visualization: react-force-graph
- Auth / DB hosting: Supabase
- Frontend hosting: Vercel. Backend hosting: Render (https://genre-network-backend.onrender.com)
- Linting: ESLint + Prettier (frontend), Ruff + Black (backend), enforced in CI
- Containerization: deferred until Redis is introduced

## Data sources
MusicBrainz, Cover Art Archive, Last.fm, Discogs, Spotify Web API (metadata only), Reddit API, YouTube Data API/oEmbed (link-outs only).

## AI layer
- Genre/entity resolution via Claude API across inconsistent source tags
- Popularity detection via growth-velocity statistics, not a trained model
- News summarization via Claude, linked to originals
- Similarity via embeddings + pgvector
- MCP server exposing the project database as queryable tools

## Repo structure
```
genre-network/
├── frontend/
├── backend/
├── data/           (ingestion/ cleaning/ embeddings/ analytics/)
├── docs/
└── .github/workflows/
```

## Git strategy
Commit and push to `develop` freely — no feature-branch/PR ceremony required for this solo project.

- `develop` is the working branch; commit and push there directly, any time.
- `main` is production only. Never merge `develop` into `main` without explicit human instruction — always ask first, every time, no exceptions.
- Vercel deploys `develop` as a preview environment, `main` as production.
- Render deploys from `main` only.
