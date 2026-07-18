"""Audit genre (and band) names for encoding damage and non-genre junk.

Read-only: prints a full suspect list so a human can review before any
deletion — nothing is removed by this script. Checks every genre name for:

  - empty / whitespace-only / single-character names
  - names with no letters at all (symbols or digits only)
  - control characters
  - mojibake markers (UTF-8 read as Latin-1: 'Ã', 'â€', 'ï¿½', ...) plus a
    proposed repair when a Latin-1 round-trip yields clean text
  - near-duplicate names that differ only in case/punctuation ("Neo Soul"
    vs "Neo-Soul")
  - suspiciously long names or stray whitespace

Non-Latin scripts are *reported*, not condemned — names like "Norteño" or
"Rock en Español" (and, on the band side, artists like Björk or 姫神) are
legitimate; the point of printing them is to let a human distinguish those
from actual garbage.

Band names get the same junk/mojibake scan (reported only).

Usage:
    python data/cleaning/audit_genre_names.py
"""

import os
import re
import sys
import unicodedata
from collections import defaultdict
from pathlib import Path

from dotenv import load_dotenv
from supabase import create_client

CLEANING_DIR = Path(__file__).resolve().parent
sys.path.insert(0, str(CLEANING_DIR))

from genre_confidence import normalize_name  # noqa: E402

BACKEND_ENV_PATH = CLEANING_DIR.parent.parent / "backend" / ".env"
load_dotenv(BACKEND_ENV_PATH)

MOJIBAKE_RE = re.compile(r"Ã.|â€|ï¿½|Â[\xa0-\xbf]|�")
SYMBOLS_RE = re.compile(r"[<>{}\\@#$%^*_=+~`|;]")
MAX_REASONABLE_LENGTH = 45


def fetch_all_rows(client, table: str, columns: str) -> list[dict]:
    rows: list[dict] = []
    start = 0
    while True:
        page = (
            client.table(table)
            .select(columns)
            .order("id")
            .range(start, start + 999)
            .execute()
            .data
        )
        rows.extend(page)
        if len(page) < 1000:
            break
        start += 1000
    return rows


def propose_mojibake_repair(name: str) -> str | None:
    """If the name looks like UTF-8 decoded as Latin-1, return the repaired
    text; None when no clean repair exists."""
    try:
        repaired = name.encode("latin-1").decode("utf-8")
    except (UnicodeEncodeError, UnicodeDecodeError):
        return None
    if repaired != name and not MOJIBAKE_RE.search(repaired):
        return repaired
    return None


def audit_name(name: str) -> list[str]:
    problems = []
    stripped = name.strip()
    if not stripped:
        problems.append("empty")
    elif len(stripped) == 1:
        problems.append("single character")
    if not any(ch.isalpha() for ch in name):
        problems.append("no letters")
    if any(unicodedata.category(ch)[0] == "C" for ch in name):
        problems.append("control characters")
    if MOJIBAKE_RE.search(name):
        repair = propose_mojibake_repair(name)
        problems.append(f"mojibake (repair: {repair!r})" if repair else "mojibake")
    if SYMBOLS_RE.search(name):
        problems.append("unusual symbols")
    if len(name) > MAX_REASONABLE_LENGTH:
        problems.append("suspiciously long")
    if name != stripped or "  " in name:
        problems.append("stray whitespace")
    return problems


def main() -> None:
    client = create_client(os.environ["SUPABASE_URL"], os.environ["SUPABASE_KEY"])
    genres = fetch_all_rows(client, "genres", "id, name, parent_genre_id")
    bands = fetch_all_rows(client, "bands", "id, name, genre_id")

    bands_per_genre: dict[str, int] = defaultdict(int)
    for band in bands:
        if band["genre_id"]:
            bands_per_genre[band["genre_id"]] += 1

    print(f"Auditing {len(genres)} genre names...\n")

    suspects = 0
    for genre in genres:
        problems = audit_name(genre["name"])
        if problems:
            suspects += 1
            print(
                f"  SUSPECT: {genre['name']!r} — {'; '.join(problems)} "
                f"({bands_per_genre[genre['id']]} bands attached, id={genre['id']})"
            )

    by_norm: dict[str, list[dict]] = defaultdict(list)
    for genre in genres:
        by_norm[normalize_name(genre["name"])].append(genre)
    for group in by_norm.values():
        if len(group) > 1:
            suspects += len(group)
            names = ", ".join(
                f"{g['name']!r} ({bands_per_genre[g['id']]} bands, id={g['id']})"
                for g in group
            )
            print(f"  NEAR-DUPLICATES: {names}")

    non_latin = [g["name"] for g in genres if any(ord(ch) > 127 for ch in g["name"])]
    if non_latin:
        print(f"\n  Non-ASCII genre names (review, likely legitimate): {non_latin}")

    if suspects == 0:
        print("  No suspect genre names found.")
    print(
        f"\n{suspects} suspect genre name(s). Nothing was deleted — review the list above."
    )

    print(f"\nScanning {len(bands)} band names (reported only)...")
    band_hits = 0
    for band in bands:
        name = band["name"]
        problems = []
        if MOJIBAKE_RE.search(name):
            problems.append("mojibake")
        if not any(ch.isalpha() or ch.isdigit() for ch in name):
            problems.append("no letters or digits")
        if problems:
            band_hits += 1
            print(f"  BAND SUSPECT: {name!r} — {'; '.join(problems)} (id={band['id']})")
    if band_hits == 0:
        print("  No suspect band names found.")


if __name__ == "__main__":
    main()
