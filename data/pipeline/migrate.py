"""Apply warehouse migrations in order, once each.

    python3 data/pipeline/migrate.py

Files in data/warehouse/migrations/ run in name order. Applied versions are
recorded in ops.schema_migrations, so running this again does nothing.
Each file runs in its own transaction: it applies whole or not at all.
"""

from pathlib import Path

from db import ROOT, connect

MIGRATIONS = ROOT / "data" / "warehouse" / "migrations"


def main() -> None:
    with connect() as conn:
        conn.execute("create schema if not exists ops")
        conn.execute(
            "create table if not exists ops.schema_migrations"
            " (version text primary key, applied_at timestamptz not null default now())"
        )
        conn.execute("alter table ops.schema_migrations enable row level security")
        conn.commit()
        done = {row[0] for row in conn.execute("select version from ops.schema_migrations")}
        pending = [p for p in sorted(MIGRATIONS.glob("*.sql")) if p.stem not in done]
        for path in pending:
            with conn.transaction():
                conn.execute(path.read_text())
                conn.execute("insert into ops.schema_migrations (version) values (%s)", (path.stem,))
            print(f"applied {path.stem}")
        print(f"{len(pending)} applied, {len(done)} already in place")


if __name__ == "__main__":
    main()
