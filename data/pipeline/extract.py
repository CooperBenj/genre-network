"""Extract: download each artist in artist_ids.txt from the MusicBrainz API.

Raw responses are saved untouched, one JSON file per artist, in the raw folder.
An artist already in the folder is skipped, so a rerun only fetches what is
missing. MusicBrainz allows about one request a second, so a full fetch of
4,000 artists takes a bit over an hour.
"""

import json
import time
import urllib.error
import urllib.request
from pathlib import Path

API = "https://musicbrainz.org/ws/2/artist/{id}?inc=genres+tags&fmt=json"
USER_AGENT = "GenreNetworkPipeline/1.0"
PAUSE_SECONDS = 1.1


def read_ids(path: Path) -> list[str]:
    return [line.strip() for line in path.read_text().splitlines() if line.strip()]


def fetch_one(artist_id: str, retries: int = 3) -> dict | None:
    """One artist's JSON, or None if MusicBrainz no longer has them."""
    request = urllib.request.Request(API.format(id=artist_id), headers={"User-Agent": USER_AGENT})
    for attempt in range(retries):
        try:
            with urllib.request.urlopen(request, timeout=30) as response:
                return json.load(response)
        except urllib.error.HTTPError as error:
            if error.code == 404:
                return None
            if error.code != 503 or attempt == retries - 1:
                raise
        except urllib.error.URLError:
            if attempt == retries - 1:
                raise
        time.sleep(PAUSE_SECONDS * (attempt + 2))
    return None


def extract(ids: list[str], raw_dir: Path, fetch=fetch_one, pause: float = PAUSE_SECONDS) -> dict:
    """Fetch every id not already in raw_dir. Returns counts for the run report."""
    raw_dir.mkdir(parents=True, exist_ok=True)
    missing = [i for i in ids if not (raw_dir / f"{i}.json").exists()]
    fetched, gone = 0, []
    for n, artist_id in enumerate(missing, 1):
        data = fetch(artist_id)
        if data is None:
            gone.append(artist_id)
        else:
            (raw_dir / f"{artist_id}.json").write_text(json.dumps(data, ensure_ascii=False))
            fetched += 1
        if n % 100 == 0:
            print(f"  extract: {n}/{len(missing)}")
        if n < len(missing):
            time.sleep(pause)
    return {"requested": len(ids), "already_cached": len(ids) - len(missing), "fetched": fetched, "not_found": gone}
