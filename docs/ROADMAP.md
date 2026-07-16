# Roadmap

| Phase | Goal | Done criteria | Status |
|---|---|---|---|
| 0 | Skeleton | Deployed, CI green, database connected | Done |
| 0.5 | Graph prototype | Zoom/pan/click validated against fake data | Done |
| 1 | Data pipeline MVP | Seed genres + real bands, deduplicated, in Postgres | Done |
| 2 | Static real render | Real data rendered, non-interactive | Done |
| 2.5 | Performance checkpoint | Smooth at 5,000+ nodes before persistence is added | Skipped — persistence shipped first (see Phase 3); current node count (664 genres) is well under the 5,000 threshold, so not urgent yet, but revisit before the genre tree scales further |
| 3 | Interactive core product | Accounts, saved trees, jump-to search | In progress — accounts (signup/login/sign-out) and per-user exploration persistence (fog of war, `user_explored_genres`) are live; jump-to search not yet built |
| 4 | AI layer | Popularity + news agents scheduled; MCP server live | Not started |
| 5 | Polish & invite | Theming, deeper genre coverage, invite flow | Not started |

Current phase: 3 (in progress). Data depth also expanded within Phase 1's scope: 1,158 bands seeded across 20 top-level genres (13-90+ per genre), up from an initial ~80.
