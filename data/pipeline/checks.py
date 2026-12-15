"""Quality gates. The catalog is only written when every gate passes.

Each gate returns (name, passed, detail). They check things that would break
the site or quietly make it wrong, not style.
"""

from collections import Counter
from datetime import date

MIN_ARTISTS = 3000
MIN_PLACED_SHARE = 0.9


def run_checks(catalog: dict, raw_count: int) -> list[dict]:
    genres, artists = catalog["genres"], catalog["artists"]
    slugs = {g["slug"] for g in genres}
    ids = [a["id"] for a in artists]
    this_year = date.today().year
    placed = sum(1 for a in artists if a["genres"])

    def gate(name: str, bad: list, detail: str = "") -> dict:
        return {"gate": name, "passed": not bad, "detail": detail or (f"{len(bad)} failing: {bad[:5]}" if bad else "ok")}

    return [
        gate("artist ids are unique", sorted(i for i, n in Counter(ids).items() if n > 1)),
        gate("every genre parent exists", [g["slug"] for g in genres if g["parent"] and g["parent"] not in slugs]),
        gate("every artist genre exists", [a["id"] for a in artists if any(s not in slugs for s in a["genres"])]),
        gate(
            "artist listed under a subgenre is also under its parent",
            [
                a["id"]
                for a in artists
                for g in genres
                if g["slug"] in a["genres"] and g["parent"] and g["parent"] not in a["genres"]
            ],
        ),
        gate(
            "years are plausible",
            [
                a["id"]
                for a in artists
                if (a["from"] and not 1000 <= a["from"] <= this_year)
                or (a["to"] and not 1000 <= a["to"] <= this_year)
                or (a["from"] and a["to"] and a["to"] < a["from"])
            ],
        ),
        gate("country codes are two letters", [a["id"] for a in artists if a["country"] and len(a["country"]) != 2]),
        gate(
            f"at least {MIN_ARTISTS} artists",
            [] if len(artists) >= MIN_ARTISTS else [len(artists)],
            f"{len(artists)} artists from {raw_count} raw records",
        ),
        gate(
            f"at least {MIN_PLACED_SHARE:.0%} of artists placed in a genre",
            [] if artists and placed / len(artists) >= MIN_PLACED_SHARE else [placed],
            f"{placed} of {len(artists)} placed",
        ),
    ]
