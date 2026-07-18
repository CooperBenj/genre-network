"""Clean raw MusicBrainz artist/genre tag data before it touches Postgres.

Re-fetches the same seed-genre data as data/ingestion/musicbrainz.py, then:
  - drops MusicBrainz placeholder artists ("Various Artists", "[unknown]", ...)
  - drops artists tagged under 5+ different genres (too broadly tagged to be
    useful for placing them in the genre tree)
  - collapses each remaining artist down to their single best genre, verified
    against the artist's actual per-tag vote counts: the genre must be one of
    the artist's top-2 most-voted tags (see genre_confidence.py), otherwise
    the artist is dropped. Search score alone is NOT trusted — it measures
    query relevance, not tag weight, which is how mainstream artists ended up
    under unrelated genres.

The vote check costs one extra MusicBrainz lookup per artist (1 req/sec).

Read-only: prints the cleaned results to console, no database writes.

Usage:
    python data/cleaning/clean_artists.py
"""

import sys
import time
from collections import defaultdict
from pathlib import Path

import requests

INGESTION_DIR = Path(__file__).resolve().parent.parent / "ingestion"
sys.path.insert(0, str(INGESTION_DIR))

from genre_confidence import (  # noqa: E402
    CONF_TOP2,
    normalize_name,
    weighted_tags,
)
from musicbrainz import (  # noqa: E402
    REQUEST_DELAY_SECONDS,
    SEED_GENRES,
    fetch_artist_details,
    fetch_artists_for_genre,
)

JUNK_NAMES = {"Various Artists", "[unknown]", "[traditional]"}
OVERTAG_THRESHOLD = 5  # artists tagged under this many+ genres are dropped


def _as_int(value, default: int = 0) -> int:
    try:
        return int(value)
    except (TypeError, ValueError):
        return default


def fetch_raw_artist_genre_rows() -> list[dict]:
    """Re-fetch artist/genre rows from MusicBrainz, one row per (genre, artist)."""
    rows = []
    for genre in SEED_GENRES:
        try:
            artists = fetch_artists_for_genre(genre)
        except requests.RequestException as exc:
            print(f"  warning: failed to fetch '{genre}': {exc}")
            artists = []

        for artist in artists:
            rows.append(
                {
                    "genre": genre,
                    "name": artist.get("name", "?"),
                    "score": _as_int(artist.get("score")),
                    "country": artist.get("country", "?"),
                    "mbid": artist.get("id", ""),
                }
            )
        time.sleep(REQUEST_DELAY_SECONDS)
    return rows


def is_junk_name(name: str) -> bool:
    if name in JUNK_NAMES or name.startswith("["):
        return True
    # Names with no letters or digits at all ("... / ... / ...") are data
    # noise, not artists.
    return not any(ch.isalpha() or ch.isdigit() for ch in name)


def filter_junk(rows: list[dict]) -> tuple[list[dict], int]:
    before = {r["name"] for r in rows}
    kept = [r for r in rows if not is_junk_name(r["name"])]
    after = {r["name"] for r in kept}
    return kept, len(before) - len(after)


def filter_overtagged(
    rows: list[dict], threshold: int = OVERTAG_THRESHOLD
) -> tuple[list[dict], int]:
    genres_by_name: dict[str, set] = defaultdict(set)
    for r in rows:
        genres_by_name[r["name"]].add(r["genre"])

    before = {r["name"] for r in rows}
    kept = [r for r in rows if len(genres_by_name[r["name"]]) < threshold]
    after = {r["name"] for r in kept}
    return kept, len(before) - len(after)


def pick_best_genre(rows: list[dict]) -> list[dict]:
    """Collapse rows to one per artist, verified against per-tag vote counts.

    For each artist, fetch their actual tag votes and keep them only if one
    of the seed genres is among their top-2 most-voted tags — assigning that
    genre, with a `confidence` field. Artists whose vote data doesn't back
    any seed genre (or who have no votes at all) are dropped.
    """
    genre_by_norm = {normalize_name(g): g for g in SEED_GENRES}

    candidates: dict[str, dict] = {}
    for r in rows:
        current = candidates.get(r["mbid"])
        if current is None or r["score"] > current["score"]:
            candidates[r["mbid"]] = r

    verified: list[dict] = []
    for mbid, row in candidates.items():
        if not mbid:
            continue
        try:
            artist = fetch_artist_details(mbid)
        except Exception as exc:  # noqa: BLE001 - log and skip per artist
            print(f"  warning: tag lookup failed for {row['name']}: {exc}")
            time.sleep(REQUEST_DELAY_SECONDS)
            continue
        time.sleep(REQUEST_DELAY_SECONDS)

        for tag, _count in weighted_tags(artist)[:2]:
            genre = genre_by_norm.get(tag)
            if genre:
                verified.append({**row, "genre": genre, "confidence": CONF_TOP2})
                break

    return sorted(verified, key=lambda r: (-r["score"], r["name"]))


def main() -> None:
    print(
        f"Fetching artist/genre tag data from MusicBrainz for {len(SEED_GENRES)} genres..."
    )
    raw_rows = fetch_raw_artist_genre_rows()
    raw_unique = len({r["name"] for r in raw_rows})
    print(f"Fetched {len(raw_rows)} artist-genre rows ({raw_unique} unique artists).\n")

    after_junk, removed_junk = filter_junk(raw_rows)
    print(
        f"Removed {removed_junk} placeholder/junk artists (e.g. 'Various Artists', '[unknown]')."
    )

    after_overtag, removed_overtag = filter_overtagged(after_junk)
    print(
        f"Removed {removed_overtag} artists tagged under {OVERTAG_THRESHOLD}+ "
        "different genres (too broadly tagged)."
    )

    cleaned = pick_best_genre(after_overtag)
    print(
        f"\n{len(cleaned)} artists remain out of {raw_unique} unique artists fetched.\n"
    )

    print("=== Cleaned Artists (best genre by highest score) ===")
    for row in cleaned:
        print(
            f"  - {row['name']} -> {row['genre']} "
            f"(score={row['score']}, country={row['country']})"
        )


if __name__ == "__main__":
    main()
