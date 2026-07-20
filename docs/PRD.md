# Product Requirements: Genre Network

## Problem
Mainstream music platforms flatten genre into broad, engagement-optimized categories, not discovery-oriented ones. There is no tool built for a fan who wants to deliberately explore genre lineage and build a visual record of their own taste over time.

## Target user
Hardcore music fans and genre-obsessives who find mainstream categorization reductive. Initial user set: builder plus a small invited group.

## Requirements (v1)
1. User authentication and login.
2. A genre network seeded with real artist/genre data, explorable by click and zoom.
3. Per-user persistence of exploration path across sessions.
4. Jump-to search to reach a specific genre or band directly.
5. Customizable visuals (accent color, node size).

## Core UX Principles
- Fog of war discovery model: the full genre map exists but only explored nodes are visible per user. Undiscovered genres render as dark/hidden until a user navigates there.
- A veteran user and a new user see the same map but have completely different experiences based on depth of exploration.
- User exploration paths persist across sessions and grow visibly over time.
- Milestone/achievement system tracking discovery depth (first genre, first subgenre, cross-genre jumps, etc.)
- 6,000 genre ceiling is a feature — the map is intentionally vast and mostly dark.

## Out of scope (v1)
- Audio playback or streaming embeds — link-outs only.
- Personalized recommendations beyond genre-tree traversal.
- Real-time popularity/trending detection.
- Public self-serve signup.

## Success criteria
Repeat usage (not one-time) by the builder and 2-3 invited users, each with a distinct saved exploration tree, demoable without failure.

## Constraints
- Solo build, part-time, ~12-17 week horizon.
- No licensing for audio playback — metadata and link-outs only.
- Budget: ~$25-60/month.

## Vision (v2+)
**Post-MVP.** None of the following is required for v1 and none of it should shape v1 scope or timeline — captured here so direction isn't lost.

- A pre-built master genre map as the fixed backbone of the whole experience, rather than a map that grows organically per user from nothing.
- The fog of war exploration mechanic (see Core UX Principles) extended so that user journeys through nodes are choice-driven: different paths through the same genre node surface different artists, not a fixed list.
- Geographic filtering of the map — starting with a US pilot before expanding to other regions. **Delivered July 2026**, not as a map filter but as a structured dimension of `/discover` (`bands.region`, see docs/DATA_DICTIONARY.md) — a user can query "music from Japan" directly; a visual map-filter UI remains undone.
- Era/time period filtering, letting a user explore the map bounded to a given decade or scene. **Delivered July 2026** the same way, via `/discover`'s `era_range` (`bands.active_start_year`/`active_end_year`) — "early 80s UK punk" resolves as a real filter, not a map slider.
- Replay value: multiple distinct paths through the same node, so revisiting a genre with different prior choices yields a different experience.

## Natural-Language Discovery — now the primary interface (July 2026 pivot, round two)
**Status change:** `/discover` is now the primary product interface. A single free-text query ("gritty early 80s UK punk") decomposes into a structured, auditable plan — genre, era, region, mood — run as a real, parameterized, re-runnable query against relational data (full architecture in DECISIONS.md; the core principle is LLM-as-query-planner, never LLM-as-oracle). This is the fastest path to a specific answer, which is what most discovery intent actually is, so it now sits ahead of `/explore` as the front door. It directly delivers the Vision-section "geographic filtering" and "era/time period filtering" items above, and reuses `/explore`/`/graph`'s existing dossier and listen-link machinery rather than forking it.

- **Structured, explainable results** — every result carries the genre path, era, region, and descriptor tags that actually matched, plus a one-sentence explanation built from those fields, never freely-generated prose.
- **A low-ceremony browse fallback** — genre pills for users who'd rather not type a query, reusing the same underlying genre/band data.
- **Known gap:** query text is the only interaction surface for geography/era so far — there is no visual map-filter or timeline-slider UI; see the two "Delivered July 2026" notes above.

## Spatial Exploration — secondary experience, not deprecated (July 2026 pivot, round one)
**Status:** this section was written as a Phase 5+ vision, then became the shipped primary direction for one release; `/discover` (above) has since taken the primary slot, but `/explore` was not cut — see DECISIONS.md for why. The 3D first-person field at `/explore` remains fully live for open-ended spatial browsing, and the card-based `/graph` UI remains a passive fallback with no further feature investment. Of the points below, movement-through-space navigation and tangible artifact interaction (band crystals with dossier link-outs) are live; geography/era drill-down *within the spatial UI itself* remains future work (distinct from `/discover`'s text-based geography/era filtering, which is done).

- **Movement-through-space navigation** — the user moves through the archive as a space rather than paging through static cards and buttons; discovery feels like traveling, not clicking through a list.
- **Geography and time as structured drill-down filters** — place and era sit alongside genre as first-class axes, so a user can drill from a genre into a region into a decade (or any order) rather than treating them as one-off filters.
- **Tangible, physical-feeling interaction** with music artifacts (album art, artist entries) as the user moves through the space — the exact interaction mechanism is undecided, but should evoke handling a physical collection, not scanning a list.
- **Listen links at the point of discovery** — external links to hear the music (YouTube, Bandcamp) surfaced prominently the moment an artist is uncovered, not buried in a detail view.
- **Overall goal:** the product should feel like a tangible, explorable museum of recorded music — a place you move through and handle artifacts in — rather than a list or database UI.

## Next Phase (deferred post-MVP)
Explicitly out of scope for v1 and not to shape v1 scope or timeline:

- **Real-time ingestion pipeline** — a scheduled/orchestrated pipeline (Airflow or Dagster) replacing today's manual, one-shot ingestion scripts.
- **Multi-source enrichment** — pulling in Last.fm, Wikidata, and Reddit alongside MusicBrainz for richer band/genre metadata and cross-source resolution.
- **Geographic/cultural genre positioning** — placing genres and subgenres on the map informed by regional/cultural origin, not just hierarchy (distinct from the Vision-section geographic *filtering* idea above; this is about map layout/positioning).
