"""Load the raw MusicBrainz artist files into the warehouse (raw.mb_artist).

    python3 data/pipeline/load_artists.py [--raw-dir data/raw/musicbrainz]

Run after extract (run.py) has downloaded artists. Unchanged files add nothing,
so this is safe to run every time; an artist whose MusicBrainz data changed
gets a new version row and the old one is kept.
"""

import argparse
import json
from pathlib import Path

from db import ROOT, connect, payload_hash, tracked_run
from extract import read_ids
from warehouse import load_raw

HERE = Path(__file__).resolve().parent


def main() -> None:
    parser = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    parser.add_argument("--raw-dir", type=Path, default=ROOT / "data" / "raw" / "musicbrainz")
    args = parser.parse_args()

    records, missing = [], 0
    for artist_id in read_ids(HERE / "artist_ids.txt"):
        path = args.raw_dir / f"{artist_id}.json"
        if not path.exists():
            missing += 1
            continue
        payload = json.loads(path.read_text())
        records.append((artist_id, payload_hash(payload), payload))

    with connect() as conn, tracked_run(conn, "load_artists", {"raw_dir": str(args.raw_dir)}) as run:
        loaded = load_raw(conn, "raw.mb_artist", "artist_id", records, run["run_id"])
        run.update(files=len(records), missing_files=missing, **loaded)
    print(run)


if __name__ == "__main__":
    main()
