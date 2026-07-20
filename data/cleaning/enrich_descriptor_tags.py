"""One-time LLM-assisted enrichment: bands.descriptor_tags.

Claude reads each band's *existing* evidence — MusicBrainz folksonomy tag
votes, its genre lineage, and its active-years range (all already in our
data via data/cleaning/.mb_cache/ and the genres table) — and picks 1-4
descriptors from the fixed vocabulary in descriptor_vocabulary.py. It is
never told the band's name, so it cannot fall back on general knowledge
about that specific artist; every tag must be justified by evidence it was
actually shown, and the JSON schema forces the answer to come from the
closed vocabulary (not open-ended text). The evidence and Claude's stated
rationale for each band are written to data/cleaning/.descriptor_cache/ so
every generated tag is auditable after the fact.

Three phases (cache lives in data/cleaning/.descriptor_cache/, gitignored):

  python data/cleaning/enrich_descriptor_tags.py generate
      Call Claude for every band with evidence (tags and/or a genre
      placement) not yet in the cache. Resumable — already-cached bands are
      skipped. Bands with neither tags nor a genre placement are skipped
      permanently (recorded as `no_evidence`): there is nothing to derive
      tags from, and inventing them would violate the whole point of this
      script.

  python data/cleaning/enrich_descriptor_tags.py report
      Score every cached result and print the full before/after diff
      without writing anything.

  python data/cleaning/enrich_descriptor_tags.py apply
      Write descriptor_tags to Supabase. Refuses to run if
      data/migrations/0001_discover_schema.sql hasn't been applied yet.

Requires backend/.env with SUPABASE_URL / SUPABASE_KEY / ANTHROPIC_API_KEY.
"""

import json
import os
import sys
from pathlib import Path

import anthropic
from dotenv import load_dotenv
from pydantic import BaseModel, Field
from supabase import create_client

CLEANING_DIR = Path(__file__).resolve().parent
sys.path.insert(0, str(CLEANING_DIR))

from descriptor_vocabulary import DESCRIPTOR_VOCABULARY  # noqa: E402
from discover_schema import require_columns  # noqa: E402
from genre_confidence import GenreTree, weighted_tags  # noqa: E402
from mb_cache import load_cached  # noqa: E402
from derive_era import year_of  # noqa: E402

BACKEND_ENV_PATH = CLEANING_DIR.parent.parent / "backend" / ".env"
load_dotenv(BACKEND_ENV_PATH)

# A fast, cheap model is the right choice here: this is closed-vocabulary
# classification over a short evidence list, not open-ended generation, and
# it runs once per band across the full catalog (~4k calls).
MODEL = "claude-haiku-4-5-20251001"

CACHE_DIR = CLEANING_DIR / ".descriptor_cache"
PAGE_SIZE = 1000
MAX_TAGS_SHOWN = 8


class DescriptorPick(BaseModel):
    tags: list[str] = Field(
        min_length=0,
        max_length=4,
        description="1-4 descriptors from the given vocabulary that the evidence "
        "supports, or empty if the evidence supports none of them.",
    )
    rationale: str = Field(
        description="One sentence naming the specific evidence (a tag, the genre "
        "lineage, or the era) behind each selected descriptor."
    )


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


def genre_path_names(tree: GenreTree, genre_id: str | None) -> list[str]:
    if not genre_id:
        return []
    names = []
    current = tree.by_id.get(genre_id)
    while current:
        names.append(current["name"])
        parent_id = current.get("parent_genre_id")
        current = tree.by_id.get(parent_id) if parent_id else None
    return list(reversed(names))


def cache_path(band_id: str) -> Path:
    return CACHE_DIR / f"{band_id}.json"


def load_cached_result(band_id: str) -> dict | None:
    path = cache_path(band_id)
    if not path.exists():
        return None
    try:
        return json.loads(path.read_text())
    except json.JSONDecodeError:
        return None


def build_evidence(band: dict, tree: GenreTree) -> dict:
    artist = load_cached(band["musicbrainz_id"]) if band["musicbrainz_id"] else None
    tags = weighted_tags(artist) if artist and "_error" not in artist else []
    genre_path = genre_path_names(tree, band["genre_id"])
    era = None
    if artist and "_error" not in artist:
        life_span = artist.get("life-span") or {}
        start, end = year_of(life_span.get("begin")), year_of(life_span.get("end"))
        if start or end:
            era = {"start": start, "end": end}
    return {"tags": tags[:MAX_TAGS_SHOWN], "genre_path": genre_path, "era": era}


def format_prompt(evidence: dict) -> str:
    tags_str = (
        ", ".join(f"{name} ({count} votes)" for name, count in evidence["tags"])
        or "(none)"
    )
    genre_str = " > ".join(evidence["genre_path"]) or "(unplaced)"
    era = evidence["era"]
    era_str = (
        f"{era['start'] or '?'}–{era['end'] or 'present'}" if era else "(unknown)"
    )
    return (
        "Classify a musical artist's sound using ONLY the evidence below. "
        "You are not told the artist's name or any other identifying detail — "
        "do not guess who it is or use outside knowledge about a specific "
        "artist; reason only from what is given.\n\n"
        f"Community folksonomy tags, by vote count: {tags_str}\n"
        f"Genre placement (root to leaf): {genre_str}\n"
        f"Active years: {era_str}\n\n"
        f"Vocabulary: {', '.join(DESCRIPTOR_VOCABULARY)}\n\n"
        "Select 1 to 4 descriptors from that vocabulary that this specific "
        "evidence actually supports — not generic assumptions about the genre "
        "as a whole. If the evidence is too thin to justify any of them "
        "beyond a bare guess, return an empty list. Every descriptor you "
        "choose must be traceable to a specific tag, the genre lineage, or "
        "the era given above."
    )


