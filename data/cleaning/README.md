# data/cleaning

Entity resolution and genre reconciliation across sources (Claude-assisted). Output: deduplicated rows ready for Postgres.

## Scripts

- `clean_artists.py` — drops placeholder/junk artists and over-tagged artists,
  then assigns each artist the genre backed by their MusicBrainz tag *votes*
  (top-2 rule), not just search-result membership.
- `genre_confidence.py` — pure scoring module: how well an artist's per-tag
  vote counts support a genre placement (0–1). Shared by the seed scripts and
  the re-clean pass.
- `reclean_genres.py` — `fetch | report | apply` phases to re-verify every
  existing band's placement against tag votes, print the before/after diff,
  and reassign/remove clearly wrong ones. Caches MusicBrainz responses in
  `.mb_cache/` (gitignored). Optional Discogs cross-check via `DISCOGS_TOKEN`.
- `audit_genre_names.py` — read-only audit of genre (and band) names for
  encoding damage, junk, and near-duplicates. Prints suspects; never deletes.
