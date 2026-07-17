"""Backfill bands.popularity from MusicBrainz search scores.

Re-runs the seed-genre artist queries (data/ingestion/musicbrainz.py) and
writes each artist's best (highest) search score to bands.popularity, matched
by musicbrainz_id. Score is a prominence proxy (0-100) that drives the
surface-to-deep placement of artifacts in the frontend descent view; the
deferred Last.fm/Wikidata enrichment (docs/PRD.md § Next Phase) is the
planned upgrade to true listener-based popularity.

Bands not returned by any query keep popularity NULL and render as the
deepest tier ("LOST") in the UI.

Requires bands.popularity to exist (see below) and backend/.env credentials:
    ALTER TABLE bands ADD COLUMN IF NOT EXISTS popularity int;

Usage:
    python data/ingestion/backfill_popularity.py
"""

import os
import sys
import time
from pathlib import Path

from dotenv import load_dotenv
from supabase import create_client

INGESTION_DIR = Path(__file__).resolve().parent
sys.path.insert(0, str(INGESTION_DIR))

from musicbrainz import (  # noqa: E402
    REQUEST_DELAY_SECONDS,
    SEED_GENRES,
    fetch_artists_for_genre,
)

BACKEND_ENV_PATH = INGESTION_DIR.parent.parent / "backend" / ".env"
load_dotenv(BACKEND_ENV_PATH)


def has_popularity_column(client) -> bool:
    try:
        client.table("bands").select("popularity").limit(1).execute()
    except Exception:
        return False
    return True


def collect_scores() -> dict[str, int]:
    """Best MusicBrainz search score seen per artist mbid across all genres."""
    scores: dict[str, int] = {}
    for genre in SEED_GENRES:
        print(f"  querying {genre}...")
        try:
            artists = fetch_artists_for_genre(genre)
        except Exception as exc:  # noqa: BLE001 - log and continue per genre
            print(f"  warning: failed to fetch '{genre}': {exc}")
            artists = []
        for artist in artists:
            mbid = artist.get("id")
            try:
                score = int(artist.get("score", 0))
            except (TypeError, ValueError):
                score = 0
            if mbid and score > scores.get(mbid, -1):
                scores[mbid] = score
        time.sleep(REQUEST_DELAY_SECONDS)
    return scores


def main() -> None:
    client = create_client(os.environ["SUPABASE_URL"], os.environ["SUPABASE_KEY"])

    if not has_popularity_column(client):
        print(
            "bands.popularity column not found. Run this once in the Supabase SQL editor:\n"
        )
        print("ALTER TABLE bands ADD COLUMN IF NOT EXISTS popularity int;\n")
        print("Then re-run this script.")
        return

    print(f"Collecting scores from MusicBrainz for {len(SEED_GENRES)} genres...")
    scores = collect_scores()
    print(f"Collected scores for {len(scores)} artists.\n")

    # Page past PostgREST's 1000-row default cap.
    bands = []
    page_size = 1000
    start = 0
    while True:
        page = (
            client.table("bands")
            .select("id, musicbrainz_id, popularity")
            .order("id")
            .range(start, start + page_size - 1)
            .execute()
            .data
        )
        bands.extend(page)
        if len(page) < page_size:
            break
        start += page_size
    updated = 0
    unmatched = 0
    for band in bands:
        score = scores.get(band["musicbrainz_id"])
        if score is None:
            unmatched += 1
            continue
        if band["popularity"] == score:
            continue
        client.table("bands").update({"popularity": score}).eq(
            "id", band["id"]
        ).execute()
        updated += 1

    print(
        f"Updated {updated} of {len(bands)} bands; {unmatched} had no score (stay NULL/LOST)."
    )


if __name__ == "__main__":
    main()
