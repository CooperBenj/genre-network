# Roadmap

**Status: MVP complete — paused (July 2026).**

There is no active roadmap and no planned next phase. This file is a record
of what was actually built, not a plan. Phases that were discussed but never
shipped have been removed rather than left listed as pending, because a
roadmap full of work nobody is doing misrepresents the state of the project.

For what the product does today, see docs/PRD.md. For why it is shaped the
way it is, see docs/DECISIONS.md.

## What was built

| Phase | Goal | Outcome |
|---|---|---|
| 0 | Skeleton | Deployed, CI green, database connected |
| 0.5 | Graph prototype | Zoom/pan/click validated against fake data |
| 1 | Data pipeline | 4,058 artists across 661 genres seeded from MusicBrainz, deduplicated, in Postgres |
| 2 | Real data rendered | Real catalog rendered, non-interactive |
| 3 | Interactive core | Accounts, per-user persistence, name filtering across genres and bands |
| 4 | AI layer | The AI as `/discover`'s query planner, shipped and live |

Data-quality work done within those phases rather than as its own phase:
genre placements re-verified against MusicBrainz tag votes with a stored
confidence score; era, region and name-script derivation; discography
counted by release type; genre-name auditing.

## Interface history

Four pivots in July 2026, kept in order because each was a real decision and
the record is more useful than a tidy summary.

1. **A 3D first-person field at `/explore`** (React Three Fiber) shipped as
   the primary interface — auth gating, per-user fog-of-war persistence, ⌘K
   search-as-teleport, band detail panels, level-of-detail and label systems.
   Verified end to end at 60fps at full catalog scale.
2. **`/discover` replaced it as primary**, with `/explore` kept on as a
   secondary spatial-browsing experience, on the reasoning that most
   discovery intent wants a fast specific answer rather than open-ended
   wandering.
3. **`/explore` was removed entirely** after user testing showed the spatial
   navigation model did not serve this product's actual users. The
   engineering quality of what was cut was not treated as a reason to keep
   it.
4. **`/graph` was stripped to plain card browsing and connected to
   `/discover`.** The excavation/mining theme and the fog-of-war gating were
   both removed; the two surfaces were linked in both directions.

## Where it ended

Two connected surfaces over one catalog:

- `/discover` — natural-language search and lyric search
- `/graph` — card-based browsing of the genre tree
- Both open the same band detail overlay, and link into each other

Known gaps are documented honestly in docs/PRD.md § Known limitations rather
than listed here as future work. The two that would matter most if anyone
did pick this up again: the Wikidata trivia enrichment and the descriptor-tag
enrichment are both built and both have never been run against the live
database, so those columns are empty.
