"""Ingest new releases (albums, EPs, singles) for catalog artists.

    python3 data/pipeline/ingest_releases.py                     # incremental, then reconcile
    python3 data/pipeline/ingest_releases.py --mode incremental
    python3 data/pipeline/ingest_releases.py --mode reconcile --budget 2000   # backfill faster

Incremental: MusicBrainz search for release groups by catalog artists (80
artists per query, about 50 queries) dated inside a window. The window runs from the
last successful watermark minus LOOKBACK_DAYS (entries are often added late)
to today plus LOOKAHEAD_DAYS (announced releases). The watermark only moves
when the run succeeds, so a failed day is picked up by the next run.

Reconcile: reads the full release list of a few artists per run, least
recently checked first, inside a request budget and the run's time limit. It catches anything the
date window missed, and on a new database it is the backfill.
"""

import argparse
import sys
from datetime import date, timedelta

from db import connect, record_check, tracked_run
from musicbrainz import MusicBrainz, MusicBrainzBusy, OutOfTime
from warehouse import credited_artists, load_raw, release_records

JOB = "ingest_releases"
LOOKBACK_DAYS = 14
LOOKAHEAD_DAYS = 60
FIRST_RUN_DAYS = 30
TYPES = "album|ep|single"


def search_window(watermark: date | None, today: date) -> tuple[date, date]:
    start = (watermark - timedelta(days=LOOKBACK_DAYS)) if watermark else today - timedelta(days=FIRST_RUN_DAYS)
    return start, today + timedelta(days=LOOKAHEAD_DAYS)


def catalog_artist_ids(conn) -> set[str]:
    return {row[0] for row in conn.execute("select distinct artist_id from raw.mb_artist")}


SEARCH_CAP = 500  # MusicBrainz search returns at most 500 results per query
BATCH = 80  # artist ids per search query (about 50 queries for the catalog)


def search_artists(mb: MusicBrainz, artist_ids: list[str], start: date, end: date) -> tuple[list[dict], bool]:
    """Album/EP/single release groups by these artists dated in [start, end].

    A batch with more than SEARCH_CAP results is split in half until it fits,
    so nothing is cut off. Returns (release groups, complete).
    """
    query = (
        f"arid:({' OR '.join(artist_ids)})"
        f" AND firstreleasedate:[{start.isoformat()} TO {end.isoformat()}]"
        " AND primarytype:(album OR ep OR single)"
    )
    first = mb.get("release-group", query=query, limit=100)
    count = first.get("count", 0)
    if count > SEARCH_CAP and len(artist_ids) > 1:
        half = len(artist_ids) // 2
        a, a_ok = search_artists(mb, artist_ids[:half], start, end)
        b, b_ok = search_artists(mb, artist_ids[half:], start, end)
        return a + b, a_ok and b_ok
    found = list(first.get("release-groups") or [])
    while len(found) < min(count, SEARCH_CAP):
        page = mb.get("release-group", query=query, limit=100, offset=len(found)).get("release-groups") or []
        if not page:
            break
        found += page
    return found, len(found) >= count


def incremental(conn, mb: MusicBrainz, run: dict, today: date) -> bool:
    """Load the date window. Returns whether it was complete (and so moved the watermark)."""
    row = conn.execute("select value from ops.watermarks where job = %s", (JOB,)).fetchone()
    start, end = search_window(row[0] if row else None, today)
    artists = sorted(catalog_artist_ids(conn))
    artist_set = set(artists)
    seen: set[str] = set()
    short, totals = 0, {"new": 0, "changed": 0}
    batches = [artists[i : i + BATCH] for i in range(0, len(artists), BATCH)]
    pending, done = batches, 0
    for _attempt in range(2):  # batches that hit a busy spell get a second try at the end
        skipped = []
        for n, batch in enumerate(pending):
            try:
                items, complete = search_artists(mb, batch, start, end)
            except MusicBrainzBusy as error:
                print(f"skipped a batch: {error}", file=sys.stderr)
                skipped.append(batch)
                continue
            except OutOfTime:
                skipped += pending[n:]
                break
            short += not complete
            kept = [rg for rg in items if credited_artists(rg) & artist_set]
            loaded = load_raw(conn, "raw.mb_release_group", "release_group_id", release_records(kept), run["run_id"], "search")
            conn.commit()  # save each batch: a run that dies at batch 30 keeps batches 1-29
            totals = {k: totals[k] + loaded[k] for k in totals}
            seen.update(rg["id"] for rg in kept if rg.get("id"))
            done += 1
            run.update(batches_done=done, requests=mb.requests, retries=mb.retried)
        pending = skipped
    run.update(window=f"{start}..{end}", releases_in_window=len(seen), **{f"incremental_{k}": v for k, v in totals.items()})
    # ~4,000 artists over a 75-day window always have some releases; zero means a broken query or source.
    ok = record_check(conn, run["run_id"], "search returned results", len(seen) > 0, f"{len(seen)} release groups in window")
    ok &= record_check(conn, run["run_id"], "search read every page", short == 0, f"{short} incomplete batches" if short else "")
    missing = f"{len(pending)} of {len(batches)} batches not loaded" if pending else ""
    ok &= record_check(conn, run["run_id"], "search loaded every batch", not pending, missing)
    conn.commit()  # keep the loaded rows and check results even if a check failed
    if not ok:
        return False
    conn.execute(
        "insert into ops.watermarks (job, value, run_id) values (%s, %s, %s)"
        " on conflict (job) do update set value = excluded.value, run_id = excluded.run_id, updated_at = now()",
        (JOB, today, run["run_id"]),
    )
    conn.commit()
    return True


