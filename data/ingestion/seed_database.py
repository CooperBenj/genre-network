"""Seed Supabase Postgres with cleaned MusicBrainz genres and artists.

Runs the full clean pipeline from data/cleaning/clean_artists.py (which itself
re-fetches from data/ingestion/musicbrainz.py), then:
  - checks whether the genres/bands tables exist; if not, prints the SQL to
    create them and stops (supabase-py is a REST client with no DDL support,
    so table creation happens once, by hand, in the Supabase SQL editor)
  - inserts the 20 seed genres, skipping ones that already exist
  - inserts the cleaned artists as bands linked to their genre, skipping ones
    that already exist (matched by musicbrainz_id)
  - prints a summary of what was inserted vs skipped

Schema (intentionally simpler than docs/DATA_DICTIONARY.md for this MVP seed
step — one genre per band, no band_genre join table yet):
    genres(id uuid pk, name text unique)
    bands(id uuid pk, name text, country text, musicbrainz_id text unique,
          genre_id uuid references genres(id))

Requires backend/.env to define:
    SUPABASE_URL   - project REST URL
    SUPABASE_KEY   - key with insert rights on genres/bands

Usage:
    python data/ingestion/seed_database.py
"""

import os
import sys
from pathlib import Path

from dotenv import load_dotenv
from supabase import create_client

INGESTION_DIR = Path(__file__).resolve().parent
CLEANING_DIR = INGESTION_DIR.parent / "cleaning"
sys.path.insert(0, str(INGESTION_DIR))
sys.path.insert(0, str(CLEANING_DIR))

from clean_artists import (  # noqa: E402
    fetch_raw_artist_genre_rows,
    filter_junk,
    filter_overtagged,
    pick_best_genre,
)
from musicbrainz import SEED_GENRES  # noqa: E402

BACKEND_ENV_PATH = INGESTION_DIR.parent.parent / "backend" / ".env"
load_dotenv(BACKEND_ENV_PATH)

CREATE_TABLES_SQL = """
CREATE EXTENSION IF NOT EXISTS pgcrypto;

CREATE TABLE IF NOT EXISTS genres (
    id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    name text UNIQUE NOT NULL
);

CREATE TABLE IF NOT EXISTS bands (
    id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    name text NOT NULL,
    country text,
    musicbrainz_id text UNIQUE,
    genre_id uuid REFERENCES genres(id)
);
"""


def get_cleaned_artists() -> list[dict]:
    raw_rows = fetch_raw_artist_genre_rows()
    after_junk, _ = filter_junk(raw_rows)
    after_overtag, _ = filter_overtagged(after_junk)
    return pick_best_genre(after_overtag)


def tables_exist(client) -> bool:
    try:
        client.table("genres").select("id").limit(1).execute()
        client.table("bands").select("id").limit(1).execute()
    except Exception:
        return False
    return True


def seed_genres(client) -> dict[str, str]:
    """Insert any seed genres missing from the table. Returns name -> id map."""
    existing = client.table("genres").select("id, name").execute().data
    name_to_id = {row["name"]: row["id"] for row in existing}

    to_insert = [{"name": name} for name in SEED_GENRES if name not in name_to_id]
    inserted = []
    if to_insert:
        inserted = client.table("genres").insert(to_insert).execute().data
        for row in inserted:
            name_to_id[row["name"]] = row["id"]

    skipped = len(SEED_GENRES) - len(to_insert)
    print(f"Genres: inserted {len(inserted)}, skipped {skipped} (already existed).")
    return name_to_id


def seed_bands(
    client, cleaned_artists: list[dict], genre_name_to_id: dict[str, str]
) -> None:
    """Insert cleaned artists as bands, skipping ones already present by musicbrainz_id."""
    existing = client.table("bands").select("musicbrainz_id").execute().data
    existing_mbids = {
        row["musicbrainz_id"] for row in existing if row["musicbrainz_id"]
    }

    try:
        client.table("bands").select("genre_confidence").limit(1).execute()
        has_confidence = True
    except Exception:
        has_confidence = False

    to_insert = []
    skipped_no_mbid = 0
    skipped_existing = 0
    for artist in cleaned_artists:
        mbid = artist.get("mbid")
        if not mbid:
            skipped_no_mbid += 1
            continue
        if mbid in existing_mbids:
            skipped_existing += 1
            continue

        genre_id = genre_name_to_id.get(artist["genre"])
        if genre_id is None:
            continue

        row = {
            "name": artist["name"],
            "country": artist["country"] if artist["country"] != "?" else None,
            "musicbrainz_id": mbid,
            "genre_id": genre_id,
        }
        if has_confidence and artist.get("confidence") is not None:
            row["genre_confidence"] = artist["confidence"]
        to_insert.append(row)

    inserted = []
    if to_insert:
        inserted = client.table("bands").insert(to_insert).execute().data

    print(
        f"Bands: inserted {len(inserted)}, skipped {skipped_existing} (already existed), "
        f"skipped {skipped_no_mbid} (missing MusicBrainz id)."
    )


def main() -> None:
    supabase_url = os.environ["SUPABASE_URL"]
    supabase_key = os.environ["SUPABASE_KEY"]
    client = create_client(supabase_url, supabase_key)

    if not tables_exist(client):
        print(
            "genres/bands tables not found. Run this once in the Supabase SQL editor:\n"
        )
        print(CREATE_TABLES_SQL)
        print("Then re-run this script to seed data.")
        return

    print("Running clean pipeline (re-fetches from MusicBrainz)...")
    cleaned_artists = get_cleaned_artists()
    print(f"{len(cleaned_artists)} cleaned artists ready to seed.\n")

    genre_name_to_id = seed_genres(client)
    seed_bands(client, cleaned_artists, genre_name_to_id)


if __name__ == "__main__":
    main()
