"""Re-verify every band's genre placement against MusicBrainz tag votes.

The original seeds assigned genres from tag *search* results, which match any
artist ever tagged with the genre string regardless of vote weight — so
heavily cross-tagged mainstream artists landed in unrelated genres. This
script rescores every existing placement with data/cleaning/genre_confidence.py
and fixes the clearly wrong ones.

Three phases (cache lives in data/cleaning/.mb_cache/, gitignored):

  python data/cleaning/reclean_genres.py fetch
      Download per-artist tag votes (inc=genres+tags) for every band into the
      cache. Rate-limited to 1 req/sec — a full cold run over ~4k bands takes
      ~70 minutes. Resumable; already-cached artists are skipped.

  python data/cleaning/reclean_genres.py report
      Score every placement from the cache and print the full before/after
      diff (reassignments, removals, review flags) without writing anything.

  python data/cleaning/reclean_genres.py apply
      Same scoring, then write the changes to Supabase: reassign bands whose
      top-voted tags map to a different genre in our tree, null out placements
      the tag data contradicts outright, and persist per-band confidence to
      bands.genre_confidence when that column exists (prints the ALTER TABLE
      to run in the Supabase SQL editor when it doesn't).

Optional second signal: set DISCOGS_TOKEN in backend/.env to cross-check
flagged bands against Discogs genres/styles — when Discogs supports the
current placement that MusicBrainz contradicts, the band is flagged for
review instead of auto-changed. Without a token this check is skipped.

Requires backend/.env with SUPABASE_URL / SUPABASE_KEY.
"""

import json
import os
import sys
import time
from pathlib import Path

import requests
from dotenv import load_dotenv
from supabase import create_client

CLEANING_DIR = Path(__file__).resolve().parent
INGESTION_DIR = CLEANING_DIR.parent / "ingestion"
sys.path.insert(0, str(CLEANING_DIR))
sys.path.insert(0, str(INGESTION_DIR))

from genre_confidence import (  # noqa: E402
    MIN_KEEP_CONFIDENCE,
    GenreTree,
    normalize_name,
    propose_genre,
    score_assignment,
    weighted_tags,
)
from musicbrainz import REQUEST_DELAY_SECONDS, fetch_artist_details  # noqa: E402

BACKEND_ENV_PATH = CLEANING_DIR.parent.parent / "backend" / ".env"
load_dotenv(BACKEND_ENV_PATH)

CACHE_DIR = CLEANING_DIR / ".mb_cache"
PAGE_SIZE = 1000
UPDATE_CHUNK = 200
# Contradicted placements at/below this confidence with no reassign target
# get their genre_id removed rather than left misfiled.
REMOVE_CONFIDENCE = 0.2

ADD_CONFIDENCE_COLUMN_SQL = (
    "ALTER TABLE bands ADD COLUMN IF NOT EXISTS genre_confidence real;"
)

DISCOGS_TOKEN = os.environ.get("DISCOGS_TOKEN")


def get_client():
    return create_client(os.environ["SUPABASE_URL"], os.environ["SUPABASE_KEY"])


def fetch_all_rows(client, table: str, columns: str) -> list[dict]:
    rows: list[dict] = []
    start = 0
    while True:
        page = (
            client.table(table)
            .select(columns)
            .order("id")
            .range(start, start + PAGE_SIZE - 1)
            .execute()
            .data
        )
        rows.extend(page)
        if len(page) < PAGE_SIZE:
            break
        start += PAGE_SIZE
    return rows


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