def reconcile(conn, mb: MusicBrainz, run: dict, budget: int) -> None:
    due = [
        row[0]
        for row in conn.execute(
            """
            select a.artist_id
            from (select distinct artist_id from raw.mb_artist) a
            left join ops.artist_checks c using (artist_id)
            order by c.last_checked_at nulls first, a.artist_id
            """
        )
    ]
    checked = new = changed = 0
    start_requests = mb.requests
    for artist_id in due:
        remaining = budget - (mb.requests - start_requests)
        if remaining <= 0:
            break
        try:
            groups, complete = mb.all_pages(
                "release-group", "release-groups", max_requests=remaining, artist=artist_id, type=TYPES, inc="artist-credits"
            )
        except (MusicBrainzBusy, OutOfTime) as error:
            run["reconcile_stopped"] = str(error)  # normal: the next run carries on from here
            break
        if not complete:
            break  # out of budget mid-artist: check them properly next run
        loaded = load_raw(conn, "raw.mb_release_group", "release_group_id", release_records(groups), run["run_id"], "browse")
        conn.execute(
            "insert into ops.artist_checks (artist_id, last_checked_at, release_groups, run_id) values (%s, now(), %s, %s)"
            " on conflict (artist_id) do update set last_checked_at = now(), release_groups = excluded.release_groups,"
            " run_id = excluded.run_id",
            (artist_id, len(groups), run["run_id"]),
        )
        conn.commit()  # keep progress if a later artist fails
        checked += 1
        new += loaded["new"]
        changed += loaded["changed"]
    never = conn.execute(
        "select count(*) from (select distinct artist_id from raw.mb_artist) a"
        " where not exists (select 1 from ops.artist_checks c where c.artist_id = a.artist_id)"
    ).fetchone()[0]
    run.update(artists_checked=checked, reconcile_new=new, reconcile_changed=changed, artists_never_checked=never)


def main() -> int:
    parser = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    parser.add_argument("--mode", choices=["incremental", "reconcile", "both"], default="both")
    parser.add_argument("--budget", type=int, default=400, help="MusicBrainz requests for reconcile (about 1 a second)")
    parser.add_argument("--max-minutes", type=float, default=90, help="stop cleanly after this long")
    parser.add_argument("--today", type=date.fromisoformat, default=date.today(), help="for backfills and tests")
    args = parser.parse_args()

    mb = MusicBrainz(max_seconds=args.max_minutes * 60)
    with connect() as conn:
        if not conn.execute("select 1 from raw.mb_artist limit 1").fetchone():
            print("raw.mb_artist is empty: run load_artists.py first", file=sys.stderr)
            return 1
        with tracked_run(conn, JOB, {"mode": args.mode, "budget": args.budget, "today": args.today.isoformat()}) as run:
            ok = True
            if args.mode in ("incremental", "both"):
                ok = incremental(conn, mb, run, args.today)
            if args.mode in ("reconcile", "both"):
                reconcile(conn, mb, run, args.budget)
            run.update(requests=mb.requests, retries=mb.retried)
            if not ok:  # after reconcile, so one bad batch does not cost the backfill a day
                raise RuntimeError("incremental checks failed; watermark not moved")
        print({k: v for k, v in run.items()})
    return 0


if __name__ == "__main__":
    sys.exit(main())
