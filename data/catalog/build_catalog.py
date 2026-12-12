"""Build frontend/src/data/catalog.json from the local MusicBrainz cache.

The genre tree lives in tree.txt: indentation is depth, and each line is
"Display name: musicbrainz tag, musicbrainz tag". A line with no tags listed
uses its own lowercased name.

    python3 data/catalog/build_catalog.py
"""

import json
import re
import unicodedata
from pathlib import Path

ROOT = Path(__file__).resolve().parents[2]
CACHE = ROOT / "data" / "cleaning" / ".mb_cache"
OUT = ROOT / "frontend" / "src" / "data" / "catalog.json"

# An artist is listed under a genre when that branch holds at least this share
# of the votes of their strongest top-level genre.
TOP_SHARE = 0.3
SUB_SHARE = 0.25


def slugify(name: str) -> str:
    text = unicodedata.normalize("NFKD", name).encode("ascii", "ignore").decode()
    return re.sub(r"[^a-z0-9]+", "-", text.lower().replace("&", " and ")).strip("-")


def load_tree() -> list[dict]:
    nodes, stack, tags_seen = [], [], {}
    for line in (Path(__file__).parent / "tree.txt").read_text().splitlines():
        if not line.strip():
            continue
        depth = (len(line) - len(line.lstrip())) // 2
        name, _, raw = line.strip().partition(":")
        tags = [t.strip() for t in raw.split(",") if t.strip()] or [name.lower()]
        del stack[depth:]
        node = {"slug": slugify(name), "name": name, "parent": stack[-1]["slug"] if stack else None}
        node["tags"] = tags
        for tag in tags:
            assert tag not in tags_seen, f"tag {tag!r} on both {tags_seen[tag]} and {name}"
            tags_seen[tag] = name
        nodes.append(node)
        stack.append(node)
    slugs = [n["slug"] for n in nodes]
    assert len(slugs) == len(set(slugs)), "duplicate genre names"
    return nodes


def year(value: str | None) -> int | None:
    return int(value[:4]) if value and value[:4].isdigit() else None


def is_latin(name: str) -> bool:
    """True when every letter is from the Latin alphabet (accents included)."""
    return all(unicodedata.name(c, "").startswith(("LATIN", "FULLWIDTH LATIN")) for c in name if c.isalpha())


def main() -> None:
    nodes = load_tree()
    parent = {n["slug"]: n["parent"] for n in nodes}
    by_tag = {t: n["slug"] for n in nodes for t in n["tags"]}

    artists = []
    for path in sorted(CACHE.glob("*.json")):
        raw = json.loads(path.read_text())
        if not is_latin(raw["name"]):
            continue
        voted = [t for t in raw.get("genres") or [] if t.get("count", 0) > 0]
        voted = voted or [t for t in raw.get("tags") or [] if t.get("count", 0) > 0]
        voted.sort(key=lambda t: (-t["count"], t["name"]))

        score: dict[str, int] = {}
        for tag in voted:
            slug = by_tag.get(tag["name"])
            while slug:
                score[slug] = score.get(slug, 0) + tag["count"]
                slug = parent[slug]

        best = max((v for s, v in score.items() if parent[s] is None), default=0)
        listed = set()
        for node in nodes:  # parents come before children
            slug = node["slug"]
            share = TOP_SHARE if node["parent"] is None else SUB_SHARE
            if score.get(slug, 0) >= best * share > 0:
                if node["parent"] is None or node["parent"] in listed:
                    listed.add(slug)

        life = raw.get("life-span") or {}
        artists.append(
            {
                "id": raw["id"],
                "name": raw["name"],
                "country": raw.get("country"),
                "type": raw.get("type"),
                "from": year(life.get("begin")),
                "to": year(life.get("end")),
                # Total community votes, used as a rough "how well known" order.
                "rank": sum(t["count"] for t in voted),
                "tags": [t["name"] for t in voted if t["name"] in by_tag][:6],
                "genres": [n["slug"] for n in nodes if n["slug"] in listed],
            }
        )

    artists.sort(key=lambda a: (-a["rank"], a["name"].casefold()))
    used = {s for a in artists for s in a["genres"]}
    genres = [{k: n[k] for k in ("slug", "name", "parent")} for n in nodes if n["slug"] in used]

    OUT.parent.mkdir(parents=True, exist_ok=True)
    OUT.write_text(json.dumps({"genres": genres, "artists": artists}, ensure_ascii=False, separators=(",", ":")))
    placed = sum(1 for a in artists if a["genres"])
    empty = [n["name"] for n in nodes if n["slug"] not in used]
    print(f"{len(genres)} genres, {len(artists)} artists ({placed} placed), {OUT.stat().st_size // 1024} KB")
    print("dropped empty genres:", empty)


if __name__ == "__main__":
    main()
