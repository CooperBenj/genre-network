"""Unicode-range script detection for bands.name_script.

Accessibility/UX display metadata only (docs/DECISIONS.md,
docs/DATA_DICTIONARY.md): this never removes, hides, or downranks an artist.
It exists so the /discover and /graph frontends can offer an optional
"Latin script only" *display* toggle that defaults to showing everyone.

Detection buckets each letter in a name by its Unicode character name
(unicodedata.name, e.g. "LATIN SMALL LETTER A WITH ACUTE", "CJK UNIFIED
IDEOGRAPH-...", "CYRILLIC SMALL LETTER A") and returns whichever script has
the most letters — robust to diacritics (José, Antonín Dvořák stay 'latin')
and to punctuation/quote/dash variants (Lee "Scratch" Perry, Booker T. & the
MG's stay 'latin', since non-letter characters aren't counted at all). Names
with no letters at all (e.g. a purely numeral name) default to 'latin'.
"""

import unicodedata

SCRIPTS = ("latin", "cjk", "cyrillic", "other")

_CJK_PREFIXES = ("CJK", "HIRAGANA", "KATAKANA")


def detect_script(name: str) -> str:
    counts: dict[str, int] = {}
    for ch in name:
        if not ch.isalpha():
            continue
        try:
            unicode_name = unicodedata.name(ch)
        except ValueError:
            continue
        prefix = unicode_name.split(" ", 1)[0]
        if prefix == "LATIN":
            bucket = "latin"
        elif prefix in _CJK_PREFIXES:
            bucket = "cjk"
        elif prefix == "CYRILLIC":
            bucket = "cyrillic"
        else:
            bucket = "other"
        counts[bucket] = counts.get(bucket, 0) + 1

    if not counts:
        return "latin"
    return max(counts, key=lambda bucket: counts[bucket])
