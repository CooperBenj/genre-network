"""Unit tests for related-artist scoring: pure computation over our own
relational data (genre, descriptor tags, era, region) — no network calls.

The controlling rule is that genre proximity dominates. Era, region and
descriptor overlap may re-order bands that are equally close in the genre
tree, but must never lift a distant-genre band above a near one, and must
never surface a band from an unrelated branch at all.
"""

from main import GenreTree, _compute_similar, _genre_lineage, _shared_genre_depth

GENRES = [
    {"id": "rock", "name": "Rock", "parent_genre_id": None},
    {"id": "punk", "name": "Punk", "parent_genre_id": "rock"},
    {"id": "oi", "name": "Oi!", "parent_genre_id": "punk"},
    {"id": "ska_punk", "name": "Ska Punk", "parent_genre_id": "punk"},
    {"id": "prog", "name": "Prog Rock", "parent_genre_id": "rock"},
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


def scores_for(base, others, tree=None):
    tree = tree or make_tree()
    return {e["band"]["id"]: e["score"] for e in _compute_similar(base, [base, *others], tree)}


# --- genre proximity ------------------------------------------------------


def test_shared_genre_depth_counts_common_lineage_prefix():
    tree = make_tree()
    assert _genre_lineage(tree, "oi") == ["rock", "punk", "oi"]
    assert _shared_genre_depth(_genre_lineage(tree, "oi"), _genre_lineage(tree, "oi")) == 3
    assert _shared_genre_depth(_genre_lineage(tree, "oi"), _genre_lineage(tree, "ska_punk")) == 2
    assert _shared_genre_depth(_genre_lineage(tree, "oi"), _genre_lineage(tree, "prog")) == 1
    assert _shared_genre_depth(_genre_lineage(tree, "oi"), _genre_lineage(tree, "jazz")) == 0


def test_closer_genre_always_outranks_more_distant_genre():
    base = make_band(genre_id="oi")
    scored = scores_for(
        base,
        [
            make_band(id="same_micro", genre_id="oi"),
            make_band(id="sibling_micro", genre_id="ska_punk"),
            make_band(id="same_family", genre_id="prog"),
        ],
    )
    assert scored["same_micro"] > scored["sibling_micro"] > scored["same_family"]


def test_unrelated_genre_family_is_excluded_entirely():
    base = make_band(genre_id="punk")
    scored = scores_for(base, [make_band(id="jazzer", genre_id="jazz")])
    assert "jazzer" not in scored


def test_band_without_a_genre_placement_gets_no_similar_artists():
    """Era and region alone describe "around at the same time, somewhere
    nearby" — that is not similarity, so we decline to guess."""
    base = make_band(genre_id=None, active_start_year=1980, region="UK")
    scored = scores_for(
        base, [make_band(id="contemporary", genre_id="jazz", active_start_year=1980, region="UK")]
    )
    assert scored == {}


# --- secondary signals cannot override proximity --------------------------


def test_secondary_signals_cannot_lift_a_distant_band_above_a_close_one():
    """The regression this scoring was rewritten for. Previously
    "same family + era + region" (20+10+10) tied "same genre" (40) exactly,
    and popularity broke the tie — which is how Bon Jovi (filed as plain
    "Rock") was offered as similar to Red Hot Chili Peppers ("Rock / Funk
    Rock"). A weaker genre match loaded with every secondary signal must
    still lose to a closer genre match that has none."""
    base = make_band(
        genre_id="oi",
        active_start_year=1980,
        active_end_year=1990,
        region="UK",
        descriptor_tags=["raw", "aggressive"],
    )
    distant_but_everything_else = make_band(
        id="distant",
        genre_id="prog",
        active_start_year=1980,
        active_end_year=1990,
        region="UK",
        descriptor_tags=["raw", "aggressive"],
        popularity=100,
    )
    close_but_nothing_else = make_band(
        id="close",
        genre_id="oi",
        active_start_year=2015,
        region="Japan",
        descriptor_tags=None,
        popularity=1,
    )
    scored = scores_for(base, [distant_but_everything_else, close_but_nothing_else])
    assert scored["close"] > scored["distant"]


def test_era_region_and_descriptors_reorder_within_the_same_proximity_tier():
    base = make_band(
        genre_id="oi",
        active_start_year=1980,
        active_end_year=1990,
        region="UK",
        descriptor_tags=["raw"],
    )
    rich = make_band(
        id="rich",
        genre_id="oi",
        active_start_year=1982,
        active_end_year=1988,
        region="UK",
        descriptor_tags=["raw"],
    )
    plain = make_band(id="plain", genre_id="oi")
    scored = scores_for(base, [rich, plain])
    assert scored["rich"] > scored["plain"]


def test_equal_specificity_breaks_ties_among_top_level_placements():
    """~30% of the catalog sits on a bare top-level node, where every
    candidate ties on proximity. Prefer another equally-unspecific entry
    over one filed three levels deep in a different branch."""
    base = make_band(genre_id="rock")
    scored = scores_for(
        base,
        [
            make_band(id="also_generic", genre_id="rock", popularity=1),
            make_band(id="hyper_specific", genre_id="oi", popularity=100),
        ],
    )
    assert scored["also_generic"] > scored["hyper_specific"]


# --- housekeeping ---------------------------------------------------------


def test_excludes_self_and_low_confidence():
    base = make_band()
    low_confidence = make_band(id="low", genre_id="punk", genre_confidence=0.1)
    scored = scores_for(base, [low_confidence])
    assert scored == {}


def test_capped_at_max_similar():
    base = make_band()
    many = [make_band(id=f"b{i}", genre_id="punk") for i in range(20)]
    assert len(_compute_similar(base, [base, *many], make_tree())) == 8


def test_explanation_names_the_shared_genre():
    base = make_band(genre_id="oi")
    results = _compute_similar(base, [base, make_band(id="peer", genre_id="ska_punk")], make_tree())
    assert "Punk" in results[0]["reasons"][0]
