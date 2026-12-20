"""Health log logic without network or database."""

import csv
import sys
import tempfile
import unittest
from contextlib import contextmanager
from datetime import date, datetime, timedelta, timezone
from pathlib import Path

import psycopg

ROOT = Path(__file__).resolve().parents[3]
sys.path.insert(0, str(ROOT / "data" / "pipeline"))
sys.path.insert(0, str(ROOT / "tools"))

from mask_secrets import parts  # noqa: E402
from privacy_check import ALLOWED_EMAIL, problems_in  # noqa: E402
from publish_report import publish  # noqa: E402

NOW = datetime(2026, 12, 21, 11, 0, tzinfo=timezone.utc)
START = NOW - timedelta(minutes=95)


class Result(list):
    def fetchall(self):
        return self

    def fetchone(self):
        return self[0] if self else None


def database(status="succeeded", finished=NOW, watermark=date(2026, 12, 21), started=START):
    metrics = {"requests": 900, "incremental_new": 3, "reconcile_new": 4, "note": "private-detail"}

    class Conn:
        def execute(self, sql, params=()):
            if "check_results" in sql:
                return Result([(7, "search loaded every batch", status == "succeeded")])
            if "watermarks" in sql:
                return Result([(watermark,)] if watermark else [])
            return Result([(7, started, finished, status, metrics)])

    @contextmanager
    def open_db():
        yield Conn()

    return open_db


def unreachable():
    raise psycopg.OperationalError("secret-host refused")


class PublishTest(unittest.TestCase):
    def setUp(self):
        folder = tempfile.TemporaryDirectory()
        self.addCleanup(folder.cleanup)
        self.out = Path(folder.name)

    def run_publish(self, open_db, result="success"):
        return publish(self.out, NOW.date(), NOW, result, "123", open_db)

    def rows(self):
        with (self.out / "runs.csv").open(newline="") as f:
            return list(csv.DictReader(f))

    def everything(self):
        return "".join(p.read_text() for p in self.out.rglob("*") if p.is_file())

    def test_success(self):
        self.assertEqual(self.run_publish(database()), "succeeded")
        row = self.rows()[0]
        self.assertEqual((row["new_releases"], row["minutes"], row["loaded_through"]), ("7", "95", "2026-12-21"))
        self.assertIn("1 of 1 runs succeeded", self.everything())
        self.assertTrue((self.out / "reports" / "2026-12-21.md").exists())

    def test_failure_names_the_check(self):
        self.assertEqual(self.run_publish(database("failed"), "failure"), "failed")
        self.assertIn("**failed**: search loaded every batch", self.everything())

    def test_killed_run_is_failed(self):
        self.assertEqual(self.run_publish(database("running", finished=None), "cancelled"), "failed")

    def test_killed_run_closed_days_later_has_no_duration(self):
        self.run_publish(database("failed", finished=START + timedelta(days=3)), "failure")
        self.assertEqual(self.rows()[0]["minutes"], "")

    def test_database_down_still_logs_the_run(self):
        self.assertEqual(self.run_publish(unreachable, "failure"), "failed")
        self.assertEqual(self.rows()[0]["run"], "github-123")

    def test_failure_before_ingestion_is_not_hidden_by_yesterdays_run(self):
        yesterday = START - timedelta(days=1)
        self.assertEqual(self.run_publish(database(started=yesterday, finished=yesterday), "failure"), "failed")
        self.assertEqual([r["run"] for r in self.rows()], ["7", "github-123"])

    def test_publishing_twice_changes_nothing(self):
        self.run_publish(database())
        before = self.everything()
        self.run_publish(database())
        self.assertEqual(self.everything(), before)

    def test_old_watermark_is_stale(self):
        self.run_publish(database(watermark=date(2026, 12, 15)))
        self.assertIn("**stale**", self.everything())

    def test_private_text_never_published(self):
        self.run_publish(database())
        self.run_publish(unreachable, "failure")
        self.assertNotIn("private-detail", self.everything())
        self.assertNotIn("secret-host", self.everything())


class PrivacyTest(unittest.TestCase):
    def test_mask_covers_each_part(self):
        url = "postgresql" + "://postgres.projref:p%40ss" + "@db.example.net:5432/postgres"
        self.assertEqual(parts(url), {"db.example.net", "p%40ss", "p@ss", "postgres.projref", "projref"})

    def test_finds_personal_details(self):
        self.assertEqual(problems_in("ok\nsomeone" + "@example.com"), [(2, "email address")])
        self.assertEqual(problems_in("/home" + "/someone/x"), [(1, "home folder")])
        self.assertEqual(problems_in("@app.get('/x')"), [])

    def test_noreply_addresses_are_fine(self):
        self.assertTrue(ALLOWED_EMAIL.search("1+name@users.noreply.github.com"))
        self.assertFalse(ALLOWED_EMAIL.search("name" + "@example.com"))


if __name__ == "__main__":
    unittest.main()
