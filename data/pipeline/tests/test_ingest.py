"""Ingestion logic without network or database. Run: python3 -m unittest discover data/pipeline/tests"""

import io
import json
import sys
import unittest
import urllib.error
from datetime import date
from pathlib import Path
from unittest import mock

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))

import ingest_releases  # noqa: E402
from db import payload_hash  # noqa: E402
from ingest_releases import BATCH, SEARCH_CAP, incremental, main, reconcile, search_artists, search_window  # noqa: E402
from musicbrainz import MusicBrainz, MusicBrainzBusy, OutOfTime  # noqa: E402
from warehouse import credited_artists, release_fingerprint  # noqa: E402

RG = {
    "id": "rg1",
    "title": "Debut",
    "first-release-date": "2026-12-11",
    "primary-type": "Album",
    "secondary-types": [],
    "artist-credit": [{"name": "Band", "joinphrase": "", "artist": {"id": "a1", "name": "Band", "disambiguation": "x"}}],
}


class FingerprintTest(unittest.TestCase):
    def test_source_extras_do_not_count_as_a_change(self):
        from_search = {**RG, "score": 100, "count": 1}
        from_browse = {**RG, "primary-type-id": "f529", "secondary-type-ids": []}
        self.assertEqual(payload_hash(release_fingerprint(from_search)), payload_hash(release_fingerprint(from_browse)))

    def test_real_edits_count_as_a_change(self):
        renamed = {**RG, "title": "Debut (Deluxe)"}
        self.assertNotEqual(payload_hash(release_fingerprint(RG)), payload_hash(release_fingerprint(renamed)))

    def test_credited_artists(self):
        self.assertEqual(credited_artists(RG), {"a1"})


class WindowTest(unittest.TestCase):
    def test_first_run_looks_back_30_days(self):
        self.assertEqual(search_window(None, date(2026, 12, 14))[0], date(2026, 11, 14))

    def test_later_runs_overlap_the_last_watermark(self):
        start, end = search_window(date(2026, 12, 13), date(2026, 12, 14))
        self.assertEqual(start, date(2026, 11, 29))
        self.assertEqual(end, date(2027, 2, 12))


class FakeSearch:
    """Answers release-group searches from a dict of artist id -> number of releases."""

    def __init__(self, releases_per_artist):
        self.per_artist = releases_per_artist
        self.queries = 0

    def get(self, path, query, limit, offset=0):
        self.queries += 1
        ids = query.split("arid:(")[1].split(")")[0].split(" OR ")
        rows = [{"id": f"{a}-{n}"} for a in ids for n in range(self.per_artist.get(a, 0))]
        return {"count": len(rows), "release-groups": rows[offset : offset + limit]}


class SearchArtistsTest(unittest.TestCase):
    def test_reads_every_page(self):
        fake = FakeSearch({"a": 250})
        found, complete = search_artists(fake, ["a"], date(2026, 1, 1), date(2026, 2, 1))
        self.assertEqual((len(found), complete, fake.queries), (250, True, 3))

    def test_batch_over_the_cap_is_split(self):
        fake = FakeSearch({"a": 300, "b": 300})
        found, complete = search_artists(fake, ["a", "b"], date(2026, 1, 1), date(2026, 2, 1))
        self.assertEqual(len(found), 600)
        self.assertTrue(complete)

    def test_one_artist_over_the_cap_is_reported_incomplete(self):
        found, complete = search_artists(FakeSearch({"a": SEARCH_CAP + 1}), ["a"], date(2026, 1, 1), date(2026, 2, 1))
        self.assertEqual((len(found), complete), (SEARCH_CAP, False))


def http_error(code):
    return urllib.error.HTTPError("u", code, "x", {}, io.BytesIO())


class FakeClock:
    """Time that only moves when something sleeps."""

    def __init__(self):
        self.now, self.sleeps = 0.0, []

    def __call__(self):
        return self.now

    def sleep(self, seconds):
        self.sleeps.append(seconds)
        self.now += seconds


