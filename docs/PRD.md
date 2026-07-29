# Product Requirements: Genre Network

**Status: MVP complete, paused (July 2026).** This document describes what
the product *is*, not what it might become. Everything below ships today.
There is no active roadmap; see docs/ROADMAP.md.

## What it is

Genre Network is a music discovery and reference tool for people who find
mainstream genre categorisation too coarse — the kind of listener who wants
to know that a band is Bay Area Thrash rather than "Rock", and who wants to
find more like it.

It does not play music. It helps you decide what to listen to and explains
why each result matched, then links out to Spotify, Apple Music, YouTube,
Bandcamp and SoundCloud to actually play it. That is a deliberate product
boundary, not a licensing limitation we intend to lift.

## Who it is for

Hardcore music fans and genre obsessives. In practice: the builder and a
small invited group. It is not a mass-market product and was never scoped
as one.

## What it does

**Search by description** (`/discover`). A free-text query — "gritty early
80s UK punk", "mellow jazz from the 1950s" — is decomposed by the AI into a
structured plan of genre, era, region and mood, constrained to vocabulary
that actually exists in the database. That plan is then executed as a
scored relational query. The plan is shown to the user, so the result set
is auditable rather than a black box, and every result explains itself from
the fields that matched.

**Search by lyric** (`/discover`, lyric mode). Paste a line of lyrics and
the song and artist are identified via the official Genius API. If that
artist is in the catalog, their full card and detail panel open; if not,
the app says so plainly rather than pretending the search failed. No lyric
text is ever fetched, stored or displayed.

**Browse the catalog** (`/graph`). The genre tree as plain cards: 20
top-level genres, then subgenres, then the bands filed under each. Nothing
is gated or hidden — every genre is reachable immediately. Each level is a
shareable URL.

**Band details.** Reachable from either surface, opening as an overlay that
keeps your place rather than a page you navigate away to:
- Formation and dissolution dates, origin
- Full lineup with instruments and tenure, including former members
- Discography split by type (studio album, EP, single, live, compilation)
- Related artists computed from our own genre data, each with a stated
  reason — never an external recommendation API, never an LLM guess
- Direct links out to five streaming services
- Sourced facts from Wikidata where present (see Known limitations)

**Cross-navigation.** The two surfaces are connected: a `/discover` result
links to that band's position in `/graph`, and a `/graph` genre links to
`/discover` scoped to it.

**Accounts.** Email/password auth via Supabase. Both surfaces require
sign-in. Which genres a user has opened, and which results they clicked
through to listen to, are recorded — as a personalisation signal for
possible future use, not as anything that changes what is shown today.

## The rules this product holds to

These are the constraints that shaped it and are worth preserving in any
future work:

- **the AI plans queries; it never answers them.** The model decomposes
  free text into a structured plan validated against real database
  vocabulary. Code executes the query and scores the results. Nothing shown
  to a user is generated prose about a band.
- **Sourced or absent.** A fact about a band traces to a specific claim in
  MusicBrainz or Wikidata. A fact we do not have is omitted, never
  invented to fill space.
- **Nothing in the catalog is hidden from the user.** No progression
  mechanic, no fog of war, no gating.
- **Link out, never play.** No audio playback or streaming embeds.

## Dataset

4,058 artists across 661 genres (20 top-level, then subgenres and
micro-genres), sourced from MusicBrainz. 3,951 artists have a genre
placement; 3,924 have a region; 3,508 have activity dates.

**~4,000 artists is a known scope limitation, not a defect.** Coverage
comes from MusicBrainz search results at seed time, so it skews toward
artists with a strong MusicBrainz presence and is not an exhaustive map of
any genre. Broadening it would require further ingestion work, which is not
planned.

## Known limitations

Stated plainly rather than framed as forthcoming work:

- **Sourced trivia is built but has no data.**
  `data/cleaning/enrich_band_trivia.py` and the `bands.trivia` column both
  exist and work, but the enrichment pass has never been run against the
  live database — 0 of 4,058 bands currently have trivia, so that section
  simply does not appear in the detail panel.
- **Descriptor tags are likewise empty.** The `descriptor_tags` column
  exists and the query planner can filter on mood descriptors, but 0 bands
  are tagged, so mood terms in a query currently contribute nothing to
  scoring.
- **Similar artists are only as good as the genre placement.** About 30% of
  the catalog is filed directly on a bare top-level genre ("Rock", "Jazz"),
  and for those artists related-artist results can only be broad. Bands
  placed on a subgenre or micro-genre get much sharper results.
- **Geography and era are query dimensions, not a visual interface.** You
  can ask for "Japanese noise rock from the 90s"; there is no map or
  timeline UI.
- **`/discover`'s description mode requires AI provider API credit.** Without
  it that mode returns a clean error. Lyric search and `/graph` are
  unaffected.
- **Lyric search requires a Genius API token.** Without it that mode
  returns a clean 503; the rest of the app is unaffected.

## Explicitly not part of this product

Not "later" — not part of it: audio playback or streaming embeds; public
self-serve signup; social features; real-time trending detection.
