"""Seed bands into subgenre and micro-genre strata from MusicBrainz.

The original seed only attached artists to the 20 top-level genres, which
left every deeper gallery in the descent UI empty — breaking the product's
core "dig deeper for rarer artists" promise. This script queries MusicBrainz
by tag for every level-2 subgenre and level-3 micro-genre in the database
and inserts artists that aren't already present (matched by musicbrainz_id),
carrying the search score into bands.popularity.

Pull sizes are deliberately tiered so depth correlates with obscurity:
level 2 pulls fewer artists than the surface, level 3 fewer still.

Requires backend/.env credentials. Respects MusicBrainz's 1 req/sec limit;
a full run over ~640 genres takes roughly 12 minutes.

Usage:
    python data/ingestion/seed_deep_strata.py
"""

import os
import sys
import time
from pathlib import Path

from dotenv import load_dotenv
from supabase import create_client

INGESTION_DIR = Path(__file__).resolve().parent
CLEANING_DIR = INGESTION_DIR.parent / "cleaning"
sys.path.insert(0, str(INGESTION_DIR))
sys.path.insert(0, str(CLEANING_DIR))

from clean_artists import is_junk_name  # noqa: E402
from musicbrainz import REQUEST_DELAY_SECONDS, fetch_artists_for_genre  # noqa: E402

BACKEND_ENV_PATH = INGESTION_DIR.parent.parent / "backend" / ".env"
load_dotenv(BACKEND_ENV_PATH)

ARTISTS_PER_SUBGENRE = 25
ARTISTS_PER_MICROGENRE = 8


def fetch_all_rows(client, table: str, columns: str) -> list[dict]:
    rows: list[dict] = []
    page_size = 1000
    start = 0
    while True:
        page = (
            client.table(table)
            .select(columns)
            .order("id")
            .range(start, start + page_size - 1)
            .execute()
            .data
        )
        rows.extend(page)
        if len(page) < page_size:
            break
        start += page_size
    return rows


def genre_levels(genres: list[dict]) -> dict[str, int]:
    by_id = {g["id"]: g for g in genres}
    levels: dict[str, int] = {}

    def level_of(genre_id: str) -> int:
        if genre_id in levels:
            return levels[genre_id]
        genre = by_id.get(genre_id)
        level = (
            1
            if not genre or not genre["parent_genre_id"]
            else min(level_of(genre["parent_genre_id"]) + 1, 3)
        )
        levels[genre_id] = level
        return level

    for genre in genres:
        level_of(genre["id"])
    return levels


def main() -> None:
    client = create_client(os.environ["SUPABASE_URL"], os.environ["SUPABASE_KEY"])

    genres = fetch_all_rows(client, "genres", "id, name, parent_genre_id")
    levels = genre_levels(genres)
    existing = {
        row["musicbrainz_id"]
        for row in fetch_all_rows(client, "bands", "id, musicbrainz_id")
        if row["musicbrainz_id"]
    }
    print(f"{len(genres)} genres, {len(existing)} bands already present.")

    targets = [g for g in genres if levels[g["id"]] in (2, 3)]
    print(f"Seeding {len(targets)} deep-strata genres...\n")

    inserted_total = 0
    for i, genre in enumerate(targets, 1):
        limit = (
            ARTISTS_PER_SUBGENRE if levels[genre["id"]] == 2 else ARTISTS_PER_MICROGENRE
        )
        try:
            artists = fetch_artists_for_genre(genre["name"], limit=limit)
        except Exception as exc:  # noqa: BLE001 - log and continue per genre
            print(f"  [{i}/{len(targets)}] {genre['name']}: fetch failed ({exc})")
            time.sleep(REQUEST_DELAY_SECONDS)
            continue

        to_insert = []
        for artist in artists:
            mbid = artist.get("id")
            name = artist.get("name", "")
            if not mbid or mbid in existing or is_junk_name(name):
                continue
            try:
                score = int(artist.get("score", 0))
            except (TypeError, ValueError):
                score = None
            to_insert.append(
                {
                    "name": name,
                    "country": artist.get("country") or None,
                    "musicbrainz_id": mbid,
                    "genre_id": genre["id"],
                    "popularity": score,
                }
            )
            existing.add(mbid)

        if to_insert:
            client.table("bands").insert(to_insert).execute()
            inserted_total += len(to_insert)
        if i % 25 == 0 or to_insert:
            print(f"  [{i}/{len(targets)}] {genre['name']}: +{len(to_insert)}")
        time.sleep(REQUEST_DELAY_SECONDS)

    print(f"\nInserted {inserted_total} deep-strata bands.")


if __name__ == "__main__":
    main()
