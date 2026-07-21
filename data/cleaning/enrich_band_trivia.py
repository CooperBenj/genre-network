"""Sourced trivia for bands.trivia: founding year/place and notable awards,
pulled from Wikidata by MusicBrainz ID — never LLM-generated. Wikidata's
`P434` ("MusicBrainz artist ID") property gives an exact, unambiguous match
to our own `musicbrainz_id`, so there is no name-matching ambiguity. If
Wikidata has no clean structured fact for a field, that field is omitted —
never invented, never filled with a generated guess.

Fields extracted, one SPARQL query per band (Wikidata's label service
resolves place/award names in the same round trip, so this is exactly one
network call per band, not one-plus-N):

  founded_year   <- P571 "inception" (year component)
  founded_place  <- P740 "location of formation" (label)
  awards         <- P166 "award received" (labels)

Three phases (cache lives in data/cleaning/.wikidata_cache/, gitignored):

  python data/cleaning/enrich_band_trivia.py fetch
      Query Wikidata for every band with a musicbrainz_id not yet cached.
      Resumable; a courtesy 1 req/sec delay is applied (Wikidata's query
      service has no hard published per-IP limit, but hammering it is bad
      etiquette and risks throttling — same posture as this repo's existing
      MusicBrainz client).

  python data/cleaning/enrich_band_trivia.py report
      Parse every cached response and print the full before/after diff
      without writing anything.

  python data/cleaning/enrich_band_trivia.py apply
      Write bands.trivia. Refuses to run if
      data/migrations/0003_band_trivia.sql hasn't been applied yet.

Requires backend/.env with SUPABASE_URL / SUPABASE_KEY. No Anthropic key
needed — this script makes no LLM calls.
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
sys.path.insert(0, str(CLEANING_DIR))

from discover_schema import has_column  # noqa: E402

BACKEND_ENV_PATH = CLEANING_DIR.parent.parent / "backend" / ".env"
load_dotenv(BACKEND_ENV_PATH)

CACHE_DIR = CLEANING_DIR / ".wikidata_cache"
PAGE_SIZE = 1000
REQUEST_DELAY_SECONDS = 1.0
WIKIDATA_UA = "genre-network/0.1 (https://github.com/CooperBenj/genre-network)"
MIGRATION_PATH = CLEANING_DIR.parent / "migrations" / "0003_band_trivia.sql"

SPARQL_TEMPLATE = """
SELECT ?item ?inception ?formationLocationLabel
       (GROUP_CONCAT(DISTINCT ?awardLabel; separator="|") AS ?awards) WHERE {{
  ?item wdt:P434 "{mbid}".
  OPTIONAL {{ ?item wdt:P571 ?inception. }}
  OPTIONAL {{ ?item wdt:P740 ?formationLocation. }}
  OPTIONAL {{ ?item wdt:P166 ?award. }}
  SERVICE wikibase:label {{ bd:serviceParam wikibase:language "en". }}
}}
GROUP BY ?item ?inception ?formationLocationLabel
"""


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


def cache_path(band_id: str) -> Path:
    return CACHE_DIR / f"{band_id}.json"


def load_cached(band_id: str) -> dict | None:
    path = cache_path(band_id)
    if not path.exists():
        return None
    try:
        return json.loads(path.read_text())
    except json.JSONDecodeError:
        return None


def query_wikidata(mbid: str) -> dict:
    """One SPARQL query -> the raw bindings dict, or {} if no match."""
    response = requests.get(
        "https://query.wikidata.org/sparql",
        params={"query": SPARQL_TEMPLATE.format(mbid=mbid), "format": "json"},
        headers={
            "User-Agent": WIKIDATA_UA,
            "Accept": "application/sparql-results+json",
        },
        timeout=20,
    )
    response.raise_for_status()
    bindings = response.json().get("results", {}).get("bindings", [])
    return bindings[0] if bindings else {}


def cmd_fetch() -> None:
    client = get_client()
    bands = fetch_all_rows(client, "bands", "id, name, musicbrainz_id")
    CACHE_DIR.mkdir(exist_ok=True)

    todo = [b for b in bands if b["musicbrainz_id"] and load_cached(b["id"]) is None]
    print(
        f"{len(bands)} bands; {len(bands) - len(todo)} already cached, {len(todo)} to fetch."
    )

    fetched = failed = 0
    for i, band in enumerate(todo, 1):
        try:
            data = query_wikidata(band["musicbrainz_id"])
        except requests.RequestException as exc:
            print(f"  [{i}/{len(todo)}] {band['name']}: {exc}")
            failed += 1
            time.sleep(REQUEST_DELAY_SECONDS)
            continue

        cache_path(band["id"]).write_text(json.dumps(data))
        fetched += 1
        if i % 200 == 0:
            print(f"  [{i}/{len(todo)}] cached {fetched}, failed {failed}")
        time.sleep(REQUEST_DELAY_SECONDS)

    print(f"Done: cached {fetched}, failed {failed} (re-run to retry failures).")


def parse_trivia(binding: dict) -> dict | None:
    """Raw SPARQL binding -> the trivia shape actually stored, omitting any
    field Wikidata didn't have a clean value for."""
    if not binding:
        return None

    trivia: dict = {}
    qid = binding.get("item", {}).get("value")
    if qid:
        trivia["wikidata_qid"] = qid.rsplit("/", 1)[-1]

    inception = binding.get("inception", {}).get("value")
    if inception:
        year = inception[:4]
        if year.isdigit():
            trivia["founded_year"] = int(year)

    place = binding.get("formationLocationLabel", {}).get("value")
    if place:
        trivia["founded_place"] = place

    awards_raw = binding.get("awards", {}).get("value", "")
    awards = [a for a in awards_raw.split("|") if a]
    if awards:
        trivia["awards"] = awards

    return trivia or None