def cmd_generate() -> None:
    client = get_client()
    bands = fetch_all_rows(client, "bands", "id, name, musicbrainz_id, genre_id")
    genres = fetch_all_rows(client, "genres", "id, name, parent_genre_id")
    tree = GenreTree(genres)
    CACHE_DIR.mkdir(exist_ok=True)

    ai = anthropic.Anthropic()

    todo = [b for b in bands if load_cached_result(b["id"]) is None]
    print(f"{len(bands)} bands; {len(bands) - len(todo)} already cached, {len(todo)} to do.")

    generated = no_evidence = failed = 0
    for i, band in enumerate(todo, 1):
        evidence = build_evidence(band, tree)
        if not evidence["tags"] and not evidence["genre_path"]:
            cache_path(band["id"]).write_text(
                json.dumps({"band_id": band["id"], "no_evidence": True})
            )
            no_evidence += 1
            continue

        try:
            response = ai.messages.parse(
                model=MODEL,
                max_tokens=512,
                messages=[{"role": "user", "content": format_prompt(evidence)}],
                output_format=DescriptorPick,
            )
            pick = response.parsed_output
        except Exception as exc:  # noqa: BLE001 - keep going across a big batch
            print(f"  [{i}/{len(todo)}] {band['name']}: {exc}")
            failed += 1
            continue

        bad_tags = [t for t in pick.tags if t not in DESCRIPTOR_VOCABULARY]
        tags = [t for t in pick.tags if t in DESCRIPTOR_VOCABULARY][:4]
        if bad_tags:
            print(f"  [{i}/{len(todo)}] {band['name']}: dropped off-vocabulary tag(s) {bad_tags}")

        cache_path(band["id"]).write_text(
            json.dumps(
                {
                    "band_id": band["id"],
                    "evidence": evidence,
                    "tags": tags,
                    "rationale": pick.rationale,
                }
            )
        )
        generated += 1
        if i % 200 == 0:
            print(f"  [{i}/{len(todo)}] generated {generated}, no evidence {no_evidence}, failed {failed}")

    print(
        f"Done: generated {generated}, no evidence {no_evidence}, "
        f"failed {failed} (re-run to retry failures)."
    )


def build_diff(client) -> dict:
    ready = require_columns(client, "bands", ["descriptor_tags"])
    columns = "id, name"
    if ready:
        columns += ", descriptor_tags"
    bands = fetch_all_rows(client, "bands", columns)

    changes, uncached, no_evidence = [], [], []
    for band in bands:
        cached = load_cached_result(band["id"])
        if cached is None:
            uncached.append(band)
            continue
        if cached.get("no_evidence"):
            no_evidence.append(band)
            continue
        new_tags = cached["tags"]
        old_tags = band.get("descriptor_tags") or []
        if sorted(new_tags) != sorted(old_tags):
            changes.append({"band": band, "old": old_tags, "new": new_tags, "rationale": cached["rationale"]})

    return {"ready": ready, "total": len(bands), "changes": changes, "uncached": uncached, "no_evidence": no_evidence}


def print_report(diff: dict) -> None:
    print(f"\nScored {diff['total']} bands from the descriptor cache:")
    print(f"  schema ready (column exists): {diff['ready']}")
    print(f"  would change                : {len(diff['changes'])}")
    print(f"  no evidence (skipped)       : {len(diff['no_evidence'])}")
    print(f"  not yet generated           : {len(diff['uncached'])} (run `generate` first)")

    if diff["changes"]:
        print(f"\n=== SAMPLE CHANGES (first 15 of {len(diff['changes'])}) ===")
        for entry in diff["changes"][:15]:
            print(f"  {entry['band']['name']}: {entry['old']} -> {entry['new']}")
            print(f"      why: {entry['rationale']}")


def cmd_apply() -> None:
    client = get_client()
    diff = build_diff(client)
    print_report(diff)

    if diff["uncached"]:
        print(f"\n{len(diff['uncached'])} bands have no cached result — run `generate` first (they'll be treated as unchanged for now).")

    if not diff["ready"]:
        print("\nRefusing to apply — run the migration above first.")
        sys.exit(1)

    print("\nApplying...")
    written = 0
    for entry in diff["changes"]:
        client.table("bands").update({"descriptor_tags": entry["new"]}).eq(
            "id", entry["band"]["id"]
        ).execute()
        written += 1
        if written % 500 == 0:
            print(f"  ...{written}/{len(diff['changes'])}")
    print(f"  wrote descriptor_tags for {written} bands")


def main() -> None:
    command = sys.argv[1] if len(sys.argv) > 1 else "report"
    if command == "generate":
        cmd_generate()
    elif command == "report":
        print_report(build_diff(get_client()))
    elif command == "apply":
        cmd_apply()
    else:
        print(f"unknown command '{command}' — use generate | report | apply")
        sys.exit(1)


if __name__ == "__main__":
    main()
