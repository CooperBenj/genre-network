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

from main import _match_band_by_name, app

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


# --- live suite: real Genius API + real Supabase, no mocks -----------------

pytestmark_live = pytest.mark.skipif(
    not (os.environ.get("GENIUS_ACCESS_TOKEN") and os.environ.get("SUPABASE_KEY")),
    reason="requires live GENIUS_ACCESS_TOKEN + SUPABASE_KEY — run locally once a Genius "
    "developer token is added to backend/.env (see docs/DECISIONS.md)",
)

# Distinctive fragments from songs by artists already confirmed present in
# this catalog (verified via earlier /discover and /bands/{mbid}/similar
# checks this session — Beatles, Pink Floyd, Led Zeppelin, Queen, Radiohead,
# Kinks all appeared as real results).
LIVE_CASES = [
    ("we don't need no education", "Pink Floyd"),
    ("is this the real life", "Queen"),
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
