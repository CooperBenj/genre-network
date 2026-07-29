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

## Core UX Principles (current, July 2026)
- **Nothing in the catalog is hidden from the user.** Every genre that
  exists is browsable immediately. The original fog-of-war model — the map
  exists but only explored nodes are visible per user, with a
  veteran-vs-new-user difference driven by exploration depth — was
  **removed in July 2026**; see docs/DECISIONS.md for the reasoning. It
  optimized for a progression mechanic in a product whose actual value is
  the completeness of the catalog.
- **Two connected surfaces, one product.** `/discover` (search) and
  `/graph` (browsing) address the same catalog and link into each other in
  both directions. A user should never hit a dead end on one and have to
  start over on the other.
- **Depth of information is the differentiator, not interface novelty.**
  Every band reachable from either surface opens the same detail panel:
  lineup, sourced facts, discography by type, related artists, link-outs.
- **Sourced or absent.** Facts shown about a band trace to a specific
  source claim (MusicBrainz, Wikidata). A fact we don't have is omitted,
  never generated to fill space.
- The genre ceiling being large is still a feature — the catalog is meant
  to be vast — but vastness is now expressed as reachable breadth rather
  than as darkness on a map.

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
- Choice-driven journeys: different paths through the same genre node
  surface different artists, not a fixed list. (Originally framed as an
  extension of the fog-of-war mechanic, which no longer exists — the idea
  survives, the gating it was attached to does not.)
- Geographic filtering of the map — starting with a US pilot before expanding to other regions. **Delivered July 2026**, not as a map filter but as a structured dimension of `/discover` (`bands.region`, see docs/DATA_DICTIONARY.md) — a user can query "music from Japan" directly; a visual map-filter UI remains undone.
- Era/time period filtering, letting a user explore the map bounded to a given decade or scene. **Delivered July 2026** the same way, via `/discover`'s `era_range` (`bands.active_start_year`/`active_end_year`) — "early 80s UK punk" resolves as a real filter, not a map slider.
- Replay value: multiple distinct paths through the same node, so revisiting a genre with different prior choices yields a different experience.

## Current interface: two connected surfaces
`/discover` and `/graph` are both primary and are deliberately connected;
`/explore` is gone. Four interface pivots happened in July 2026; this is
the end state (full history in docs/ROADMAP.md, full reasoning for the
`/explore` removal and the `/graph` simplification in docs/DECISIONS.md —
recorded honestly there, not softened).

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

**`/graph` (catalog browsing).** Plain card browsing of the genre tree: the
~20 top-level genres as cards, click one for its subgenres, click down to
the bands inside. Bands render through the same card component `/discover`
uses, and open the same detail panel. Every level is a shareable URL
(`/graph?genre=<id>`), which is what `/discover`'s "view in catalog" links
into.

This replaced a "descent" interface in July 2026 — a scrollable shaft with
a depth gauge in metres, bands as rubble-covered plates you clicked once to
"recover" before you could read the name, and a rule that hid a genre until
you had opened its parent. The excavation metaphor and the gating are both
gone. Answering "what is actually in this catalog, and what does it sound
like" needs neither.

**The two surfaces connect both ways.** From a `/discover` result, "view in
catalog" opens that band's genre in `/graph` with the band highlighted.
From a `/graph` genre, "search within this genre" opens `/discover` scoped
to it. These are the two moments where a user predictably wants the other
surface: after search narrows to one band they want its neighbourhood, and
after browsing to a genre they want to filter inside it.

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
