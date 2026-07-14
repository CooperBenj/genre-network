# Data Dictionary

Reflects the schema actually created in Supabase as of Phase 1/2. `band_genre`
and `popularity_signals` are the planned Phase 3/4 shape and are not yet
implemented — bands currently reference a single genre directly via
`genre_id` rather than through a join table.

## genres
3-level hierarchy: Genre (level 1, top-level) → Subgenre (level 2) → Micro-genre (level 3),
via the self-referencing `parent_genre_id`. Level 1 genres have `parent_genre_id` null;
level 2/3 rows point at their parent's `id`. Populated by
`data/ingestion/seed_genre_tree.py`, which generates subgenres/micro-genres per
top-level genre via the Claude API — see that script for the US-focus/global-flagging
behavior (the global flag is reporting-only, not persisted here).

| Field | Type | Meaning | Source |
|---|---|---|---|
| id | uuid, primary key | Generated | Generated |
| name | text, unique | Genre/subgenre/micro-genre name | Seed taxonomy + Claude-generated tree |
| parent_genre_id | uuid, references genres(id), nullable | Parent in the hierarchy; null for top-level genres | Generated |

## bands
| Field | Type | Meaning | Source |
|---|---|---|---|
| id | uuid, primary key | Generated | Generated |
| name | text | Band name | Cross-source resolution |
| country | text | Country of origin | MusicBrainz |
| musicbrainz_id | text, unique | External ID | MusicBrainz |
| genre_id | uuid, references genres(id) | Assigned genre | Inference step |

## band_genre (planned, not yet implemented)
| Field | Meaning | Source |
|---|---|---|
| band_id | FK to bands | |
| genre_id | FK to genres | |
| confidence | Genre-placement certainty | Inference step |

## popularity_signals (planned, not yet implemented)
| Field | Meaning | Source |
|---|---|---|
| band_id | FK to bands | |
| source | Signal origin | Last.fm / Reddit / MusicBrainz |
| value | Raw metric at capture | Source API |
| captured_at | Timestamp | Generated |
