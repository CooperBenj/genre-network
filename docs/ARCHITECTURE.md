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
- Genre/entity resolution via an LLM API across inconsistent source tags
- Popularity detection via growth-velocity statistics, not a trained model
- News summarization via the AI, linked to originals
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
Flow: `feature/your-feature` → `develop` (via PR) → `main` (via PR).

- `main` is production only, protected, never committed to directly.
- `develop` is the integration branch, always the starting point for new work.
- Every new piece of work starts with:
  ```
  git checkout develop
  git pull
  git checkout -b feature/your-feature
  ```
- CI runs on every PR.
- Vercel deploys `develop` as a preview environment, `main` as production.
- Render deploys from `main` only.
