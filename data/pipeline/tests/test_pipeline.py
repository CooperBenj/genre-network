"""Run from the repo root: python3 -m unittest discover data/pipeline/tests"""

import sys
import tempfile
import unittest
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))

from checks import run_checks  # noqa: E402
from extract import extract  # noqa: E402
from transform import load_tree, transform  # noqa: E402

TREE = """Rock
  Punk Rock: punk, punk rock
  Hard Rock
Jazz
"""


def artist(id, name, genres, begin="1975", country="GB"):
    return {
        "id": id,
        "name": name,
        "country": country,
        "type": "Group",
        "life-span": {"begin": begin, "end": None},
        "genres": [{"name": g, "count": c} for g, c in genres],
    }


class PipelineTest(unittest.TestCase):
    def setUp(self):
        self.dir = tempfile.TemporaryDirectory()
        path = Path(self.dir.name) / "tree.txt"
        path.write_text(TREE)
        self.nodes = load_tree(path)

    def tearDown(self):
        self.dir.cleanup()

    def test_tree_parents_and_tags(self):
        punk = next(n for n in self.nodes if n["slug"] == "punk-rock")
        self.assertEqual(punk["parent"], "rock")
        self.assertEqual(punk["tags"], ["punk", "punk rock"])

    def test_subgenre_votes_place_artist_under_parent_too(self):
        catalog, _ = transform([artist("a", "The Clash", [("punk", 10)])], self.nodes)
        self.assertEqual(catalog["artists"][0]["genres"], ["rock", "punk-rock"])

    def test_weak_genre_votes_are_ignored(self):
        catalog, _ = transform([artist("a", "Band", [("punk", 10), ("jazz", 1)])], self.nodes)
        self.assertNotIn("jazz", catalog["artists"][0]["genres"])

    def test_bad_records_are_quarantined_with_a_reason(self):
        raw = [artist("a", "Кино", [("punk", 5)]), {"id": "b"}, artist("c", "Ramones", [("punk", 5)])]
        catalog, quarantine = transform(raw, self.nodes)
        self.assertEqual([a["name"] for a in catalog["artists"]], ["Ramones"])
        self.assertEqual(
            sorted(q["reason"] for q in quarantine), ["missing id or name", "name not in Latin script"]
        )

    def test_artists_sorted_by_votes(self):
        raw = [artist("a", "Small", [("punk", 2)]), artist("b", "Big", [("punk", 50)])]
        catalog, _ = transform(raw, self.nodes)
        self.assertEqual([a["name"] for a in catalog["artists"]], ["Big", "Small"])

    def test_checks_flag_impossible_years(self):
        catalog, _ = transform([artist("a", "Band", [("punk", 5)], begin="2999")], self.nodes)
        gates = {g["gate"]: g["passed"] for g in run_checks(catalog, raw_count=1)}
        self.assertFalse(gates["years are plausible"])
        self.assertTrue(gates["every artist genre exists"])

    def test_extract_skips_cached_and_records_missing(self):
        raw_dir = Path(self.dir.name) / "raw"
        raw_dir.mkdir()
        (raw_dir / "cached.json").write_text("{}")
        calls = []

        def fake_fetch(artist_id):
            calls.append(artist_id)
            return None if artist_id == "gone" else {"id": artist_id}

        result = extract(["cached", "new", "gone"], raw_dir, fetch=fake_fetch, pause=0)
        self.assertEqual(calls, ["new", "gone"])
        self.assertEqual(result["fetched"], 1)
        self.assertEqual(result["not_found"], ["gone"])
        self.assertTrue((raw_dir / "new.json").exists())


if __name__ == "__main__":
    unittest.main()
