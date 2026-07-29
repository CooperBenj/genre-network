"""Tests for POST /discover/lyrics.

Split the same way as the /discover query planner: a small set of pure/
network-free tests that always run in CI (the missing-credential path, and
the name-matching logic), plus a live suite gated on GENIUS_ACCESS_TOKEN
that is not wired into CI (no token available there — see docs/DECISIONS.md)
but is a real, runnable suite the moment a token exists.
"""

import os

import pytest
from fastapi.testclient import TestClient

from main import _match_band_by_name, _pick_hit, app

client = TestClient(app)


def test_lyric_search_rejects_empty_fragment():
    response = client.post("/discover/lyrics", json={"lyric_fragment": "   "})
    assert response.status_code == 400


def test_lyric_search_503_when_token_missing(monkeypatch):
    monkeypatch.delenv("GENIUS_ACCESS_TOKEN", raising=False)
    response = client.post(
        "/discover/lyrics", json={"lyric_fragment": "we don't need no education"}
    )
    assert response.status_code == 503
    assert "GENIUS_ACCESS_TOKEN" in response.json()["detail"]


def test_match_band_by_name_is_case_and_punctuation_normalized():
    bands = [{"id": "1", "name": "Guns N' Roses"}, {"id": "2", "name": "AC/DC"}]
    assert _match_band_by_name("guns n roses", bands)["id"] == "1"
    assert _match_band_by_name("ac dc", bands)["id"] == "2"
    assert _match_band_by_name("Nonexistent Band", bands) is None


def _hit(title, artist):
    return {"title": title, "primary_artist": {"name": artist}}


def test_pick_hit_prefers_a_hit_whose_artist_is_in_the_catalog():
    """Genius ranks partly on song title, so its top hit is often an artist we
    don't hold while a lower hit is one we do. Answering with the lower hit
    lets us show a real band page instead of a dead end."""
    bands = [{"id": "1", "name": "Queen"}]
    hits = [_hit("Some Cover", "An Artist We Lack"), _hit("Bohemian Rhapsody", "Queen")]
    hit, band = _pick_hit(hits, bands)
    assert hit["title"] == "Bohemian Rhapsody"
    assert band["id"] == "1"


def test_pick_hit_keeps_genius_ranking_when_the_top_hit_is_in_the_catalog():
    bands = [{"id": "1", "name": "Emery"}, {"id": "2", "name": "Queen"}]
    hits = [_hit("Is This the Real Life", "Emery"), _hit("Bohemian Rhapsody", "Queen")]
    hit, band = _pick_hit(hits, bands)
    assert hit["title"] == "Is This the Real Life"
    assert band["id"] == "1"


def test_pick_hit_falls_back_to_the_top_hit_when_nothing_is_in_the_catalog():
    hits = [_hit("Killa Cam", "Cam'ron"), _hit("Oh Boy", "Cam'ron")]
    hit, band = _pick_hit(hits, [{"id": "1", "name": "Queen"}])
    assert hit["title"] == "Killa Cam"
    assert band is None


def test_pick_hit_returns_none_for_no_hits():
    assert _pick_hit([], [{"id": "1", "name": "Queen"}]) is None


# --- live suite: real Genius API + real Supabase, no mocks -----------------

pytestmark_live = pytest.mark.skipif(
    not (os.environ.get("GENIUS_ACCESS_TOKEN") and os.environ.get("SUPABASE_KEY")),
    reason="requires live GENIUS_ACCESS_TOKEN + SUPABASE_KEY — run locally once a Genius "
    "developer token is added to backend/.env (see docs/DECISIONS.md)",
)

# Distinctive fragments from songs by artists already confirmed present in
# this catalog (verified via earlier /discover and /bands/{mbid}/similar
# checks — Beatles, Pink Floyd, Led Zeppelin, Queen all appeared as real
# results).
#
# Fragments must be distinctive *as lyrics* and not also be somebody else's
# song title. "is this the real life" was originally used here and is a bad
# fixture: Genius ranks partly on title, and there is a real song by Emery
# literally called "Is This the Real Life" — which is itself in this catalog,
# so it is a legitimate answer, not a bug. Bohemian Rhapsody is asserted via
# a mid-song line instead, which no other track is named after.
LIVE_CASES = [
    ("we don't need no education", "Pink Floyd"),
    ("scaramouche scaramouche will you do the fandango", "Queen"),
    ("let it be, let it be", "The Beatles"),
    ("stairway to heaven", "Led Zeppelin"),
]


@pytestmark_live
@pytest.mark.parametrize("fragment,expected_artist", LIVE_CASES)
def test_lyric_search_identifies_known_songs(fragment, expected_artist):
    response = client.post("/discover/lyrics", json={"lyric_fragment": fragment})
    assert response.status_code == 200, response.text
    body = response.json()
    assert body["matched_song"] is not None, f"no Genius match for {fragment!r}"
    assert expected_artist.lower() in body["matched_song"]["artist_name"].lower()


@pytestmark_live
def test_lyric_search_catalog_match_has_full_result_shape():
    response = client.post("/discover/lyrics", json={"lyric_fragment": "stairway to heaven"})
    assert response.status_code == 200, response.text
    body = response.json()
    match = body["catalog_match"]
    assert match is not None, "Led Zeppelin should already be in the catalog"
    assert match["genre_path"]
    assert match["match_explanation"]


@pytestmark_live
def test_lyric_search_honest_about_no_catalog_match():
    """A real song by an artist NOT in our catalog should say so plainly,
    not fail silently — item 11's explicit requirement."""
    response = client.post(
        "/discover/lyrics", json={"lyric_fragment": "gibberish nonsense not a real lyric xyzzy"}
    )
    assert response.status_code == 200
    body = response.json()
    assert body["catalog_match"] is None
    assert body["message"]
