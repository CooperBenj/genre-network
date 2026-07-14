# Architecture Decision Log

- **Postgres-modeled graph, not Neo4j.** Fewer moving parts while the schema stabilizes. Revisit at Phase 4+.
- **react-force-graph over custom WebGL.** WebGL-backed, ships a 3D mode matching the intended visual direction. Revisit only if a fully custom renderer becomes a core differentiator.
- **Statistical trend detection, not a trained ML model.** Explainable under review; avoids building ML/NLP models in-house.
- **Docker deferred until Redis is introduced.** Supabase removes the need for local Postgres; containerizing earlier adds complexity without matching benefit.
- **Documentation lives in `docs/`, not in any single coding assistant's config file.** Keeps the project portable across tools and contributors.
- **Backend URL moved to `NEXT_PUBLIC_BACKEND_URL` environment variable instead of hardcoded localhost.** So the frontend works in production pointing at Render.
- **Backend hosted on Render, not Railway.** Deployed manually via the Render dashboard; live at https://genre-network-backend.onrender.com.
- **Never commit directly to main.** All work goes to a feature branch (`feature/description`) first, then a PR into `develop`, then `develop` merges into `main` for production. the assistant must always follow this flow without exception.
- **Feature branches auto-merge into develop; develop → main always requires explicit human approval.** This is a solo project, so PR review on every feature branch is unnecessary overhead — the assistant may open and merge a feature branch into `develop` without waiting for manual approval. Releasing to production (`develop` → `main`) is higher-stakes (deploys, public-facing), so it always requires the user to explicitly instruct the merge; it is never automatic.
