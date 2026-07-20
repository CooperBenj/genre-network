"""Backfill bands.name_script from bands.name via Unicode script-range
analysis (data/cleaning/name_script.py).

Pure UX/accessibility display metadata — never a quality signal or filter.
No band is excluded from the catalog, and no band's name data is changed;
this only classifies the writing system already on record. See
docs/DATA_DICTIONARY.md and docs/DECISIONS.md.

Two phases:

  python data/cleaning/detect_name_script.py report
      Score every band's name and print the full before/after diff, plus a
      count of bands per detected script, without writing anything.

  python data/cleaning/detect_name_script.py apply
      Same detection, then write name_script to Supabase. Refuses to run if
      data/migrations/0002_name_script.sql hasn't been applied yet
      (bands.name_script doesn't exist).

Requires backend/.env with SUPABASE_URL / SUPABASE_KEY.
"""

import os
import sys
from collections import Counter
from pathlib import Path

CLEANING_DIR = Path(__file__).resolve().parent
sys.path.insert(0, str(CLEANING_DIR))

from discover_schema import require_columns  # noqa: E402
from dotenv import load_dotenv  # noqa: E402
from name_script import detect_script  # noqa: E402
from supabase import create_client  # noqa: E402

BACKEND_ENV_PATH = CLEANING_DIR.parent.parent / "backend" / ".env"
load_dotenv(BACKEND_ENV_PATH)

MIGRATION_PATH = CLEANING_DIR.parent / "migrations" / "0002_name_script.sql"
PAGE_SIZE = 1000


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


def build_diff(client) -> dict:
    schema_ready = require_columns(client, "bands", ["name_script"], MIGRATION_PATH)
    columns = "id, name"
    if schema_ready:
        columns += ", name_script"
    bands = fetch_all_rows(client, "bands", columns)

    changes = []
    counts: Counter = Counter()
    for band in bands:
        new_script = detect_script(band["name"])
        counts[new_script] += 1
        if band.get("name_script") != new_script:
            changes.append(
                {"band": band, "old": band.get("name_script"), "new": new_script}
            )

    return {
        "schema_ready": schema_ready,
        "total": len(bands),
        "changes": changes,
        "counts": counts,
    }


def print_report(diff: dict) -> None:
    print(f"\nScored {diff['total']} bands by name script:")
    print(f"  schema ready (column exists) : {diff['schema_ready']}")
    print(f"  would change                  : {len(diff['changes'])}")

    print("\nDetected script counts (all bands):")
    for script, count in diff["counts"].most_common():
        print(f"  {script:10s}: {count}")

    if diff["changes"]:
        print(f"\n=== SAMPLE CHANGES (first 20 of {len(diff['changes'])}) ===")
        for entry in diff["changes"][:20]:
            band = entry["band"]
            print(f"  {band['name']}: {entry['old']} -> {entry['new']}")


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
        client.table("bands").update({"name_script": entry["new"]}).eq(
            "id", entry["band"]["id"]
        ).execute()
        written += 1
        if written % 500 == 0:
            print(f"  ...{written}/{len(diff['changes'])}")
    print(f"  wrote name_script for {written} bands")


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
