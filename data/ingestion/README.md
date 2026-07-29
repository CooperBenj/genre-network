# data/ingestion

Scheduled pulls from MusicBrainz, Last.fm, Discogs, Spotify, Reddit, and YouTube. One script per source, sharing a common rate-limit/cache layer.

Genre assignment rule: tag *search* membership is never trusted on its own —
every candidate's placement is verified against the artist's per-tag vote
counts (`data/cleaning/genre_confidence.py`, top-2 rule) before insert, and
the resulting confidence is stored in `bands.genre_confidence` where the
column exists. See `seed_database.py` (surface seed via the clean pipeline)
and `seed_subgenre_bands.py` (sub/micro-genre seed).
