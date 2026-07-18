# Roadmap

| Phase | Goal | Done criteria | Status |
|---|---|---|---|
| 0 | Skeleton | Deployed, CI green, database connected | Done |
| 0.5 | Graph prototype | Zoom/pan/click validated against fake data | Done |
| 1 | Data pipeline MVP | Seed genres + real bands, deduplicated, in Postgres | Done |
| 2 | Static real render | Real data rendered, non-interactive | Done |
| 2.5 | Performance checkpoint | Smooth at 5,000+ nodes before persistence is added | Skipped — persistence shipped first (see Phase 3); current node count (664 genres) is well under the 5,000 threshold, so not urgent yet, but revisit before the genre tree scales further |
| 3 | Interactive core product | Accounts, saved trees, jump-to search | Done — accounts, per-user persistence (explored sectors + recovered artifacts), and jump-to search (⌘K) are live in the descent UI |
| 4 | AI layer | Popularity + news agents scheduled; MCP server live | Not started |
| 5 | Polish & invite | Theming, deeper genre coverage, invite flow | Not started |

Current phase: 3 done; Phase 4 (AI layer) is next, not yet started. Data depth also expanded within Phase 1's scope: 4,058 bands seeded across 664 genres (initial ~80, then 1,158 across 20 top-level genres, then deep-strata seeding).

Data-quality pass (July 2026): genre placements re-verified against MusicBrainz
tag votes with a stored confidence score (`data/cleaning/reclean_genres.py`),
genre-name audit added, and dossier release counts fixed to count official
releases by type (studio album / EP / single / live / compilation).

Interface pivot (July 2026): the 3D first-person field at `/explore`
(React Three Fiber) **is the primary product interface**. Authenticated users
land there; it carries auth gating, per-user fog-of-war persistence, ⌘K
search-as-teleport, band dossiers, and the LOD/label/fog depth systems. The
card-based `/graph` descent UI is retained as a passive fallback only — no
further feature investment (see DECISIONS.md). This pulls the PRD's "Spatial
Exploration (Phase 5+)" vision forward into the current product rather than
deferring it.