def cmd_fetch() -> None:
    client = get_client()
    bands = fetch_all_rows(client, "bands", "id, name, musicbrainz_id")
    CACHE_DIR.mkdir(exist_ok=True)

    todo = [
        b
        for b in bands
        if b["musicbrainz_id"] and load_cached(b["musicbrainz_id"]) is None
    ]
    print(
        f"{len(bands)} bands; {len(bands) - len(todo)} already cached, {len(todo)} to fetch."
    )

    fetched = failed = 0
    for i, band in enumerate(todo, 1):
        mbid = band["musicbrainz_id"]
        try:
            data = fetch_artist_details(mbid)
        except requests.HTTPError as exc:
            status = exc.response.status_code if exc.response is not None else "?"
            # Cache 4xx (deleted/merged artists) so re-runs don't refetch them.
            if isinstance(status, int) and 400 <= status < 500:
                data = {"_error": status}
            else:
                print(
                    f"  [{i}/{len(todo)}] {band['name']}: HTTP {status}, will retry next run"
                )
                failed += 1
                time.sleep(REQUEST_DELAY_SECONDS)
                continue
        except requests.RequestException as exc:
            print(f"  [{i}/{len(todo)}] {band['name']}: {exc}")
            failed += 1
            time.sleep(REQUEST_DELAY_SECONDS)
            continue

        cache_path(mbid).write_text(json.dumps(data))
        fetched += 1
        if i % 100 == 0:
            print(f"  [{i}/{len(todo)}] cached {fetched}, failed {failed}")
        time.sleep(REQUEST_DELAY_SECONDS)

    print(f"Done: cached {fetched}, failed {failed} (re-run to retry failures).")


def discogs_genres_for(name: str) -> set[str] | None:
    """Genres+styles Discogs lists for this artist name, or None if unavailable."""
    if not DISCOGS_TOKEN:
        return None
    try:
        response = requests.get(
            "https://api.discogs.com/database/search",
            params={"q": name, "type": "artist", "per_page": 3, "token": DISCOGS_TOKEN},
            headers={"User-Agent": "genre-network/0.1"},
            timeout=10,
        )
        response.raise_for_status()
        results = response.json().get("results", [])
    except requests.RequestException:
        return None
    names: set[str] = set()
    for result in results:
        for field in ("genre", "style"):
            names.update(normalize_name(g) for g in result.get(field) or [])
    return names or None


def build_proposals(client) -> dict:
    genres = fetch_all_rows(client, "genres", "id, name, parent_genre_id")
    bands = fetch_all_rows(client, "bands", "id, name, musicbrainz_id, genre_id")
    tree = GenreTree(genres)

    keep, unknown, unfetched = [], [], []
    reassign, remove, review = [], [], []
    confidence_by_band: dict[str, float] = {}

    for band in bands:
        mbid = band["musicbrainz_id"]
        if not band["genre_id"]:
            continue
        artist = load_cached(mbid) if mbid else None
        if artist is None:
            unfetched.append(band)
            continue
        if "_error" in artist:
            unknown.append(band)
            continue

        tags = weighted_tags(artist)
        confidence, reason = score_assignment(tags, band["genre_id"], tree)
        if confidence is None:
            unknown.append(band)
            continue
        confidence_by_band[band["id"]] = confidence

        entry = {
            "band": band,
            "confidence": confidence,
            "reason": reason,
            "top_tags": tags[:5],
        }
        if confidence >= MIN_KEEP_CONFIDENCE:
            keep.append(entry)
            continue

        proposal = propose_genre(tags, tree)
        if proposal is not None and proposal[0] != band["genre_id"]:
            new_genre_id, new_confidence, new_reason = proposal
            # Second signal: if Discogs backs the current placement, don't
            # auto-move — flag for a human instead.
            discogs = discogs_genres_for(band["name"])
            current_family = tree.norm_names(
                {band["genre_id"]} | tree.descendants(band["genre_id"])
            )
            if discogs is not None and discogs & current_family:
                entry["flag"] = "MusicBrainz and Discogs disagree"
                review.append(entry)
            else:
                entry.update(
                    {
                        "new_genre_id": new_genre_id,
                        "new_confidence": new_confidence,
                        "new_reason": new_reason,
                    }
                )
                confidence_by_band[band["id"]] = new_confidence
                reassign.append(entry)
        elif confidence <= REMOVE_CONFIDENCE:
            remove.append(entry)
        else:
            review.append(entry)

    return {
        "tree": tree,
        "total": len(bands),
        "keep": keep,
        "unknown": unknown,
        "unfetched": unfetched,
        "reassign": reassign,
        "remove": remove,
        "review": review,
        "confidence_by_band": confidence_by_band,
    }