def scripted_opener(answers):
    """Gives each answer once, in order; exceptions are raised."""
    queue = list(answers)

    def opener(request, timeout):
        answer = queue.pop(0)
        if isinstance(answer, Exception):
            raise answer
        return answer

    return opener


class ClientTest(unittest.TestCase):
    def client(self, opener, **kwargs):
        self.clock = FakeClock()
        return MusicBrainz(opener=opener, sleep=self.clock.sleep, clock=self.clock, **kwargs)

    def test_long_busy_spell_is_survived_with_short_waits(self):
        mb = self.client(scripted_opener([http_error(503)] * 12 + [io.BytesIO(json.dumps({"ok": 1}).encode())]), pause=0)
        self.assertEqual(mb.get("artist/x"), {"ok": 1})
        self.assertEqual((mb.requests, mb.retried), (13, 12))
        self.assertEqual([int(s) for s in self.clock.sleeps[:5]], [2, 4, 8, 15, 15])
        self.assertLess(max(self.clock.sleeps), 16)

    def test_retry_after_only_lengthens_the_wait(self):
        def busy(seconds):
            return urllib.error.HTTPError("u", 503, "x", {"Retry-After": seconds}, io.BytesIO())

        self.client(scripted_opener([busy("1"), busy("60"), io.BytesIO(b"{}")]), pause=0).get("artist/x")
        self.assertGreaterEqual(self.clock.sleeps[0], 2)
        self.assertEqual(self.clock.sleeps[1], 60)

    def test_gives_up_after_five_minutes(self):
        def opener(request, timeout):
            raise http_error(503)

        mb = self.client(opener)
        with self.assertRaises(MusicBrainzBusy):
            mb.get("artist/x")
        self.assertGreater(mb.requests, 15)
        self.assertTrue(270 < self.clock.now <= 300, self.clock.now)

    def test_time_limit_cuts_retries_short(self):
        def opener(request, timeout):
            raise http_error(503)

        mb = self.client(opener, max_seconds=60)
        with self.assertRaises(OutOfTime):
            mb.get("artist/x")
        self.assertLessEqual(self.clock.now, 60)

    def test_dropped_connection_is_retried(self):
        mb = self.client(scripted_opener([ConnectionResetError(), TimeoutError(), io.BytesIO(b"{}")]))
        self.assertEqual(mb.get("artist/x"), {})

    def test_bad_request_is_not_retried(self):
        def opener(request, timeout):
            raise http_error(400)

        mb = MusicBrainz(pause=0, opener=opener, sleep=lambda s: None)
        with self.assertRaises(urllib.error.HTTPError):
            mb.get("artist/x")
        self.assertEqual(mb.requests, 1)


class FakeConn:
    """Enough of a connection for the ingest jobs: canned reads, remembered writes."""

    def __init__(self, artists):
        self.artists, self.sql = artists, []

    def execute(self, sql, params=()):
        self.sql.append(sql)
        rows = [(a,) for a in self.artists]
        if "from ops.watermarks" in sql:
            rows = []
        elif "count(*)" in sql:
            rows = [(0,)]
        return mock.MagicMock(__iter__=lambda _: iter(rows), fetchone=lambda: rows[0] if rows else None)

    def commit(self):
        pass

    def wrote(self, table):
        return sum(f"insert into {table}" in sql for sql in self.sql)


class FakeMusicBrainz:
    """One release per artist. `trouble` maps an artist id to errors raised before it answers."""

    def __init__(self, trouble=None):
        self.trouble = trouble or {}
        self.requests = self.retried = 0

    def _maybe_fail(self, ids):
        for artist in ids:
            if self.trouble.get(artist):
                raise self.trouble[artist].pop(0)

    def get(self, path, query, limit, offset=0):
        ids = query.split("arid:(")[1].split(")")[0].split(" OR ")
        self._maybe_fail(ids)
        return {"count": len(ids), "release-groups": [self._release(a) for a in ids][offset : offset + limit]}

    def all_pages(self, path, key, max_requests, artist, **params):
        self._maybe_fail([artist])
        self.requests += 1
        return [self._release(artist)], True

    @staticmethod
    def _release(artist):
        return {"id": f"rg-{artist}", "artist-credit": [{"artist": {"id": artist}}]}


