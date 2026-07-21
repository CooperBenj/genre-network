"""Unit tests for related-artist scoring: pure computation over our own
relational data (genre, descriptor tags, era, region) — no network calls."""

from main import GenreTree, _compute_similar

GENRES = [
    {"id": "rock", "name": "Rock", "parent_genre_id": None},
    {"id": "punk", "name": "Punk", "parent_genre_id": "rock"},
    {"id": "jazz", "name": "Jazz", "parent_genre_id": None},
]


def make_tree() -> GenreTree:
    return GenreTree(GENRES)


def make_band(**overrides) -> dict:
    band = {
        "id": "b1",
        "name": "Base Band",
        "musicbrainz_id": "mbid-1",
        "genre_id": "punk",
        "genre_confidence": None,
        "popularity": 50,
        "active_start_year": None,
        "active_end_year": None,
        "region": None,
        "descriptor_tags": None,
    }
    band.update(overrides)
    return band


def test_same_genre_scores_above_same_family():
    base = make_band()
    same_genre = make_band(id="same", genre_id="punk")
    same_family = make_band(id="family", genre_id="rock")
    other = make_band(id="other", genre_id="jazz")
    scored = {
        e["band"]["id"]: e["score"]
        for e in _compute_similar(base, [base, same_genre, same_family, other], make_tree())
    }
    assert scored["same"] > scored["family"]
    assert "other" not in scored


def test_descriptor_overlap_contributes():
    base = make_band(descriptor_tags=["raw", "aggressive"])
    full = make_band(id="full", genre_id="jazz", descriptor_tags=["raw", "aggressive"])
    partial = make_band(id="partial", genre_id="jazz", descriptor_tags=["raw"])
    scored = {
        e["band"]["id"]: e["score"]
        for e in _compute_similar(base, [base, full, partial], make_tree())
    }
    assert scored["full"] > scored["partial"]


def test_era_and_region_overlap_add_score():
    base = make_band(active_start_year=1980, active_end_year=1985, region="UK")
    matches_both = make_band(
        id="both", genre_id="jazz", active_start_year=1982, active_end_year=1988, region="UK"
    )
    matches_neither = make_band(
        id="neither", genre_id="jazz", active_start_year=2010, active_end_year=2015, region="US"
    )
    scored = {
        e["band"]["id"]: e["score"]
        for e in _compute_similar(base, [base, matches_both, matches_neither], make_tree())
    }
    assert "both" in scored
    assert "neither" not in scored


def test_excludes_self_and_low_confidence():
    base = make_band()
    low_confidence = make_band(id="low", genre_id="punk", genre_confidence=0.1)
    scored = {e["band"]["id"] for e in _compute_similar(base, [base, low_confidence], make_tree())}
    assert scored == set()


def test_capped_at_max_similar():
    base = make_band()
    many = [make_band(id=f"b{i}", genre_id="punk") for i in range(20)]
    scored = _compute_similar(base, [base, *many], make_tree())
    assert len(scored) == 8
