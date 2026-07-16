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
- Geographic filtering of the map — starting with a US pilot before expanding to other regions.
- Era/time period filtering, letting a user explore the map bounded to a given decade or scene.
- Replay value: multiple distinct paths through the same node, so revisiting a genre with different prior choices yields a different experience.

## Next Phase (deferred post-MVP)
Explicitly out of scope for v1 and not to shape v1 scope or timeline:

- **Real-time ingestion pipeline** — a scheduled/orchestrated pipeline (Airflow or Dagster) replacing today's manual, one-shot ingestion scripts.
- **Multi-source enrichment** — pulling in Last.fm, Wikidata, and Reddit alongside MusicBrainz for richer band/genre metadata and cross-source resolution.
- **Geographic/cultural genre positioning** — placing genres and subgenres on the map informed by regional/cultural origin, not just hierarchy (distinct from the Vision-section geographic *filtering* idea above; this is about map layout/positioning).
