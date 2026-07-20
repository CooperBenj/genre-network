"""The fixed, closed vocabulary bands.descriptor_tags is drawn from.

Architectural decision (see docs/DECISIONS.md): a closed vocabulary, not
open-ended LLM-generated tags. An open vocabulary would let every enrichment
run mint slightly different words for the same underlying quality
("aggressive" vs "hard-hitting" vs "fierce"), which breaks exact-match
scoring in the /discover query planner and can't be validated against a
fixed list the way Part 2's "constrain the LLM to real schema values"
principle requires. A closed vocabulary means every tag a band can carry is
enumerable, auditable, and is the same set of words the query planner is
constrained to map user language onto.

28 descriptors across three axes a "gritty" / "atmospheric" / "violent"
style query tends to reach for: intensity, mood, and production texture.
Deliberately non-redundant — e.g. "sparse" was dropped in favor of
"stripped-down" / "minimal" already covering that space.
"""

DESCRIPTOR_VOCABULARY: list[str] = [
    # intensity
    "aggressive", "gentle", "raw", "polished", "chaotic", "minimal",
    "dense", "intense", "mellow", "abrasive", "hypnotic", "maximalist",
    "stripped-down",
    # mood
    "melancholic", "euphoric", "dark", "uplifting", "dreamy",
    "introspective", "playful", "warm", "anthemic",
    # production / texture
    "atmospheric", "experimental", "traditional", "danceable", "gritty",
    "lush",
]