def build_diff(client) -> dict:
    ready = has_column(client, "bands", "trivia")
    columns = "id, name, musicbrainz_id"
    if ready:
        columns += ", trivia"
    bands = fetch_all_rows(client, "bands", columns)

    changes, uncached, no_match = [], [], []
    for band in bands:
        cached = load_cached(band["id"])
        if cached is None:
            if band["musicbrainz_id"]:
                uncached.append(band)
            continue
        new_trivia = parse_trivia(cached)
        if new_trivia is None:
            no_match.append(band)
            continue
        if new_trivia != (band.get("trivia") or None):
            changes.append({"band": band, "old": band.get("trivia"), "new": new_trivia})

    return {
        "ready": ready,
        "total": len(bands),
        "changes": changes,
        "uncached": uncached,
        "no_match": no_match,
    }


def print_report(diff: dict) -> None:
    print(f"\nScored {diff['total']} bands from the Wikidata cache:")
    print(f"  schema ready (column exists): {diff['ready']}")
    print(f"  would change                : {len(diff['changes'])}")
    print(f"  no Wikidata match/facts     : {len(diff['no_match'])}")
    print(
        f"  not yet fetched             : {len(diff['uncached'])} (run `fetch` first)"
    )

    if diff["changes"]:
        print(f"\n=== SAMPLE CHANGES (first 15 of {len(diff['changes'])}) ===")
        for entry in diff["changes"][:15]:
            print(f"  {entry['band']['name']}: {entry['old']} -> {entry['new']}")


def cmd_apply() -> None:
    client = get_client()
    diff = build_diff(client)
    print_report(diff)

    if not diff["ready"]:
        print(
            f"\nRefusing to apply — run this once in the Supabase SQL editor:\n    {MIGRATION_PATH}"
        )
        sys.exit(1)

    print("\nApplying...")
    written = 0
    for entry in diff["changes"]:
        client.table("bands").update({"trivia": entry["new"]}).eq(
            "id", entry["band"]["id"]
        ).execute()
        written += 1
        if written % 500 == 0:
            print(f"  ...{written}/{len(diff['changes'])}")
    print(f"  wrote trivia for {written} bands")


def main() -> None:
    command = sys.argv[1] if len(sys.argv) > 1 else "report"
    if command == "fetch":
        cmd_fetch()
    elif command == "report":
        print_report(build_diff(get_client()))
    elif command == "apply":
        cmd_apply()
    else:
        print(f"unknown command '{command}' — use fetch | report | apply")
        sys.exit(1)


if __name__ == "__main__":
    main()
