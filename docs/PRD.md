# Product Requirements: Genre Network

## Product identity (current, July 2026)
Genre Network is a niche, deep, information-rich destination for hardcore
music obsessives — not a mass-market app, not a game, not a 3D world. It is
the most complete, richly-detailed, intelligently-searchable catalog of
artist and band information the product can build, with natural-language
discovery (`/discover`) as the front door. It **complements** Spotify/Apple
Music rather than competing with them on playback: this product answers
"what should I be listening to and why does it fit what I asked for," then
sends the user out to actually listen via existing link-out patterns — see
Out of scope below, unchanged since v1: no audio playback or streaming
embeds, ever, by design, not by current limitation.

## Problem
Mainstream music platforms flatten genre into broad, engagement-optimized categories, not discovery-oriented ones. There is no tool built for a fan who wants to deliberately explore genre lineage and build a visual record of their own taste over time.

## Target user
Hardcore music fans and genre-obsessives who find mainstream categorization reductive. Initial user set: builder plus a small invited group.

## Requirements (v1, historical — see "Product identity" above for current direction)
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

## Current interface: `/discover` is primary, `/graph` is secondary, `/explore` is gone
Three interface pivots happened in July 2026; this is the end state (full
history in docs/ROADMAP.md, full reasoning for the `/explore` removal in
docs/DECISIONS.md — recorded honestly there, not softened).

**`/discover` (primary).** A single free-text query ("gritty early 80s UK
punk") decomposes into a structured, auditable plan — genre, era, region,
mood — run as a real, parameterized, re-runnable query against relational
data (core principle: LLM-as-query-planner, never LLM-as-oracle; full
architecture in DECISIONS.md). This is the fastest path to a specific
answer, which is what most discovery intent actually is, and it directly
delivers the Vision-section "geographic filtering" and "era/time period
filtering" items below. Every result carries the genre path, era, region,
and descriptor tags that actually matched, plus a one-sentence explanation
built from those fields, never freely-generated prose. A low-ceremony
genre-pill browse fallback exists for users who'd rather not type a query.
**Known gap:** query text is the only interaction surface for geography/era
— there is no visual map-filter or timeline-slider UI.

**`/graph` (secondary).** The original card-based descent UI — fog-of-war
exploration, per-user persistence, jump-to search. Fully functional, no
further feature investment; kept as a lighter-weight browse alternative.

**`/explore` (removed).** A 3D first-person spatial field was built,
technically verified (60fps at full catalog scale, real RLS/auth
integration, real bug fixes), briefly made the primary interface, then
**removed entirely** after direct user testing showed the spatial-navigation
interaction model didn't serve this product's real users — people doing
focused, information-dense discovery, not open-ended wandering through a
space. Engineering quality was not a reason to keep it once testing
disproved the interaction model; see docs/DECISIONS.md for the full,
unsoftened reasoning.

## Next Phase (deferred post-MVP)
Explicitly out of scope for v1 and not to shape v1 scope or timeline:

- **Real-time ingestion pipeline** — a scheduled/orchestrated pipeline (Airflow or Dagster) replacing today's manual, one-shot ingestion scripts.
- **Multi-source enrichment** — pulling in Last.fm, Wikidata, and Reddit alongside MusicBrainz for richer band/genre metadata and cross-source resolution.
- **Geographic/cultural genre positioning** — placing genres and subgenres on the map informed by regional/cultural origin, not just hierarchy (distinct from the Vision-section geographic *filtering* idea above; this is about map layout/positioning).
