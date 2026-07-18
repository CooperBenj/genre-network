"""Pull a seed list of genres and their top artists from MusicBrainz.

Read-only exploration script: prints results to console so the data can be
eyeballed before anything is written to the database.

Usage:
    python data/ingestion/musicbrainz.py
"""

import time

import requests

MUSICBRAINZ_BASE_URL = "https://musicbrainz.org/ws/2/"
# MusicBrainz requires a descriptive User-Agent identifying the application.
USER_AGENT = "genre-network/0.1 (https://github.com/CooperBenj/genre-network)"

REQUEST_DELAY_SECONDS = 1
ARTISTS_PER_GENRE = 100

SEED_GENRES = [
    "Rock",
    "Electronic",
    "Jazz",
    "Hip-Hop",
    "Metal",
    "Classical",
    "Folk",
    "R&B",
    "Punk",
    "Ambient",
    "Country",
    "Reggae",
    "Blues",
    "Soul",
    "Pop",
    "Indie",
    "Alternative",
    "Funk",
    "Latin",
    "World",
]


def _mb_get(path: str, params: dict, max_attempts: int = 4) -> dict:
    """GET from MusicBrainz, backing off on 429/503 (their rate-limit responses)."""
    response = None
    for attempt in range(max_attempts):
        response = requests.get(
            f"{MUSICBRAINZ_BASE_URL}{path}",
            params={**params, "fmt": "json"},
            headers={"User-Agent": USER_AGENT},
            timeout=15,
        )
        if response.status_code in (429, 503) and attempt < max_attempts - 1:
            time.sleep(2**attempt)
            continue
        response.raise_for_status()
        return response.json()
    response.raise_for_status()
    return response.json()


def fetch_artists_for_genre(genre: str, limit: int = ARTISTS_PER_GENRE) -> list[dict]:
    """Fetch up to `limit` artists tagged with `genre` from MusicBrainz.

    Search results only prove the genre string appears somewhere in the
    artist's tags — verify against per-artist tag votes (fetch_artist_details)
    before treating the genre as the artist's actual genre.
    """
    data = _mb_get("artist", {"query": f'tag:"{genre}"', "limit": limit})
    return data.get("artists", [])


def fetch_artist_details(mbid: str) -> dict:
    """Fetch one artist with per-tag vote counts (`genres` + `tags` includes)."""
    return _mb_get(f"artist/{mbid}", {"inc": "genres+tags"})


def main() -> None:
    for genre in SEED_GENRES:
        print(f"\n=== {genre} ===")

        try:
            artists = fetch_artists_for_genre(genre)
        except requests.RequestException as exc:
            print(f"  error fetching artists: {exc}")
            time.sleep(REQUEST_DELAY_SECONDS)
            continue

        if not artists:
            print("  (no artists found)")

        for artist in artists:
            name = artist.get("name", "?")
            country = artist.get("country", "?")
            disambiguation = artist.get("disambiguation", "")
            score = artist.get("score", "?")
            suffix = f" — {disambiguation}" if disambiguation else ""
            print(f"  - {name} (country={country}, score={score}){suffix}")

        time.sleep(REQUEST_DELAY_SECONDS)


if __name__ == "__main__":
    main()
