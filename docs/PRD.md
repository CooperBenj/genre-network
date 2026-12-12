# Product

December 2026.

## Problem

"Rock" describes too much to be useful. Finding the narrower thing, then remembering what you found, takes more tabs than it should.

## Users

Someone who wants to find artists by style and keep a list. Also a recruiter with four minutes. Both need the same thing: it loads and signup works.

## In scope

- A genre tree, broad to narrow.
- Artist pages with outbound listen links.
- Name search across artists and genres.
- Accounts, saved artists, a listened flag, explored genres.

## Out of scope

Playback, 3D views, game mechanics, social features, AI search. Several were built. See [Decisions](DECISIONS.md).

## Done means

A new visitor can sign up, find an artist, save it, log out, log back in and still see it.

## Known limits

- No password reset.
- Email addresses are not verified.
- A hand-typed artist can be added twice.
- Artists whose names use non-Latin scripts are excluded. The interface is English only.
- "Best known first" counts MusicBrainz tag votes. It is a proxy, not a measurement of fame.
- Coverage is what was collected in July 2026. Nothing refreshes it.
