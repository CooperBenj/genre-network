# Architecture Decision Log

- **Postgres-modeled graph, not Neo4j.** Fewer moving parts while the schema stabilizes. Revisit at Phase 4+.
- **react-force-graph over custom WebGL.** WebGL-backed, ships a 3D mode matching the intended visual direction. Revisit only if a fully custom renderer becomes a core differentiator.
- **Statistical trend detection, not a trained ML model.** Explainable under review; avoids building ML/NLP models in-house.
- **Docker deferred until Redis is introduced.** Supabase removes the need for local Postgres; containerizing earlier adds complexity without matching benefit.
- **Documentation lives in `docs/`, not in any single coding assistant's config file.** Keeps the project portable across tools and contributors.
- **Backend URL moved to `NEXT_PUBLIC_BACKEND_URL` environment variable instead of hardcoded localhost.** So the frontend works in production pointing at Render.
- **Backend hosted on Render, not Railway.** Deployed manually via the Render dashboard; live at https://genre-network-backend.onrender.com.
- **Git workflow: commit and push to develop freely; never merge to main without explicit human instruction.** Solo project, so no feature-branch/PR ceremony is required for day-to-day work — commit and push directly to `develop`. `main` is production; merging into it always requires the user to explicitly ask, every time, with no exceptions. the assistant must always ask before merging anything to `main`.
- **RLS enabled on user_explored_genres** — users can only read and write their own exploration rows via auth.uid() policies.