def print_report(proposals: dict) -> None:
    tree: GenreTree = proposals["tree"]

    def fmt_tags(tags):
        return ", ".join(f"{name}({count})" for name, count in tags) or "-"

    print(f"\nScored {proposals['total']} bands:")
    print(
        f"  keep       : {len(proposals['keep'])} (confidence >= {MIN_KEEP_CONFIDENCE})"
    )
    print(f"  reassign   : {len(proposals['reassign'])}")
    print(
        f"  remove     : {len(proposals['remove'])} (contradicted, no better genre in tree)"
    )
    print(f"  review     : {len(proposals['review'])} (kept, flagged for human review)")
    print(f"  no tag data: {len(proposals['unknown'])} (kept, confidence unknown)")
    if proposals["unfetched"]:
        print(
            f"  UNFETCHED  : {len(proposals['unfetched'])} — run the fetch phase first"
        )

    if proposals["reassign"]:
        print(f"\n=== REASSIGN ({len(proposals['reassign'])}) ===")
        for entry in proposals["reassign"]:
            band = entry["band"]
            print(
                f"  {band['name']}: {tree.name(band['genre_id'])} -> "
                f"{tree.name(entry['new_genre_id'])}"
                f"  [old conf {entry['confidence']:.2f}: {entry['reason']}; "
                f"new: {entry['new_reason']}]"
            )
            print(f"      top tags: {fmt_tags(entry['top_tags'])}")

    if proposals["remove"]:
        print(f"\n=== REMOVE PLACEMENT ({len(proposals['remove'])}) ===")
        for entry in proposals["remove"]:
            band = entry["band"]
            print(
                f"  {band['name']}: {tree.name(band['genre_id'])} -> (none)"
                f"  [conf {entry['confidence']:.2f}: {entry['reason']}]"
            )
            print(f"      top tags: {fmt_tags(entry['top_tags'])}")

    if proposals["review"]:
        print(f"\n=== FLAGGED FOR REVIEW, unchanged ({len(proposals['review'])}) ===")
        for entry in proposals["review"]:
            band = entry["band"]
            flag = entry.get("flag", entry["reason"])
            print(
                f"  {band['name']}: stays {tree.name(band['genre_id'])}"
                f"  [conf {entry['confidence']:.2f}: {flag}]"
            )


def has_confidence_column(client) -> bool:
    try:
        client.table("bands").select("genre_confidence").limit(1).execute()
    except Exception:
        return False
    return True


def chunked(items: list, size: int = UPDATE_CHUNK):
    for start in range(0, len(items), size):
        yield items[start : start + size]


def cmd_apply() -> None:
    client = get_client()
    proposals = build_proposals(client)
    print_report(proposals)

    if proposals["unfetched"]:
        print("\nRefusing to apply with unfetched bands — run the fetch phase first.")
        sys.exit(1)

    print("\nApplying...")
    for entry in proposals["reassign"]:
        client.table("bands").update({"genre_id": entry["new_genre_id"]}).eq(
            "id", entry["band"]["id"]
        ).execute()
    print(f"  reassigned {len(proposals['reassign'])} bands")

    remove_ids = [entry["band"]["id"] for entry in proposals["remove"]]
    for chunk in chunked(remove_ids):
        client.table("bands").update({"genre_id": None}).in_("id", chunk).execute()
    print(f"  removed genre placement for {len(remove_ids)} bands")

    if has_confidence_column(client):
        by_confidence: dict[float, list[str]] = {}
        for band_id, confidence in proposals["confidence_by_band"].items():
            by_confidence.setdefault(confidence, []).append(band_id)
        for confidence, band_ids in sorted(by_confidence.items()):
            for chunk in chunked(band_ids):
                client.table("bands").update({"genre_confidence": confidence}).in_(
                    "id", chunk
                ).execute()
        print(
            f"  wrote genre_confidence for {len(proposals['confidence_by_band'])} bands"
        )
    else:
        print(
            "  bands.genre_confidence column missing — run this once in the "
            "Supabase SQL editor, then `apply` again to persist confidences:\n"
            f"    {ADD_CONFIDENCE_COLUMN_SQL}"
        )


def main() -> None:
    command = sys.argv[1] if len(sys.argv) > 1 else "report"
    if command == "fetch":
        cmd_fetch()
    elif command == "report":
        print_report(build_proposals(get_client()))
    elif command == "apply":
        cmd_apply()
    else:
        print(f"unknown command '{command}' — use fetch | report | apply")
        sys.exit(1)


if __name__ == "__main__":
    main()
