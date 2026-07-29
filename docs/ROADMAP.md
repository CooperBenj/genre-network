# Roadmap

| Phase | Goal | Done criteria | Status |
|---|---|---|---|
| 0 | Skeleton | Deployed, CI green, database connected | Done |
| 0.5 | Graph prototype | Zoom/pan/click validated against fake data | Done |
| 1 | Data pipeline MVP | Seed genres + real bands, deduplicated, in Postgres | Done |
| 2 | Static real render | Real data rendered, non-interactive | Done |
| 2.5 | Performance checkpoint | Smooth at 5,000+ nodes before persistence is added | Skipped — persistence shipped first (see Phase 3); current node count (664 genres) is well under the 5,000 threshold, so not urgent yet, but revisit before the genre tree scales further |
| 3 | Interactive core product | Accounts, saved trees, jump-to search | Done — accounts, per-user persistence (`user_explored_genres`), and name filtering across genres/bands are live. Note the persistence is now a personalization signal only, not a gating mechanic (see the July 2026 simplification below) |
| 4 | AI layer | Popularity + news agents scheduled; MCP server live | In progress — Claude-as-query-planner shipped (`/discover`, see below); popularity/news agents and the MCP server not started |
| 5 | Polish & invite | Theming, deeper genre coverage, invite flow | Not started |

Current phase: 3 done, 4 in progress. Data breadth also expanded within
Phase 1's scope: 4,058 bands across 664 genres (initial ~80, then 1,158
across 20 top-level genres, then sub/micro-genre seeding).

Data-quality pass (July 2026): genre placements re-verified against MusicBrainz
tag votes with a stored confidence score (`data/cleaning/reclean_genres.py`),
genre-name audit added, and dossier release counts fixed to count official
releases by type (studio album / EP / single / live / compilation).

Interface history (July 2026, four pivots in one month — current state is
the last bullet, kept in order because each pivot was a real, deliberate
decision worth being honest about, not something to quietly erase):

1. **The 3D first-person field at `/explore`** (React Three Fiber) shipped as
   the primary interface: auth gating, per-user fog-of-war persistence, ⌘K
   search-as-teleport, band dossiers, level-of-detail/label/fog systems —
   verified end to end, 60fps at full catalog scale.
2. One release later, **`/discover` (natural-language search) became
   primary** instead, with `/explore` kept on as a secondary, fully-supported
   spatial-browsing experience — not deprecated, just no longer the front
   door, on the reasoning that most discovery intent wants a fast specific
   answer, not open-ended wandering.
3. **`/explore` was then removed entirely** after direct user testing showed
   the 3D spatial-navigation interaction model didn't actually serve this
   product's real users — people doing focused, information-dense discovery,
   not open-ended exploration of a space. This was the right call despite
   the engineering quality of what was cut (real bug fixes, real RLS
   integration, real perf work) — technical quality invested in a feature is
   not a reason to keep an interaction model that testing disproved. Full
   reasoning in docs/DECISIONS.md.

4. **`/graph` was stripped back to plain card browsing and wired to
   `/discover`.** The excavation/mining theme (depth meters, "artifacts
   recovered", sealed/unsealed genres, rarity tiers) was removed entirely,
   and with it the fog-of-war rule that hid a genre's children until its
   parent had been opened. The metaphor and the gating both stood between
   the user and the catalog, which is the actual product. At the same time
   the two surfaces stopped being separate apps over one database: a
   `/discover` result links into `/graph` at that band's genre, and a
   `/graph` genre links into `/discover` scoped to it. Full reasoning in
   docs/DECISIONS.md.

Current state: **two connected surfaces, both first-class.**

- `/discover` — natural-language search (a free-text query decomposes into
  a structured, auditable genre/era/region/mood plan run against real
  relational data) plus lyric search via the official Genius API. See
  docs/DECISIONS.md for the query-planner architecture and its limits.
- `/graph` — plain card browsing of the genre tree, down to the bands in
  each genre. Nothing gated, every level a shareable URL.
- Both render bands through one shared card component and open the same
  band detail panel, and each links into the other.
- `/explore` no longer exists in the codebase.

Known gaps, unchanged: `/discover`'s natural-language mode depends on
Anthropic API credit being available; lyric search depends on
`GENIUS_ACCESS_TOKEN`; `data/migrations/0003_band_trivia.sql` and
`0004_public_table_rls.sql` are manual-paste migrations whose application
status should be confirmed rather than assumed.
