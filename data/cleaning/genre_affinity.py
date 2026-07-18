"""Order subgenre rings in /explore by tag-vote affinity between siblings.

The 3D field places a genre's children on a ring in whatever order the
database returns them, so culturally adjacent siblings (e.g. Death Metal and
Black Metal) can end up on opposite sides of their parent. The MusicBrainz
tag votes already cached by reclean_genres.py carry a real co-occurrence
signal: when bands filed under sibling A are also voted with sibling B's tag,
A and B belong next to each other.

Affinity between siblings A and B = total votes for B's tag across bands
assigned to A, plus the symmetric term. Ring order per parent is a greedy
chain over pair affinities (strongest pair first, then extend either end
with the unplaced sibling most affine to it); siblings with no signal keep
their original relative order at the end of the chain.

Usage (requires backend/.env and a populated .mb_cache from
`reclean_genres.py fetch`; set MB_CACHE_DIR to point at a cache elsewhere):

  python data/cleaning/genre_affinity.py report
      Print per-parent chains with affinity weights, and the adjacency-score
      gain of the proposed order over the current order.

  python data/cleaning/genre_affinity.py emit
      Also write frontend/src/app/explore/ring-order.json mapping
      parent_genre_id -> [child ids in ring order] for parents where the
      signal is strong enough to be worth overriding (>= 3 children and
      >= 2 sibling pairs with nonzero affinity).
"""

import json
import os
import sys
from collections import defaultdict
from pathlib import Path

CLEANING_DIR = Path(__file__).resolve().parent
sys.path.insert(0, str(CLEANING_DIR))

from genre_confidence import normalize_name, weighted_tags  # noqa: E402
from reclean_genres import fetch_all_rows, get_client  # noqa: E402

CACHE_DIR = Path(os.environ.get("MB_CACHE_DIR", CLEANING_DIR / ".mb_cache"))
RING_ORDER_PATH = (
    CLEANING_DIR.parent.parent
    / "frontend"
    / "src"
    / "app"
    / "explore"
    / "ring-order.json"
)
MIN_CHILDREN = 3
MIN_SIGNAL_PAIRS = 2


def load_cached_tags(mbid: str) -> list[tuple[str, int]]:
    path = CACHE_DIR / f"{mbid}.json"
    if not path.exists():
        return []
    with path.open() as fh:
        return weighted_tags(json.load(fh))


def pair_affinities(
    genres: list[dict], bands: list[dict]
) -> dict[str, dict[frozenset, int]]:
    """parent_id -> {frozenset({sibling_a, sibling_b}): summed votes}."""
    children_of: dict[str, list[dict]] = defaultdict(list)
    for g in genres:
        if g["parent_genre_id"]:
            children_of[g["parent_genre_id"]].append(g)

    by_id = {g["id"]: g for g in genres}
    norm_to_sibling: dict[str, dict[str, str]] = {}  # parent -> norm name -> genre id
    for parent_id, kids in children_of.items():
        norm_to_sibling[parent_id] = {normalize_name(k["name"]): k["id"] for k in kids}

    affinity: dict[str, dict[frozenset, int]] = defaultdict(lambda: defaultdict(int))
    for band in bands:
        genre_id = band.get("genre_id")
        if not genre_id or genre_id not in by_id:
            continue
        parent_id = by_id[genre_id]["parent_genre_id"]
        if not parent_id:
            continue
        siblings = norm_to_sibling.get(parent_id, {})
        if len(siblings) < MIN_CHILDREN:
            continue
        for tag_name, votes in load_cached_tags(band["musicbrainz_id"]):
            other = siblings.get(tag_name)
            if other and other != genre_id:
                affinity[parent_id][frozenset((genre_id, other))] += votes
    return affinity


def chain_order(kids: list[dict], pairs: dict[frozenset, int]) -> list[str]:
    """Greedy affinity chain; no-signal siblings keep original order at the end."""
    if not pairs:
        return [k["id"] for k in kids]
    strongest = max(pairs, key=pairs.get)
    chain = list(strongest)
    placed = set(chain)

    def best_for(end: str, remaining: list[str]) -> tuple[int, str | None]:
        best_id, best_w = None, 0
        for cid in remaining:
            w = pairs.get(frozenset((end, cid)), 0)
            if w > best_w:
                best_id, best_w = cid, w
        return best_w, best_id

    while True:
        remaining = [k["id"] for k in kids if k["id"] not in placed]
        if not remaining:
            break
        head_w, head_id = best_for(chain[0], remaining)
        tail_w, tail_id = best_for(chain[-1], remaining)
        if head_w == 0 and tail_w == 0:
            chain.extend(remaining)  # original order, no signal
            break
        if tail_w >= head_w:
            chain.append(tail_id)
            placed.add(tail_id)
        else:
            chain.insert(0, head_id)
            placed.add(head_id)
    return chain


def adjacency_score(order: list[str], pairs: dict[frozenset, int]) -> int:
    """Sum of affinities between ring neighbours (the ring wraps around)."""
    return sum(
        pairs.get(frozenset((order[i], order[(i + 1) % len(order)])), 0)
        for i in range(len(order))
    )


def main() -> None:
    mode = sys.argv[1] if len(sys.argv) > 1 else "report"
    if mode not in ("report", "emit"):
        sys.exit(f"unknown mode {mode!r}; use report or emit")
    if not CACHE_DIR.is_dir() or not any(CACHE_DIR.glob("*.json")):
        sys.exit(
            f"no MusicBrainz cache at {CACHE_DIR}; run reclean_genres.py fetch first"
        )

    client = get_client()
    genres = fetch_all_rows(client, "genres", "id,name,parent_genre_id")
    bands = fetch_all_rows(client, "bands", "id,name,musicbrainz_id,genre_id")
    by_id = {g["id"]: g for g in genres}
    children_of: dict[str, list[dict]] = defaultdict(list)
    for g in genres:
        if g["parent_genre_id"]:
            children_of[g["parent_genre_id"]].append(g)

    affinity = pair_affinities(genres, bands)
    ring_order: dict[str, list[str]] = {}

    for parent_id, pairs in sorted(
        affinity.items(), key=lambda item: -sum(item[1].values())
    ):
        kids = children_of[parent_id]
        signal_pairs = {p: w for p, w in pairs.items() if w > 0}
        if len(kids) < MIN_CHILDREN or len(signal_pairs) < MIN_SIGNAL_PAIRS:
            continue
        current = [k["id"] for k in kids]
        proposed = chain_order(kids, signal_pairs)
        before = adjacency_score(current, signal_pairs)
        after = adjacency_score(proposed, signal_pairs)
        if after <= before:
            continue
        ring_order[parent_id] = proposed

        name = by_id[parent_id]["name"]
        print(f"\n{name}  ({len(kids)} children, {len(signal_pairs)} affine pairs)")
        print(f"  adjacency score: {before} -> {after}")
        shown = sorted(signal_pairs.items(), key=lambda item: -item[1])[:6]
        for pair, w in shown:
            a, b = (by_id[i]["name"] for i in pair)
            print(f"    {a} <-> {b}: {w}")
        print("  ring:", " -> ".join(by_id[i]["name"] for i in proposed))

    print(f"\n{len(ring_order)} parents get affinity-informed ring orders")
    if mode == "emit":
        RING_ORDER_PATH.write_text(
            json.dumps(ring_order, indent=1, sort_keys=True) + "\n"
        )
        print(f"wrote {RING_ORDER_PATH}")


if __name__ == "__main__":
    main()
