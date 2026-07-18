"""Score how well an artist's MusicBrainz tag votes support a genre assignment.

MusicBrainz search-by-tag matches any artist that has ever been tagged with a
genre string, no matter how few votes that tag has relative to the artist's
other tags — which is how a broadly cross-tagged artist like Elton John ends
up "in" Hip-Hop. This module turns the artist's actual per-tag vote counts
(from `fetch_artist_details`, inc=genres+tags) into a confidence score for a
specific genre assignment:

  - assigned genre (or one of its descendants in our tree) is the artist's
    #1 or #2 most-voted tag  -> high confidence (the top-1-2 rule)
  - present but ranked lower -> medium/low
  - only an ancestor matches (tags support "Hip-Hop" but the band is filed
    under the "Drill" micro-genre)                       -> medium/low
  - artist has real tag data and the genre appears nowhere -> near zero
  - artist has no tag data at all -> None (unknown, not evidence of error)

Pure functions over already-fetched data; no network calls here.
"""

import re
import unicodedata
from collections import defaultdict

# Confidence levels keyed by how the assigned genre matched the artist's tags.
CONF_TOP2 = 0.9  # genre family is a top-2 voted tag
CONF_RANK3_5 = 0.6  # voted, but ranked 3-5
CONF_RANK_LOWER = 0.4  # voted, ranked 6+
CONF_ANCESTOR_TOP2 = 0.55  # only a broader parent genre is a top-2 tag
CONF_ANCESTOR_LOWER = 0.35  # only a broader parent genre, ranked lower
CONF_WEAK_CONTRADICTION = 0.2  # 1-2 tags, none match
CONF_CONTRADICTED = 0.05  # 3+ tags, none match

# Below this, an assignment is treated as wrong and reassigned/removed.
MIN_KEEP_CONFIDENCE = 0.5
# A reassignment target must be within the artist's top-N voted tags.
REASSIGN_TOP_N = 2


def normalize_name(name: str) -> str:
    """Fold a genre/tag name to a comparable key: casefold, strip accents,
    unify punctuation ("Hip-Hop", "hip hop", "Hip Hop" all -> "hip hop")."""
    folded = unicodedata.normalize("NFKD", name).encode("ascii", "ignore").decode()
    folded = folded.casefold().replace("&", " and ")
    folded = re.sub(r"[^a-z0-9]+", " ", folded)
    return " ".join(folded.split())


class GenreTree:
    """Lookup helper over the genres table rows (id, name, parent_genre_id)."""

    def __init__(self, rows: list[dict]):
        self.by_id = {row["id"]: row for row in rows}
        self.children = defaultdict(list)
        for row in rows:
            if row["parent_genre_id"]:
                self.children[row["parent_genre_id"]].append(row["id"])
        self.id_by_norm_name: dict[str, str] = {}
        for row in rows:
            # First writer wins so duplicates don't flip targets between runs.
            self.id_by_norm_name.setdefault(normalize_name(row["name"]), row["id"])

    def name(self, genre_id: str) -> str:
        return self.by_id[genre_id]["name"]

    def descendants(self, genre_id: str) -> set[str]:
        found: set[str] = set()
        stack = [genre_id]
        while stack:
            for child in self.children.get(stack.pop(), []):
                if child not in found:
                    found.add(child)
                    stack.append(child)
        return found

    def ancestors(self, genre_id: str) -> set[str]:
        found: set[str] = set()
        current = self.by_id.get(genre_id)
        while (
            current
            and current["parent_genre_id"]
            and current["parent_genre_id"] not in found
        ):
            found.add(current["parent_genre_id"])
            current = self.by_id.get(current["parent_genre_id"])
        return found

    def norm_names(self, genre_ids: set[str]) -> set[str]:
        return {
            normalize_name(self.by_id[g]["name"]) for g in genre_ids if g in self.by_id
        }


def weighted_tags(artist: dict) -> list[tuple[str, int]]:
    """The artist's tags sorted by vote count (descending, then name).

    Merges the curated `genres` list with raw `tags`, keeping the higher
    count when both carry the same name. Zero/negative-vote tags are dropped.
    """
    counts: dict[str, int] = {}
    for source in ("genres", "tags"):
        for entry in artist.get(source) or []:
            name = normalize_name(entry.get("name", ""))
            count = entry.get("count") or 0
            if name and count > 0:
                counts[name] = max(counts.get(name, 0), count)
    return sorted(counts.items(), key=lambda item: (-item[1], item[0]))


def score_assignment(
    tags: list[tuple[str, int]], genre_id: str, tree: GenreTree
) -> tuple[float | None, str]:
    """Confidence that `genre_id` is a correct placement, plus a short reason.

    Returns (None, ...) when the artist has no tag votes at all — absence of
    community tagging is unknown-ness, not evidence the placement is wrong.
    """
    if not tags:
        return None, "no tag data"

    family = tree.norm_names({genre_id} | tree.descendants(genre_id))
    ancestor_names = tree.norm_names(tree.ancestors(genre_id))

    for rank, (tag, count) in enumerate(tags, start=1):
        if tag in family:
            if rank <= 2:
                return CONF_TOP2, f"top-{rank} tag '{tag}' ({count} votes)"
            if rank <= 5:
                return CONF_RANK3_5, f"rank-{rank} tag '{tag}' ({count} votes)"
            return CONF_RANK_LOWER, f"rank-{rank} tag '{tag}' ({count} votes)"

    for rank, (tag, count) in enumerate(tags, start=1):
        if tag in ancestor_names:
            conf = CONF_ANCESTOR_TOP2 if rank <= 2 else CONF_ANCESTOR_LOWER
            return (
                conf,
                f"only parent genre '{tag}' tagged (rank {rank}, {count} votes)",
            )

    if len(tags) >= 3:
        return CONF_CONTRADICTED, f"none of {len(tags)} voted tags match"
    return CONF_WEAK_CONTRADICTION, f"none of {len(tags)} voted tags match"


def propose_genre(
    tags: list[tuple[str, int]], tree: GenreTree, top_n: int = REASSIGN_TOP_N
) -> tuple[str, float, str] | None:
    """Best replacement genre from the artist's top-N voted tags, if any maps
    into our genre tree. Returns (genre_id, confidence, reason) or None."""
    for rank, (tag, count) in enumerate(tags[:top_n], start=1):
        genre_id = tree.id_by_norm_name.get(tag)
        if genre_id:
            return genre_id, CONF_TOP2, f"top-{rank} tag '{tag}' ({count} votes)"
    return None
