"""Audit + normalize bands.country, and derive bands.region from it.

Audit finding (run `report` to reproduce): every non-null bands.country
value already is a clean ISO-3166-1 alpha-2 code — no full-name or
inconsistent-format values exist in this data, so no format normalization is
needed there. What's missing is coverage: ~15% of bands have a null country
even though the cached MusicBrainz response has one. This script:

  1. Backfills bands.country from data/cleaning/.mb_cache/ where the DB is
     null and the cache has an ISO code (works today — `country` already
     exists, no migration needed).
  2. Derives bands.region from the (now more complete) country via the
     documented, threshold-based mapping in geography.py (requires the new
     `region` column from data/migrations/0001_discover_schema.sql).

Two phases:

  python data/cleaning/normalize_region.py report
      Print the country-format audit and the full before/after diff for
      both country backfill and region derivation, without writing.

  python data/cleaning/normalize_region.py apply
      Write the country backfill (always available) and the region
      backfill (only if the `region` column exists — otherwise prints the
      migration path and skips just that part).

Requires backend/.env with SUPABASE_URL / SUPABASE_KEY.
"""

import os
import re
import sys
from collections import Counter
from pathlib import Path

CLEANING_DIR = Path(__file__).resolve().parent
sys.path.insert(0, str(CLEANING_DIR))

from discover_schema import require_columns  # noqa: E402
from geography import ISO_NAME, OWN_REGION_THRESHOLD, region_for  # noqa: E402
from mb_cache import load_cached  # noqa: E402

from dotenv import load_dotenv  # noqa: E402
from supabase import create_client  # noqa: E402

BACKEND_ENV_PATH = CLEANING_DIR.parent.parent / "backend" / ".env"
load_dotenv(BACKEND_ENV_PATH)

PAGE_SIZE = 1000
ISO2_RE = re.compile(r"^[A-Z]{2}$")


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


def cached_country(mbid: str | None) -> str | None:
    if not mbid:
        return None
    artist = load_cached(mbid)
    if not artist or "_error" in artist:
        return None
    code = artist.get("country") or (artist.get("area") or {}).get(
        "iso-3166-1-codes", [None]
    )[0]
    return code if code and ISO2_RE.match(code) else None


def audit_country_format(bands: list[dict], resolved: dict[str, str | None]) -> dict:
    non_null = [b["country"] for b in bands if b["country"]]
    non_iso = [c for c in non_null if not ISO2_RE.match(c)]
    # Checked against *resolved* (post cache-backfill) codes, since those are
    # what actually flows into region derivation below.
    resolved_codes = {c for c in resolved.values() if c}
    unknown_iso = sorted(resolved_codes - ISO_NAME.keys())
    return {
        "total": len(bands),
        "null": len(bands) - len(non_null),
        "distinct": len(set(non_null)),
        "non_iso_format": non_iso,
        "unrecognized_iso": unknown_iso,
    }


def build_diff(client) -> dict:
    region_ready = require_columns(client, "bands", ["region"])
    columns = "id, name, musicbrainz_id, country"
    if region_ready:
        columns += ", region"
    bands = fetch_all_rows(client, "bands", columns)

    # Step 1: country backfill from cache where DB is null.
    country_fixes = []
    resolved_country = {}
    for band in bands:
        if band["country"]:
            resolved_country[band["id"]] = band["country"]
            continue
        recovered = cached_country(band["musicbrainz_id"])
        resolved_country[band["id"]] = recovered
        if recovered:
            country_fixes.append({"band": band, "new_country": recovered})

    audit = audit_country_format(bands, resolved_country)

    # Step 2: region derivation, using resolved (post-backfill) country.
    counts = Counter(c for c in resolved_country.values() if c)
    own_region_countries = {
        code for code, n in counts.items() if n >= OWN_REGION_THRESHOLD
    }
    region_changes = []
    if region_ready:
        for band in bands:
            country = resolved_country[band["id"]]
            new_region = region_for(country, own_region_countries)
            if new_region != band.get("region"):
                region_changes.append(
                    {
                        "band": band,
                        "country": country,
                        "old_region": band.get("region"),
                        "new_region": new_region,
                    }
                )

    return {
        "region_ready": region_ready,
        "audit": audit,
        "country_fixes": country_fixes,
        "own_region_countries": own_region_countries,
        "region_changes": region_changes,
    }


def print_report(diff: dict) -> None:
    audit = diff["audit"]
    print(f"\nCountry field audit ({audit['total']} bands):")
    print(f"  null                 : {audit['null']}")
    print(f"  distinct non-null    : {audit['distinct']}")
    print(
        f"  non-ISO-alpha-2 format: {len(audit['non_iso_format'])}"
        f" {audit['non_iso_format'][:10] if audit['non_iso_format'] else '(none — already consistent)'}"
    )
    if audit["unrecognized_iso"]:
        print(
            f"  ISO codes with no ISO_NAME entry (extend geography.py): "
            f"{audit['unrecognized_iso']}"
        )

    print(f"\nCountry backfill from cache: {len(diff['country_fixes'])} bands")
    for entry in diff["country_fixes"][:15]:
        print(f"  {entry['band']['name']}: null -> {entry['new_country']}")

    print(
        f"\nRegion derivation (region_ready={diff['region_ready']}): "
        f"{len(diff['own_region_countries'])} countries clear the "
        f"{OWN_REGION_THRESHOLD}-band own-region threshold: "
        f"{sorted(diff['own_region_countries'])}"
    )
    print(f"  would change: {len(diff['region_changes'])}")
    for entry in diff["region_changes"][:15]:
        print(
            f"  {entry['band']['name']} ({entry['country']}): "
            f"{entry['old_region']} -> {entry['new_region']}"
        )


def cmd_apply() -> None:
    client = get_client()
    diff = build_diff(client)
    print_report(diff)

    print("\nApplying country backfill...")
    written = 0
    for entry in diff["country_fixes"]:
        client.table("bands").update({"country": entry["new_country"]}).eq(
            "id", entry["band"]["id"]
        ).execute()
        written += 1
    print(f"  backfilled country for {written} bands")

    if not diff["region_ready"]:
        print("\nSkipping region backfill — run the migration above first.")
        return

    print("\nApplying region backfill...")
    written = 0
    for entry in diff["region_changes"]:
        client.table("bands").update({"region": entry["new_region"]}).eq(
            "id", entry["band"]["id"]
        ).execute()
        written += 1
        if written % 500 == 0:
            print(f"  ...{written}/{len(diff['region_changes'])}")
    print(f"  wrote region for {written} bands")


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
