"""Loading into the raw layer: append-only, deduplicated by content."""

import json

import psycopg

from db import payload_hash


def release_fingerprint(rg: dict) -> dict:
    """The fields that make a release group what it is.

    Search and browse return the same release group with different extras
    (search adds a relevance score, browse adds type ids). Hashing only these
    fields means the same release from either source counts once, and a real
    edit (new title, corrected date, added artist) counts as a change.
    """
    return {
        "id": rg.get("id"),
        "title": rg.get("title"),
        "first-release-date": rg.get("first-release-date") or None,
        "primary-type": rg.get("primary-type"),
        "secondary-types": sorted(rg.get("secondary-types") or []),
        "artist-credit": [
            {"id": (c.get("artist") or {}).get("id"), "name": c.get("name"), "joinphrase": c.get("joinphrase", "")}
            for c in rg.get("artist-credit") or []
        ],
    }


def credited_artists(rg: dict) -> set[str]:
    return {(c.get("artist") or {}).get("id") for c in rg.get("artist-credit") or []} - {None}


def load_raw(
    conn: psycopg.Connection,
    table: str,
    id_column: str,
    records: list[tuple[str, str, dict]],
    run_id: int,
    source: str | None = None,
) -> dict:
    """Append (id, hash, payload) rows that are not already stored.

    Returns {"new": ids seen for the first time, "changed": new versions of known ids}.
    Rows identical to a stored version are skipped, which is what makes reruns free.
    """
    if not records:
        return {"new": 0, "changed": 0}
    extra_col, extra_val = (", source", ", %s") if source else ("", "")
    with conn.cursor() as cur:
        cur.execute("create temp table _stage (id text, payload_hash text, payload text) on commit drop")
        with cur.copy("copy _stage (id, payload_hash, payload) from stdin") as copy:
            for record_id, digest, payload in records:
                copy.write_row((record_id, digest, json.dumps(payload, ensure_ascii=False)))
        cur.execute(
            f"""
            with ins as (
              insert into {table} ({id_column}, payload_hash, payload, run_id{extra_col})
              select distinct on (id, payload_hash) id, payload_hash, payload::jsonb, %s{extra_val}
              from _stage
              on conflict do nothing
              returning {id_column} as id
            )
            select
              count(*) filter (where not exists (select 1 from {table} r where r.{id_column} = ins.id)),
              count(*) filter (where exists (select 1 from {table} r where r.{id_column} = ins.id))
            from ins
            """,
            (run_id, source) if source else (run_id,),
        )
        new, changed = cur.fetchone()
    return {"new": new, "changed": changed}


def release_records(release_groups: list[dict]) -> list[tuple[str, str, dict]]:
    return [(rg["id"], payload_hash(release_fingerprint(rg)), rg) for rg in release_groups if rg.get("id")]
