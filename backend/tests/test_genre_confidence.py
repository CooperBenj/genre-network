import sys
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parents[2] / "data" / "cleaning"))

from genre_confidence import (  # noqa: E402
    CONF_ANCESTOR_TOP2,
    CONF_CONTRADICTED,
    CONF_TOP2,
    GenreTree,
    normalize_name,
    propose_genre,
    score_assignment,
    weighted_tags,
)

GENRES = [
    {"id": "g-rock", "name": "Rock", "parent_genre_id": None},
    {"id": "g-hiphop", "name": "Hip-Hop", "parent_genre_id": None},
    {"id": "g-drill", "name": "Drill", "parent_genre_id": "g-hiphop"},
    {"id": "g-pop", "name": "Pop", "parent_genre_id": None},
]
TREE = GenreTree(GENRES)


def artist(tags: dict[str, int], genres: dict[str, int] | None = None) -> dict:
    return {
        "tags": [{"name": n, "count": c} for n, c in tags.items()],
        "genres": [{"name": n, "count": c} for n, c in (genres or {}).items()],
    }


def test_normalize_unifies_punctuation():
    assert normalize_name("Hip-Hop") == normalize_name("hip hop") == "hip hop"
    assert normalize_name("R&B") == "r and b"


def test_weighted_tags_merges_and_sorts():
    a = artist({"rock": 5, "pop": 12}, genres={"rock": 7})
    assert weighted_tags(a) == [("pop", 12), ("rock", 7)]


def test_top_voted_tag_scores_high():
    tags = weighted_tags(artist({"rock": 10, "pop": 3}))
    confidence, _ = score_assignment(tags, "g-rock", TREE)
    assert confidence == CONF_TOP2


def test_cross_tagged_mainstream_artist_scores_near_zero():
    # The Elton John case: hip hop tag exists in search but not in the
    # artist's actual voted tags.
    tags = weighted_tags(artist({"pop": 20, "rock": 15, "piano": 5}))
    confidence, _ = score_assignment(tags, "g-hiphop", TREE)
    assert confidence == CONF_CONTRADICTED


def test_descendant_tag_supports_parent_genre():
    tags = weighted_tags(artist({"drill": 8, "grime": 2}))
    confidence, _ = score_assignment(tags, "g-hiphop", TREE)
    assert confidence == CONF_TOP2


def test_ancestor_only_support_is_medium():
    tags = weighted_tags(artist({"hip hop": 9, "trap": 4}))
    confidence, _ = score_assignment(tags, "g-drill", TREE)
    assert confidence == CONF_ANCESTOR_TOP2


def test_no_tag_data_is_unknown_not_wrong():
    confidence, reason = score_assignment([], "g-rock", TREE)
    assert confidence is None
    assert reason == "no tag data"


def test_propose_genre_from_top_tags():
    tags = weighted_tags(artist({"pop": 20, "rock": 15, "hip hop": 1}))
    proposal = propose_genre(tags, TREE)
    assert proposal is not None
    assert proposal[0] == "g-pop"


def test_propose_genre_requires_top_two():
    tags = weighted_tags(artist({"jazz fusion": 9, "funk": 7, "rock": 2}))
    assert propose_genre(tags, TREE) is None
