"""Backfill bands.active_start_year / active_end_year from cached
MusicBrainz life-span data (data/cleaning/.mb_cache/, built by
reclean_genres.py's `fetch` phase — life-span ships on the base artist
response, so no extra network calls are needed here).

Two phases:

  python data/cleaning/derive_era.py report
      Score every band from the cache and print the full before/after diff
      without writing anything.

  python data/cleaning/derive_era.py apply
      Same derivation, then write active_start_year / active_end_year to
      Supabase. Refuses to run if data/migrations/0001_discover_schema.sql
      hasn't been applied yet (bands.active_start_year / active_end_year
      don't exist).

Unknown era (no cached artist, no life-span data, or an unparseable date)
stays NULL — never 0 — per docs/DATA_DICTIONARY.md.

Requires backend/.env with SUPABASE_URL / SUPABASE_KEY.
"""

import re
import sys
from pathlib import Path

CLEANING_DIR = Path(__file__).resolve().parent
sys.path.insert(0, str(CLEANING_DIR))

from discover_schema import require_columns  # noqa: E402
from mb_cache import load_cached  # noqa: E402

import os  # noqa: E402

from dotenv import load_dotenv  # noqa: E402
from supabase import create_client  # noqa: E402

BACKEND_ENV_PATH = CLEANING_DIR.parent.parent / "backend" / ".env"
load_dotenv(BACKEND_ENV_PATH)

PAGE_SIZE = 1000
YEAR_RE = re.compile(r"^(\d{4})")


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


def year_of(date_str: str | None) -> int | None:
    """MusicBrainz life-span dates are YYYY, YYYY-MM, or YYYY-MM-DD."""
    if not date_str:
        return None
    match = YEAR_RE.match(date_str)
    return int(match.group(1)) if match else None


def build_diff(client) -> dict:
    schema_ready = require_columns(
        client, "bands", ["active_start_year", "active_end_year"]
    )
    columns = "id, name, musicbrainz_id"
    if schema_ready:
        columns += ", active_start_year, active_end_year"
    bands = fetch_all_rows(client, "bands", columns)

    changes, unfetched, no_data = [], [], []
    for band in bands:
        mbid = band["musicbrainz_id"]
        artist = load_cached(mbid) if mbid else None
        if artist is None:
            unfetched.append(band)
            continue
        if "_error" in artist:
            no_data.append(band)
            continue

        life_span = artist.get("life-span") or {}
        new_start = year_of(life_span.get("begin"))
        new_end = year_of(life_span.get("end"))
        if new_start is None and new_end is None:
            no_data.append(band)
            continue

        old_start = band.get("active_start_year")
        old_end = band.get("active_end_year")
        if old_start != new_start or old_end != new_end:
            changes.append(
                {
                    "band": band,
                    "old": (old_start, old_end),
                    "new": (new_start, new_end),
                }
            )

    return {
        "schema_ready": schema_ready,
        "total": len(bands),
        "changes": changes,
        "unfetched": unfetched,
        "no_data": no_data,
    }


def fmt_range(start: int | None, end: int | None) -> str:
    if start is None and end is None:
        return "unknown"
    return f"{start or '?'}–{end or 'present'}"


def print_report(diff: dict) -> None:
    print(f"\nScored {diff['total']} bands from cache:")
    print(f"  schema ready (columns exist) : {diff['schema_ready']}")
    print(f"  would change                 : {len(diff['changes'])}")
    print(f"  no era data in cache         : {len(diff['no_data'])}")
    print(f"  not cached (run reclean fetch): {len(diff['unfetched'])}")

    if diff["changes"]:
        print(f"\n=== SAMPLE CHANGES (first 20 of {len(diff['changes'])}) ===")
        for entry in diff["changes"][:20]:
            band = entry["band"]
            print(
                f"  {band['name']}: {fmt_range(*entry['old'])} -> {fmt_range(*entry['new'])}"
            )


def cmd_apply() -> None:
    client = get_client()
    diff = build_diff(client)
    print_report(diff)

    if not diff["schema_ready"]:
        print("\nRefusing to apply — run the migration above first.")
        sys.exit(1)

    print("\nApplying...")
    written = 0
    for entry in diff["changes"]:
        start, end = entry["new"]
        client.table("bands").update(
            {"active_start_year": start, "active_end_year": end}
        ).eq("id", entry["band"]["id"]).execute()
        written += 1
        if written % 500 == 0:
            print(f"  ...{written}/{len(diff['changes'])}")
    print(f"  wrote era for {written} bands")


def main() -> None:
    command = sys.argv[1] if len(sys.argv) > 1 else "report"
    if command == "report":
        print_report(build_diff(get_client()))
    elif command == "apply":
        cmd_apply()
    else:
        print(f"unknown command '{command}' — use report | apply")
        sys.exit(1)


if __name__ == "__main__":
    main()
