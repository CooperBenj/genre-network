# Product

December 2026.

## Problem

"Rock" describes too much to be useful. Finding the narrower thing, then remembering what you found, takes more tabs than it should.

## Users

Someone who wants to find artists by style and keep a list. Also a first-time visitor with four minutes. Both need the same thing: it loads and signup works.

## In scope

- A genre tree, broad to narrow.
- Artist pages with outbound listen links.
- Name search across artists and genres.
- AI search: describe music in a sentence, see how it was read, get real catalog artists with reasons. Signed in, 20 a day.
- Accounts, saved artists, a listened flag, explored genres, AI search history.

## Out of scope

Playback, 3D views, game mechanics, social features, lyric search. Several were built. See [Decisions](DECISIONS.md).

## Done means

A new visitor can sign up, find an artist, save it, log out, log back in and still see it.

## Known limits

- No password reset.
- Email addresses are not verified.
- A hand-typed artist can be added twice.
- Artists whose names use non-Latin scripts are excluded. The interface is English only.
- "Best known first" counts MusicBrainz tag votes. It is a proxy, not a measurement of fame.
- Coverage is the 4,058 artists in `artist_ids.txt`. The pipeline refreshes them, but only when someone runs it.
- AI search can only be as specific as the catalog's tags. It cannot know what an artist sounds like beyond them.
