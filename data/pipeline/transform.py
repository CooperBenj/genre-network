"""Transform: turn raw MusicBrainz artists into the catalog the site reads.

The genre tree lives in tree.txt: indentation is depth, and each line is
"Display name: musicbrainz tag, musicbrainz tag". A line with no tags listed
uses its own lowercased name.

Each artist gets placed in the tree by the community genre votes on their
MusicBrainz page. Records that cannot be used go to quarantine with a reason
instead of silently vanishing.
"""

import re
import unicodedata
from pathlib import Path

# An artist is listed under a genre when that branch holds at least this share
# of the votes of their strongest top-level genre.
TOP_SHARE = 0.3
SUB_SHARE = 0.25


def slugify(name: str) -> str:
    text = unicodedata.normalize("NFKD", name).encode("ascii", "ignore").decode()
    return re.sub(r"[^a-z0-9]+", "-", text.lower().replace("&", " and ")).strip("-")


def load_tree(path: Path) -> list[dict]:
    nodes, stack, tags_seen = [], [], {}
    for line in path.read_text().splitlines():
        if not line.strip():
            continue
        depth = (len(line) - len(line.lstrip())) // 2
        name, _, raw = line.strip().partition(":")
        tags = [t.strip() for t in raw.split(",") if t.strip()] or [name.lower()]
        del stack[depth:]
        node = {"slug": slugify(name), "name": name, "parent": stack[-1]["slug"] if stack else None, "tags": tags}
        for tag in tags:
            if tag in tags_seen:
                raise ValueError(f"tag {tag!r} on both {tags_seen[tag]} and {name}")
            tags_seen[tag] = name
        nodes.append(node)
        stack.append(node)
    slugs = [n["slug"] for n in nodes]
    if len(slugs) != len(set(slugs)):
        raise ValueError("duplicate genre names in tree.txt")
    return nodes


def year(value: str | None) -> int | None:
    return int(value[:4]) if value and value[:4].isdigit() else None


def is_latin(name: str) -> bool:
    """True when every letter is from the Latin alphabet (accents included)."""
    return all(unicodedata.name(c, "").startswith(("LATIN", "FULLWIDTH LATIN")) for c in name if c.isalpha())


def transform(raw_artists: list[dict], nodes: list[dict]) -> tuple[dict, list[dict]]:
    """Returns (catalog, quarantine). Catalog is {"genres": [...], "artists": [...]}."""
    parent = {n["slug"]: n["parent"] for n in nodes}
    by_tag = {t: n["slug"] for n in nodes for t in n["tags"]}

    artists, quarantine = [], []
    for raw in raw_artists:
        if not raw.get("id") or not raw.get("name"):
            quarantine.append({"id": raw.get("id"), "name": raw.get("name"), "reason": "missing id or name"})
            continue
        if not is_latin(raw["name"]):
            # The site lists Latin-script names only, so search and sorting behave.
            quarantine.append({"id": raw["id"], "name": raw["name"], "reason": "name not in Latin script"})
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
    return {"genres": genres, "artists": artists}, quarantine
