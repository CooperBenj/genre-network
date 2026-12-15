"""Run the catalog pipeline: extract -> transform -> check -> load.

    python3 data/pipeline/run.py                 # fetch anything missing, then build
    python3 data/pipeline/run.py --offline       # build from the raw folder only
    python3 data/pipeline/run.py --raw-dir PATH  # use raw files kept somewhere else

Writes frontend/src/data/catalog.json (what the site serves) and
data/pipeline/last_run.json (what happened: counts, quarantine, gate results).
If any quality gate fails, the catalog is left untouched and the exit code is 1.
Standard library only.
"""

import argparse
import json
import sys
import time
from datetime import datetime, timezone
from pathlib import Path

from checks import run_checks
from extract import extract, read_ids
from transform import load_tree, transform

HERE = Path(__file__).resolve().parent
ROOT = HERE.parents[1]
DEFAULT_RAW = ROOT / "data" / "raw" / "musicbrainz"
CATALOG = ROOT / "frontend" / "src" / "data" / "catalog.json"
REPORT = HERE / "last_run.json"


def main() -> int:
    parser = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    parser.add_argument("--raw-dir", type=Path, default=DEFAULT_RAW)
    parser.add_argument("--offline", action="store_true", help="skip the MusicBrainz download")
    args = parser.parse_args()
    started = time.monotonic()
    ids = read_ids(HERE / "artist_ids.txt")

    # Extract
    if args.offline:
        extracted = {"skipped": True}
    else:
        print(f"extract: {len(ids)} artists into {args.raw_dir}")
        extracted = extract(ids, args.raw_dir)

    # Transform
    raw, unreadable = [], []
    for artist_id in ids:
        path = args.raw_dir / f"{artist_id}.json"
        try:
            raw.append(json.loads(path.read_text()))
        except (OSError, json.JSONDecodeError) as error:
            unreadable.append({"id": artist_id, "name": None, "reason": f"raw file unusable: {type(error).__name__}"})
    catalog, quarantine = transform(raw, load_tree(HERE / "tree.txt"))
    quarantine = unreadable + quarantine

    # Check
    gates = run_checks(catalog, raw_count=len(raw))
    passed = all(g["passed"] for g in gates)

    # Load
    if passed:
        CATALOG.parent.mkdir(parents=True, exist_ok=True)
        CATALOG.write_text(json.dumps(catalog, ensure_ascii=False, separators=(",", ":")))

    reasons: dict[str, int] = {}
    for q in quarantine:
        reasons[q["reason"]] = reasons.get(q["reason"], 0) + 1
    report = {
        "finished_at": datetime.now(timezone.utc).isoformat(timespec="seconds"),
        "seconds": round(time.monotonic() - started, 1),
        "extract": extracted,
        "transform": {
            "raw_records": len(raw),
            "artists": len(catalog["artists"]),
            "genres": len(catalog["genres"]),
            "quarantined": len(quarantine),
            "quarantine_reasons": reasons,
        },
        "gates": gates,
        "loaded": passed,
        "catalog_kb": CATALOG.stat().st_size // 1024 if passed else None,
        "quarantine": quarantine,
    }
    REPORT.write_text(json.dumps(report, ensure_ascii=False, indent=2) + "\n")

    for g in gates:
        print(f"  {'PASS' if g['passed'] else 'FAIL'}  {g['gate']}: {g['detail']}")
    t = report["transform"]
    print(f"{t['artists']} artists, {t['genres']} genres, {t['quarantined']} quarantined {reasons}")
    print("catalog written" if passed else "a gate failed: catalog NOT written")
    return 0 if passed else 1


if __name__ == "__main__":
    sys.exit(main())
