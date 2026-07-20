"""Shared read-only access to the MusicBrainz response cache built by
reclean_genres.py's `fetch` phase (data/cleaning/.mb_cache/, gitignored).

life-span, area/country, and tags are all present on the base artist
response reclean_genres.py already fetches (inc=genres+tags) — no extra
network calls are needed to derive era, region, or descriptor tags from it.
"""

import json
from pathlib import Path

CACHE_DIR = Path(__file__).resolve().parent / ".mb_cache"


def cache_path(mbid: str) -> Path:
    return CACHE_DIR / f"{mbid}.json"


def load_cached(mbid: str) -> dict | None:
    path = cache_path(mbid)
    if not path.exists():
        return None
    try:
        return json.loads(path.read_text())
    except json.JSONDecodeError:
        return None
