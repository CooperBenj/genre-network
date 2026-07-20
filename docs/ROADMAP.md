# Roadmap

| Phase | Goal | Done criteria | Status |
|---|---|---|---|
| 0 | Skeleton | Deployed, CI green, database connected | Done |
| 0.5 | Graph prototype | Zoom/pan/click validated against fake data | Done |
| 1 | Data pipeline MVP | Seed genres + real bands, deduplicated, in Postgres | Done |
| 2 | Static real render | Real data rendered, non-interactive | Done |
| 2.5 | Performance checkpoint | Smooth at 5,000+ nodes before persistence is added | Skipped — persistence shipped first (see Phase 3); current node count (664 genres) is well under the 5,000 threshold, so not urgent yet, but revisit before the genre tree scales further |
| 3 | Interactive core product | Accounts, saved trees, jump-to search | Done — accounts, per-user persistence (explored sectors + recovered artifacts), and jump-to search (⌘K) are live in the descent UI |
| 4 | AI layer | Popularity + news agents scheduled; MCP server live | In progress — Claude-as-query-planner shipped (`/discover`, see below); popularity/news agents and the MCP server not started |
| 5 | Polish & invite | Theming, deeper genre coverage, invite flow | Not started |

Current phase: 3 done, 4 in progress. Data depth also expanded within Phase 1's scope: 4,058 bands seeded across 664 genres (initial ~80, then 1,158 across 20 top-level genres, then deep-strata seeding).

Data-quality pass (July 2026): genre placements re-verified against MusicBrainz
tag votes with a stored confidence score (`data/cleaning/reclean_genres.py`),
genre-name audit added, and dossier release counts fixed to count official
releases by type (studio album / EP / single / live / compilation).

Interface pivot, round two (July 2026): natural-language discovery at
`/discover` **is now the primary product interface**. Authenticated users
land there; a single free-text query decomposes into a structured, auditable
plan (genre/era/region/mood) run against real relational data — see
docs/DECISIONS.md for the query-planner architecture and its current limits.
`/explore` (the 3D first-person field, itself made primary earlier this same
month — see below) remains a fully-supported **secondary** experience for
open-ended spatial browsing; it was not deprecated, it just isn't the fastest
path to a specific answer, which is what most discovery queries actually are.
`/graph` stays a passive fallback with no further feature investment.

Interface pivot, round one (July 2026, superseded above): the 3D first-person
field at `/explore` (React Three Fiber) became the primary interface for one
release. It carries auth gating, per-user fog-of-war persistence, ⌘K
search-as-teleport, band dossiers, and the LOD/label/fog depth systems, and
remains fully live — see docs/DECISIONS.md for why it stayed rather than
being cut. This had pulled the PRD's "Spatial Exploration (Phase 5+)" vision
forward into the current product rather than deferring it; that vision is
still delivered, just no longer the front door.
