# Data Dictionary

## bands
| Field | Meaning | Source |
|---|---|---|
| id | Primary key | Generated |
| canonical_name | Reconciled band name | Cross-source resolution |
| musicbrainz_id | External ID | MusicBrainz |
| aliases | Alternate names across sources | All sources |

## genres
| Field | Meaning | Source |
|---|---|---|
| id | Primary key | Generated |
| name | Genre/subgenre name | Seed taxonomy + refinement |
| parent_genre_id | Parent in tree | Seed taxonomy |
| depth | Levels from root | Derived |

## band_genre
| Field | Meaning | Source |
|---|---|---|
| band_id | FK to bands | |
| genre_id | FK to genres | |
| confidence | Genre-placement certainty | Inference step |

## popularity_signals
| Field | Meaning | Source |
|---|---|---|
| band_id | FK to bands | |
| source | Signal origin | Last.fm / Reddit / MusicBrainz |
| value | Raw metric at capture | Source API |
| captured_at | Timestamp | Generated |
