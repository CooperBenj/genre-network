"""Shared guard helpers for the /discover schema migration.

data/migrations/0001_discover_schema.sql must be run once by hand in the
Supabase SQL editor before any `apply` phase in derive_era.py,
normalize_region.py, or enrich_descriptor_tags.py can write — supabase-py
talks to PostgREST, which has no DDL support. Each script checks for its own
column/table first and stops with a pointer to that file if it's missing,
matching the has_parent_column / has_confidence_column convention already
used by seed_genre_tree.py and reclean_genres.py.
"""

from pathlib import Path

MIGRATION_PATH = (
    Path(__file__).resolve().parent.parent / "migrations" / "0001_discover_schema.sql"
)


def has_column(client, table: str, column: str) -> bool:
    try:
        client.table(table).select(column).limit(1).execute()
    except Exception:
        return False
    return True


def has_table(client, table: str) -> bool:
    try:
        client.table(table).select("id").limit(1).execute()
    except Exception:
        return False
    return True


def require_columns(
    client, table: str, columns: list[str], migration_path: Path | None = None
) -> bool:
    missing = [c for c in columns if not has_column(client, table, c)]
    if not missing:
        return True
    cols = ", ".join(f"{table}.{c}" for c in missing)
    print(
        f"\n{cols} missing — run this once in the Supabase SQL editor, then "
        f"re-run with `apply`:\n    {migration_path or MIGRATION_PATH}"
    )
    return False