class JobTest(unittest.TestCase):
    def setUp(self):
        self.artists = [f"a{n:04}" for n in range(BATCH * 3)]
        self.conn, self.run_row, self.checks = FakeConn(self.artists), {"run_id": 1}, {}
        self.loaded = []

        def load_raw(conn, table, id_column, records, run_id, source):
            self.loaded += [r[0] for r in records]
            return {"new": len(records), "changed": 0}

        def record_check(conn, run_id, name, passed, detail=""):
            self.checks[name] = passed
            return passed

        for name, fake in (("load_raw", load_raw), ("record_check", record_check)):
            patch = mock.patch.object(ingest_releases, name, fake)
            patch.start()
            self.addCleanup(patch.stop)

    def incremental(self, mb):
        with mock.patch("sys.stderr"):
            return incremental(self.conn, mb, self.run_row, date(2026, 12, 20))

    def test_skipped_batch_is_recovered_on_the_second_pass(self):
        mb = FakeMusicBrainz({self.artists[0]: [MusicBrainzBusy("busy")]})
        self.assertTrue(self.incremental(mb))
        self.assertEqual(len(set(self.loaded)), len(self.artists))
        self.assertEqual(self.run_row["batches_done"], 3)
        self.assertEqual(self.conn.wrote("ops.watermarks"), 1)

    def test_missing_batch_keeps_the_rest_but_not_the_watermark(self):
        mb = FakeMusicBrainz({self.artists[0]: [MusicBrainzBusy("busy")] * 2})
        self.assertFalse(self.incremental(mb))
        self.assertEqual(len(self.loaded), BATCH * 2)
        self.assertFalse(self.checks["search loaded every batch"])
        self.assertEqual(self.conn.wrote("ops.watermarks"), 0)

    def test_run_with_a_missing_batch_still_reconciles_then_fails(self):
        mb = FakeMusicBrainz({self.artists[0]: [MusicBrainzBusy("busy")] * 2})
        tracked = mock.MagicMock()
        tracked.return_value.__enter__.return_value = self.run_row
        tracked.return_value.__exit__.return_value = False
        connection = mock.MagicMock()
        connection.return_value.__enter__.return_value = self.conn
        connection.return_value.__exit__.return_value = False
        with (
            mock.patch.object(ingest_releases, "MusicBrainz", lambda *a, **k: mb),
            mock.patch.object(ingest_releases, "tracked_run", tracked),
            mock.patch.object(ingest_releases, "connect", connection),
            mock.patch("sys.argv", ["ingest_releases.py", "--budget", "5"]),
            mock.patch("sys.stderr"),
            self.assertRaisesRegex(RuntimeError, "watermark not moved"),
        ):
            main()
        self.assertEqual(self.run_row["artists_checked"], 5)

    def test_incremental_out_of_time_is_incomplete(self):
        mb = FakeMusicBrainz({self.artists[BATCH]: [OutOfTime("time")] * 2})
        self.assertFalse(self.incremental(mb))
        self.assertEqual(len(self.loaded), BATCH)
        self.assertEqual(self.conn.wrote("ops.watermarks"), 0)

    def test_reconcile_stops_cleanly_out_of_time(self):
        mb = FakeMusicBrainz({self.artists[3]: [OutOfTime("time")]})
        reconcile(self.conn, mb, self.run_row, budget=100)
        self.assertEqual(self.run_row["artists_checked"], 3)

    def test_reconcile_stops_cleanly_when_busy(self):
        mb = FakeMusicBrainz({self.artists[2]: [MusicBrainzBusy("busy")]})
        reconcile(self.conn, mb, self.run_row, budget=100)
        self.assertEqual(self.run_row["artists_checked"], 2)
        self.assertEqual(self.conn.wrote("ops.artist_checks"), 2)
        self.assertIn("busy", self.run_row["reconcile_stopped"])


if __name__ == "__main__":
    unittest.main()
