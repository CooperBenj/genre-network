"""Ingestion logic without network or database. Run: python3 -m unittest discover data/pipeline/tests"""

import io
import json
import sys
import unittest
import urllib.error
from datetime import date
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))

from db import payload_hash  # noqa: E402
from ingest_releases import SEARCH_CAP, search_artists, search_window  # noqa: E402
from musicbrainz import MusicBrainz  # noqa: E402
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


class ClientTest(unittest.TestCase):
    def test_busy_then_ok_is_retried_with_backoff(self):
        answers = [http_error(503), http_error(503), io.BytesIO(json.dumps({"ok": 1}).encode())]
        sleeps = []

        def opener(request, timeout):
            answer = answers.pop(0)
            if isinstance(answer, Exception):
                raise answer
            return answer

        mb = MusicBrainz(pause=0, opener=opener, sleep=sleeps.append)
        self.assertEqual(mb.get("artist/x"), {"ok": 1})
        self.assertEqual((mb.requests, mb.retried), (3, 2))
        self.assertEqual([s for s in sleeps if s >= 5], [5, 10])

    def test_short_retry_after_does_not_shorten_backoff(self):
        busy = urllib.error.HTTPError("u", 503, "x", {"Retry-After": "1"}, io.BytesIO())
        answers = [busy, busy, io.BytesIO(b"{}")]
        sleeps = []

        def opener(request, timeout):
            answer = answers.pop(0)
            if isinstance(answer, Exception):
                raise answer
            return answer

        MusicBrainz(pause=0, opener=opener, sleep=sleeps.append).get("artist/x")
        self.assertEqual([s for s in sleeps if s >= 1], [5, 10])

    def test_bad_request_is_not_retried(self):
        def opener(request, timeout):
            raise http_error(400)

        mb = MusicBrainz(pause=0, opener=opener, sleep=lambda s: None)
        with self.assertRaises(urllib.error.HTTPError):
            mb.get("artist/x")
        self.assertEqual(mb.requests, 1)


if __name__ == "__main__":
    unittest.main()
