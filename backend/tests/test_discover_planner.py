"""Unit tests for the /discover query planner's pure logic: plan validation,
execution/scoring, and explanation text. No network calls (Claude or
Supabase) — these run in CI on every push. The live end-to-end eval suite
that exercises the real planner against real data lives in
test_discover_eval.py and is gated on live credentials.
"""

import main
from main import (
    DESCRIPTOR_VOCABULARY,
    EraRange,
    GenreTree,
    QueryPlan,
    _build_explanation,
    _execute_plan,
    _validate_plan,
)

GENRES = [
    {"id": "rock", "name": "Rock", "parent_genre_id": None},
    {"id": "punk", "name": "Punk", "parent_genre_id": "rock"},
    {"id": "uk82", "name": "UK82", "parent_genre_id": "punk"},
    {"id": "jazz", "name": "Jazz", "parent_genre_id": None},
]


def make_tree() -> GenreTree:
    return GenreTree(GENRES)


def make_band(**overrides) -> dict:
    band = {
        "id": "b1",
        "name": "Test Band",
        "musicbrainz_id": "12345678-abcd-4ef0-9876-0123456789ab",
        "country": "GB",
        "genre_id": "uk82",
        "genre_confidence": None,
        "popularity": 50,
        "active_start_year": None,
        "active_end_year": None,
        "region": None,
        "descriptor_tags": None,
    }
    band.update(overrides)
    return band


# --- _validate_plan ---------------------------------------------------------


def test_validate_plan_drops_hallucinated_genre():
    plan = QueryPlan(genre_candidates=["Made-Up Genre", "Punk"])
    validated = _validate_plan(plan, make_tree(), region_names=set())
    assert validated.genre_candidates == ["Punk"]


def test_validate_plan_canonicalizes_casing_and_dedupes():
    plan = QueryPlan(genre_candidates=["punk", "PUNK", "Rock"])
    validated = _validate_plan(plan, make_tree(), region_names=set())
    assert validated.genre_candidates == ["Punk", "Rock"]


def test_validate_plan_caps_at_five_genres():
    plan = QueryPlan(genre_candidates=["Rock", "Punk", "UK82", "Jazz"] * 3)
    validated = _validate_plan(plan, make_tree(), region_names=set())
    assert len(validated.genre_candidates) <= 5


def test_validate_plan_drops_off_vocabulary_descriptor():
    plan = QueryPlan(mood_descriptors=["aggressive", "hard-hitting"])
    validated = _validate_plan(plan, make_tree(), region_names=set())
    assert validated.mood_descriptors == ["aggressive"]
    assert all(d in DESCRIPTOR_VOCABULARY for d in validated.mood_descriptors)


def test_validate_plan_drops_region_not_in_live_vocabulary():
    plan = QueryPlan(region="Atlantis")
    validated = _validate_plan(plan, make_tree(), region_names={"UK", "US"})
    assert validated.region is None

    plan2 = QueryPlan(region="UK")
    validated2 = _validate_plan(plan2, make_tree(), region_names={"UK", "US"})
    assert validated2.region == "UK"


def test_validate_plan_clamps_implausible_era_to_null():
    plan = QueryPlan(era_range=EraRange(start_year=1800, end_year=2200))
    validated = _validate_plan(plan, make_tree(), region_names=set())
    assert validated.era_range is None


def test_validate_plan_keeps_plausible_era():
    plan = QueryPlan(era_range=EraRange(start_year=1980, end_year=1984))
    validated = _validate_plan(plan, make_tree(), region_names=set())
    assert validated.era_range.start_year == 1980
    assert validated.era_range.end_year == 1984


# --- _execute_plan -----------------------------------------------------------


def test_execute_plan_genre_hard_filter_excludes_unrelated_bands():
    tree = make_tree()
    bands = [make_band(id="punk-band", genre_id="uk82"), make_band(id="jazz-band", genre_id="jazz")]
    plan = QueryPlan(genre_candidates=["Punk"])
    scored = _execute_plan(
        plan, tree, bands, era_ready=False, region_ready=False, descriptor_ready=False
    )
    ids = {e["band"]["id"] for e in scored}
    assert ids == {"punk-band"}


def test_execute_plan_scores_exact_genre_above_descendant_match():
    tree = make_tree()
    bands = [make_band(id="exact", genre_id="punk"), make_band(id="descendant", genre_id="uk82")]
    plan = QueryPlan(genre_candidates=["Punk"])
    scored = {
        e["band"]["id"]: e["score"] for e in _execute_plan(plan, tree, bands, False, False, False)
    }
    assert scored["exact"] > scored["descendant"]


def test_execute_plan_region_filter_excludes_everything_when_schema_not_ready():
    tree = make_tree()
    bands = [make_band(genre_id="uk82", region="UK")]
    plan = QueryPlan(genre_candidates=["Punk"], region="UK")
    scored = _execute_plan(
        plan, tree, bands, era_ready=False, region_ready=False, descriptor_ready=False
    )
    assert scored == []


def test_execute_plan_region_filter_matches_when_ready():
    tree = make_tree()
    bands = [
        make_band(id="uk-band", genre_id="uk82", region="UK"),
        make_band(id="us-band", genre_id="uk82", region="US"),
    ]
    plan = QueryPlan(genre_candidates=["Punk"], region="UK")
    scored = _execute_plan(
        plan, tree, bands, era_ready=False, region_ready=True, descriptor_ready=False
    )
    assert [e["band"]["id"] for e in scored] == ["uk-band"]


def test_execute_plan_era_is_a_soft_boost_not_a_filter():
    tree = make_tree()
    bands = [
        make_band(id="matches-era", genre_id="uk82", active_start_year=1978, active_end_year=1983),
        make_band(id="no-era-data", genre_id="uk82"),
    ]
    plan = QueryPlan(genre_candidates=["Punk"], era_range=EraRange(start_year=1980, end_year=1984))
    scored = {
        e["band"]["id"]: e["score"] for e in _execute_plan(plan, tree, bands, True, False, False)
    }
    # Both survive (era never excludes); the overlapping one scores higher.
    assert set(scored) == {"matches-era", "no-era-data"}
    assert scored["matches-era"] > scored["no-era-data"]


def test_execute_plan_descriptor_overlap_scores_proportionally():
    tree = make_tree()
    bands = [
        make_band(id="full-overlap", genre_id="uk82", descriptor_tags=["raw", "aggressive"]),
        make_band(id="partial-overlap", genre_id="uk82", descriptor_tags=["raw"]),
        make_band(id="no-overlap", genre_id="uk82", descriptor_tags=["dreamy"]),
    ]
    plan = QueryPlan(genre_candidates=["Punk"], mood_descriptors=["raw", "aggressive"])
    scored = {
        e["band"]["id"]: e["score"] for e in _execute_plan(plan, tree, bands, False, False, True)
    }
    assert scored["full-overlap"] > scored["partial-overlap"] > scored["no-overlap"]


def test_execute_plan_hides_low_confidence_placements():
    tree = make_tree()
    bands = [
        make_band(id="confident", genre_id="uk82", genre_confidence=0.9),
        make_band(id="contradicted", genre_id="uk82", genre_confidence=0.1),
        make_band(id="unknown", genre_id="uk82", genre_confidence=None),
    ]
    plan = QueryPlan(genre_candidates=["Punk"])
    scored = {e["band"]["id"] for e in _execute_plan(plan, tree, bands, False, False, False)}
    assert scored == {"confident", "unknown"}


def test_execute_plan_ranks_by_score_then_popularity():
    tree = make_tree()
    bands = [
        make_band(id="low-pop", genre_id="punk", popularity=10),
        make_band(id="high-pop", genre_id="punk", popularity=90),
    ]
    plan = QueryPlan(genre_candidates=["Punk"])
    scored = _execute_plan(plan, tree, bands, False, False, False)
    assert [e["band"]["id"] for e in scored] == ["high-pop", "low-pop"]


def test_execute_plan_empty_plan_matches_nothing():
    tree = make_tree()
    bands = [make_band()]
    scored = _execute_plan(QueryPlan(), tree, bands, False, False, False)
    assert scored == []


# --- _build_explanation ------------------------------------------------------


def test_explanation_cites_matched_fields_only():
    tree = make_tree()
    band = make_band(genre_id="uk82", active_start_year=1980, active_end_year=1983, region="UK")
    plan = QueryPlan(
        genre_candidates=["Punk"], era_range=EraRange(start_year=1980, end_year=1984), region="UK"
    )
    scored = _execute_plan(
        plan, tree, [band], era_ready=True, region_ready=True, descriptor_ready=False
    )
    entry = scored[0]
    genre_path = main._genre_path_names(tree, band["genre_id"])
    explanation = _build_explanation(band, genre_path[-1], plan, entry)
    assert "UK82" in explanation or "Punk" in explanation
    assert "1980" in explanation
    assert "UK" in explanation


def test_explanation_falls_back_when_nothing_matched():
    entry = {"genre_matched_via_descendant": False, "era_matched": False, "matched_descriptors": []}
    explanation = _build_explanation(make_band(), None, QueryPlan(), entry)
    assert explanation == "Matched on general catalog relevance."
