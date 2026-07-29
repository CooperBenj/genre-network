import os
import re
import sys
import threading
import time
from datetime import datetime, timezone
from pathlib import Path

import anthropic
import requests
from dotenv import load_dotenv
from fastapi import FastAPI, HTTPException
from fastapi.middleware.cors import CORSMiddleware
from pydantic import BaseModel, Field
from supabase import Client, create_client

load_dotenv()

# data/cleaning/ holds the genre-tree, geography, and descriptor-vocabulary
# logic shared with the offline enrichment scripts — imported here rather
# than duplicated so the query planner is constrained to the exact same
# vocabulary those scripts write into the database.
DATA_CLEANING_DIR = Path(__file__).resolve().parent.parent / "data" / "cleaning"
sys.path.insert(0, str(DATA_CLEANING_DIR))
from descriptor_vocabulary import DESCRIPTOR_VOCABULARY  # noqa: E402
from genre_confidence import GenreTree, normalize_name  # noqa: E402

app = FastAPI(title="Genre Network API")

app.add_middleware(
    CORSMiddleware,
    allow_origins=[
        "http://localhost:3000",
        "http://127.0.0.1:3000",
        # Second local dev port (parallel worktree/dev-server sessions).
        "http://localhost:3001",
        "http://127.0.0.1:3001",
        "https://genre-network.vercel.app",
    ],
    allow_methods=["GET", "POST"],
    allow_headers=["*"],
)


def get_supabase() -> Client:
    """Server-side Supabase client.

    Prefers SUPABASE_SERVICE_ROLE_KEY. Row Level Security is enabled on every
    public table (data/migrations/0004_public_table_rls.sql), and the write
    paths here — notably the search_log insert — have no RLS policy granting
    them to the anon role by design: the backend is trusted server-side code
    and is meant to bypass RLS, which only the service-role key does.

    Falls back to SUPABASE_KEY so existing deployments keep booting, but if
    that value is an anon key every insert will fail with PostgREST error
    42501. See docs/ARCHITECTURE.md.
    """
    key = os.environ.get("SUPABASE_SERVICE_ROLE_KEY") or os.environ["SUPABASE_KEY"]
    return create_client(os.environ["SUPABASE_URL"], key)


PAGE_SIZE = 1000


def fetch_all(supabase: Client, table: str) -> list[dict]:
    """Fetch every row from `table`, paging past PostgREST's default row cap."""
    rows: list[dict] = []
    start = 0
    while True:
        end = start + PAGE_SIZE - 1
        page = supabase.table(table).select("*").range(start, end).execute().data
        rows.extend(page)
        if len(page) < PAGE_SIZE:
            break
        start += PAGE_SIZE
    return rows


@app.get("/health")
def health_check():
    return {"status": "ok"}


@app.get("/genres")
def get_genres():
    supabase = get_supabase()
    return fetch_all(supabase, "genres")


@app.get("/bands")
def get_bands():
    supabase = get_supabase()
    return fetch_all(supabase, "bands")


# --- Artist dossier: proxied from MusicBrainz with cache + 1 rps rate limit ---

MUSICBRAINZ_UA = "genre-network/0.1 (https://github.com/CooperBenj/genre-network)"
MBID_RE = re.compile(r"^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$")
LINK_DOMAINS = {
    "spotify": "open.spotify.com",
    "apple_music": "music.apple.com",
    "youtube": "youtube.com",
    "bandcamp": "bandcamp.com",
    "soundcloud": "soundcloud.com",
}

_dossier_cache: dict[str, dict] = {}
_mb_lock = threading.Lock()
_mb_last_request = 0.0

# How long a request will wait to even ACQUIRE the rate-limit lock before
# giving up. Without this, a burst of concurrent callers (e.g. a /discover
# browse page firing 40 GET /bands/{mbid}/cover requests, each a cache-miss
# needing its own MusicBrainz round trip) queues everyone behind everyone
# else with no bound — a dossier request arriving mid-burst was observed
# hanging 45+ seconds with no response, confirmed via direct reproduction:
# isolated, the same dossier resolved in under 2s. `Lock.acquire(timeout=)`
# turns an unbounded queue wait into a clean, fast 502 instead. The 1 req/sec
# pacing itself (below) is unaffected — this only bounds how long you'll
# wait for your *turn*, not the pacing between turns.
MB_LOCK_TIMEOUT_SECONDS = 10.0
# Sanity bound on _mb_get_release_groups' pagination loop — no real artist's
# official-release catalog should exceed this; guards against ever spinning
# forever on a malformed/inconsistent release-count from MusicBrainz.
MB_MAX_RELEASE_PAGES = 50


class MusicBrainzBusy(Exception):
    """Couldn't get a turn in the MusicBrainz request queue in time."""


def _mb_get(path: str, params: dict) -> dict:
    """GET from MusicBrainz, enforcing their 1 req/sec limit."""
    global _mb_last_request
    if not _mb_lock.acquire(timeout=MB_LOCK_TIMEOUT_SECONDS):
        raise MusicBrainzBusy(
            f"MusicBrainz request queue busy — no turn within {MB_LOCK_TIMEOUT_SECONDS}s"
        )
    try:
        wait = 1.0 - (time.monotonic() - _mb_last_request)
        if wait > 0:
            time.sleep(wait)
        _mb_last_request = time.monotonic()
    finally:
        _mb_lock.release()
    response = requests.get(
        f"https://musicbrainz.org/ws/2/{path}",
        params={**params, "fmt": "json"},
        headers={"User-Agent": MUSICBRAINZ_UA},
        timeout=10,
    )
    response.raise_for_status()
    return response.json()


def _mb_get_release_groups(mbid: str) -> list[dict]:
    """Every release group with an *official* release, deduped, for an artist.

    Three MusicBrainz quirks force this shape: artist lookup with
    inc=release-groups silently caps at 25 entries; the release-group browse
    endpoint can't filter out bootlegs (status is a release-level property,
    and major artists carry hundreds of unofficial live recordings); and the
    search index paginates unstably, duplicating/dropping rows across pages.
    Browsing releases with status=official and deduping their embedded
    release groups is complete and stable.
    """
    groups: dict[str, dict] = {}
    offset = 0
    for _ in range(MB_MAX_RELEASE_PAGES):
        data = _mb_get(
            "release",
            {
                "artist": mbid,
                "status": "official",
                "inc": "release-groups",
                "limit": 100,
                "offset": offset,
            },
        )
        page = data.get("releases", [])
        for release in page:
            rg = release.get("release-group")
            if rg and rg.get("id"):
                groups.setdefault(rg["id"], rg)
        offset += len(page)
        if not page or offset >= data.get("release-count", 0):
            return list(groups.values())
    return list(groups.values())


# MusicBrainz release-group types -> the buckets the UI shows. Secondary
# types outrank the primary: a "Live Album" is a live record, not a studio
# album, which is what inflated release counts before.
RELEASE_CATEGORIES = ("album", "ep", "single", "live", "compilation", "other")


def _classify_release_group(rg: dict) -> str:
    secondary = set(rg.get("secondary-types") or [])
    if "Compilation" in secondary:
        return "compilation"
    if "Live" in secondary:
        return "live"
    if secondary:  # soundtrack, remix, demo, mixtape, interview, ...
        return "other"
    primary = rg.get("primary-type")
    if primary == "Album":
        return "album"
    if primary == "EP":
        return "ep"
    if primary == "Single":
        return "single"
    return "other"


def _classify_links(relations: list[dict]) -> dict[str, str]:
    """Map MusicBrainz URL relations to known streaming/store services."""
    links: dict[str, str] = {}
    for rel in relations:
        url = (rel.get("url") or {}).get("resource", "")
        for service, domain in LINK_DOMAINS.items():
            if domain in url and service not in links:
                links[service] = url
        if rel.get("type") == "official homepage" and "homepage" not in links:
            links["homepage"] = url
    return links


def _extract_lineup(relations: list[dict]) -> list[dict]:
    """Current + former members from "member of band" artist-relations —
    present on the same `inc=url-rels+artist-rels` response already fetched
    for links/life-span, so this costs no extra MusicBrainz request. Each
    relation's `attributes` mixes membership-status words ("original",
    "additional", "touring") with instrument/role words ("guitar", "lead
    vocals") in the same list — MusicBrainz doesn't separate them, so both
    are surfaced together as `roles` rather than guessed apart."""
    members = []
    for rel in relations:
        if rel.get("type") != "member of band" or rel.get("target-type") != "artist":
            continue
        artist = rel.get("artist") or {}
        members.append(
            {
                "name": artist.get("name"),
                "musicbrainz_id": artist.get("id"),
                "roles": rel.get("attributes") or [],
                "begin": rel.get("begin"),
                "end": rel.get("end"),
                "current": not rel.get("ended", False),
            }
        )
    members.sort(key=lambda m: (0 if m["current"] else 1, m["begin"] or "9999"))
    return members


@app.get("/bands/{mbid}/dossier")
def band_dossier(mbid: str):
    mbid = mbid.lower()
    if not MBID_RE.match(mbid):
        raise HTTPException(status_code=400, detail="invalid MusicBrainz id")
    if mbid in _dossier_cache:
        return _dossier_cache[mbid]

    try:
        data = _mb_get(f"artist/{mbid}", {"inc": "url-rels+artist-rels"})
        raw_groups = _mb_get_release_groups(mbid)
    except MusicBrainzBusy as exc:
        raise HTTPException(status_code=503, detail=str(exc)) from exc
    except requests.RequestException as exc:
        raise HTTPException(status_code=502, detail=f"MusicBrainz unavailable: {exc}") from exc

    life_span = data.get("life-span") or {}
    release_groups = sorted(
        (
            {
                "title": rg.get("title"),
                "year": (rg.get("first-release-date") or "")[:4] or None,
                "type": rg.get("primary-type"),
                "category": _classify_release_group(rg),
            }
            for rg in raw_groups
        ),
        key=lambda rg: rg["year"] or "9999",
    )
    release_counts = {category: 0 for category in RELEASE_CATEGORIES}
    for rg in release_groups:
        release_counts[rg["category"]] += 1

    dossier = {
        "name": data.get("name"),
        "type": data.get("type"),
        "begin": life_span.get("begin"),
        "end": life_span.get("end"),
        "ended": life_span.get("ended", False),
        "area": (data.get("area") or {}).get("name"),
        "begin_area": (data.get("begin-area") or {}).get("name"),
        "lineup": _extract_lineup(data.get("relations", [])),
        "release_groups": release_groups,
        "release_counts": release_counts,
        "links": _classify_links(data.get("relations", [])),
    }
    _dossier_cache[mbid] = dossier
    return dossier


# --- Album artwork: Cover Art Archive -----------------------------------
#
# No Cover Art Archive integration existed in this repo before this
# endpoint. It reuses the dossier's cache + MusicBrainz-rate-limit pattern
# for the release-group lookup; Cover Art Archive itself is a separate host
# (archive.org) with no comparable rate limit, so only that lookup is
# serialized through _mb_get.

_cover_cache: dict[str, dict] = {}


def _pick_cover_release_group(mbid: str) -> str | None:
    """The release group whose art best represents an artist: the earliest
    official studio album, falling back to the earliest official release of
    any kind if the artist has no studio album on record."""
    groups = _mb_get_release_groups(mbid)
    if not groups:
        return None

    def sort_key(rg: dict) -> tuple[bool, str]:
        return (
            _classify_release_group(rg) != "album",
            rg.get("first-release-date") or "9999",
        )

    return sorted(groups, key=sort_key)[0].get("id")


@app.get("/bands/{mbid}/cover")
def band_cover(mbid: str):
    mbid = mbid.lower()
    if not MBID_RE.match(mbid):
        raise HTTPException(status_code=400, detail="invalid MusicBrainz id")
    if mbid in _cover_cache:
        return _cover_cache[mbid]

    try:
        rg_id = _pick_cover_release_group(mbid)
    except MusicBrainzBusy:
        # Cover art is decorative — the frontend already renders a
        # placeholder for a null cover_url, so degrade quietly here rather
        # than erroring a request whose actual content (a dossier, a search
        # result) doesn't depend on it. Crucially: NOT cached (see below) —
        # this is "couldn't check right now," not "checked, no art," and
        # caching it would wrongly hide real art forever once decided.
        return {"cover_url": None}
    except requests.RequestException as exc:
        raise HTTPException(status_code=502, detail=f"MusicBrainz unavailable: {exc}") from exc

    cover_url = None
    checked = True
    if rg_id:
        try:
            response = requests.get(f"https://coverartarchive.org/release-group/{rg_id}", timeout=8)
            if response.status_code == 200:
                images = response.json().get("images", [])
                front = next(
                    (img for img in images if img.get("front")),
                    images[0] if images else None,
                )
                if front:
                    cover_url = (front.get("thumbnails") or {}).get("250") or front.get("image")
                    # Cover Art Archive hands back http:// URLs even over an
                    # https request. Served as-is into an https-hosted
                    # frontend the browser blocks them as mixed content and
                    # every cover silently fails to load, so upgrade here.
                    if cover_url and cover_url.startswith("http://"):
                        cover_url = "https://" + cover_url[len("http://") :]
        except requests.RequestException:
            # Archive.org being unreachable isn't fatal — no art beats a 502.
            # But this is "couldn't check right now", not "checked, no art",
            # so it must not be cached: a single transient Cover Art Archive
            # timeout would otherwise hide real art for that artist for the
            # rest of the process's life. Same reasoning as the
            # MusicBrainzBusy branch above. Observed in practice — a burst of
            # cover requests cached null for six artists that all in fact
            # have art.
            cover_url = None
            checked = False

    result = {"cover_url": cover_url}
    if checked:
        _cover_cache[mbid] = result
    return result


# --- Romanization: official MusicBrainz alias for non-Latin-script artists ---
#
# Accessibility/UX metadata (see docs/DECISIONS.md, docs/DATA_DICTIONARY.md
# bands.name_script): surfaces a romanized/transliterated alternate name
# alongside (never replacing) the native bands.name, when MusicBrainz curates
# one. The existing data/cleaning/.mb_cache/ was built with inc=genres+tags
# and carries no alias data, and only the small non-Latin-script minority of
# the catalog would ever need this — so, like /bands/{mbid}/cover, this is a
# live per-artist lookup with an in-process cache rather than a bulk backfill
# of alias data for the whole catalog.

_romanization_cache: dict[str, dict] = {}


def _pick_romanized_name(aliases: list[dict]) -> str | None:
    """The primary English-locale 'Artist name' alias, if MusicBrainz has
    one — that's their own curated romanization/transliteration, not a
    guess. Falls back to the first English-locale artist-name alias if none
    is marked primary; returns None (never invents one) if there's no
    English-locale artist-name alias at all."""
    candidates = [a for a in aliases if a.get("locale") == "en" and a.get("type") == "Artist name"]
    primary = next((a for a in candidates if a.get("primary")), None)
    if primary:
        return primary.get("name")
    return candidates[0].get("name") if candidates else None


@app.get("/bands/{mbid}/romanization")
def band_romanization(mbid: str):
    mbid = mbid.lower()
    if not MBID_RE.match(mbid):
        raise HTTPException(status_code=400, detail="invalid MusicBrainz id")
    if mbid in _romanization_cache:
        return _romanization_cache[mbid]

    try:
        data = _mb_get(f"artist/{mbid}", {"inc": "aliases"})
    except MusicBrainzBusy:
        # Decorative, like cover art (see GET /bands/{mbid}/cover) — degrade
        # quietly and don't cache a transient busy state as "no romanization".
        return {"romanized_name": None}
    except requests.RequestException as exc:
        raise HTTPException(status_code=502, detail=f"MusicBrainz unavailable: {exc}") from exc

    result = {"romanized_name": _pick_romanized_name(data.get("aliases", []))}
    _romanization_cache[mbid] = result
    return result


# --- /discover: natural-language query planner ---------------------------
#
# The core principle (docs/DECISIONS.md): a query decomposes into a
# structured, auditable, re-runnable plan against real relational data.
# Claude's job is ONLY decomposition — proposing genre/era/region/mood
# candidates constrained to vocabulary pulled live from this database. Every
# candidate the model returns is re-validated against that same vocabulary
# before it can affect a single query (_validate_plan) — the model proposes,
# the code disposes. Execution, scoring, and the one-sentence explanation
# per result are all plain code over the matched fields, not further LLM
# output, so every result traces to specific column values.

DISCOVER_MODEL = "claude-sonnet-5"
ANTHROPIC_TIMEOUT_SECONDS = 30.0
MAX_RESULTS = 30

# Transparent, documented scoring weights (out of 100). Genre and region are
# hard filters when specified (only matching bands are considered at all);
# their score contribution just reflects specificity. Era and mood are soft
# ranking boosts, never exclusionary — era data is sparse for older acts and
# mood is inherently fuzzy/multi-valued, so penalizing their absence would
# unfairly bury otherwise-correct results. See docs/DECISIONS.md for the
# full rationale, including the current limitation this implies for
# region-filtered queries before the schema migration lands.
GENRE_EXACT_SCORE = 45
GENRE_DESCENDANT_SCORE = 35
REGION_SCORE = 15
ERA_SCORE = 20
DESCRIPTOR_WEIGHT = 20


class EraRange(BaseModel):
    start_year: int | None = None
    end_year: int | None = None


class QueryPlan(BaseModel):
    genre_candidates: list[str] = Field(default_factory=list)
    era_range: EraRange | None = None
    region: str | None = None
    mood_descriptors: list[str] = Field(default_factory=list)
    ambiguity_note: str | None = None


class DiscoverRequest(BaseModel):
    query: str
    user_id: str | None = None


_schema_readiness: dict[str, bool] = {}


def _has_column(supabase: Client, table: str, column: str) -> bool:
    key = f"{table}.{column}"
    if key not in _schema_readiness:
        try:
            supabase.table(table).select(column).limit(1).execute()
            _schema_readiness[key] = True
        except Exception:
            _schema_readiness[key] = False
    return _schema_readiness[key]


def _has_table(supabase: Client, table: str) -> bool:
    if table not in _schema_readiness:
        try:
            supabase.table(table).select("id").limit(1).execute()
            _schema_readiness[table] = True
        except Exception:
            _schema_readiness[table] = False
    return _schema_readiness[table]


_catalog_cache: dict = {"genres": None, "bands": None, "at": 0.0}
CATALOG_TTL_SECONDS = 30.0


def _get_catalog(supabase: Client) -> tuple[list[dict], list[dict]]:
    """genres + bands, cached briefly — both are small enough (661 / ~4k
    rows) to filter and score entirely in-process, same as /graph already
    does client-side; the cache just avoids re-fetching on every keystroke
    of a search session."""
    now = time.monotonic()
    if _catalog_cache["genres"] is None or now - _catalog_cache["at"] > CATALOG_TTL_SECONDS:
        _catalog_cache["genres"] = fetch_all(supabase, "genres")
        _catalog_cache["bands"] = fetch_all(supabase, "bands")
        _catalog_cache["at"] = now
    return _catalog_cache["genres"], _catalog_cache["bands"]


def _genre_path_names(tree: GenreTree, genre_id: str | None) -> list[str]:
    if not genre_id or genre_id not in tree.by_id:
        return []
    names = []
    current = tree.by_id.get(genre_id)
    while current:
        names.append(current["name"])
        parent_id = current.get("parent_genre_id")
        current = tree.by_id.get(parent_id) if parent_id else None
    return list(reversed(names))


def _build_plan_prompt(query: str, genre_names: list[str], region_names: list[str]) -> str:
    current_year = datetime.now(timezone.utc).year
    return (
        "You are the query planner for a music discovery engine. Decompose "
        "the user's free-text query into a structured plan against REAL "
        "data — every genre, region, and descriptor you output must be "
        "copied verbatim from the allowed lists below. Never invent a "
        "genre, region, or descriptor that isn't in these lists, even if it "
        "seems like an obvious fit for the query.\n\n"
        "Allowed genres (choose only from this list, most specific and "
        f"relevant first, at most 5): {', '.join(genre_names)}\n\n"
        "Allowed regions (choose at most one, or leave null): "
        f"{', '.join(region_names) or '(no region data available yet)'}\n\n"
        "Allowed mood/intensity descriptors (choose only from this list): "
        f"{', '.join(DESCRIPTOR_VOCABULARY)}\n\n"
        f"The current year is {current_year}, for resolving relative eras "
        '("this year", "the 90s", "last decade").\n\n'
        f'User query: "{query}"\n\n'
        "Rules:\n"
        "- genre_candidates: names copied verbatim from the allowed genre "
        "list, or an empty list if the query implies no particular genre.\n"
        "- era_range: 4-digit start_year/end_year if the query specifies or "
        'implies an era (e.g. "early 80s" -> 1980-1984), else both null.\n'
        "- region: a name copied verbatim from the allowed region list, or "
        "null if the query doesn't specify a place, or if that list is "
        "empty.\n"
        "- mood_descriptors: words copied verbatim from the allowed "
        "descriptor list that the query's tone/intensity language actually "
        'supports (e.g. "violent" implies aggressive; "gritty" implies raw '
        "or gritty), or an empty list.\n"
        "- ambiguity_note: one short sentence if the query is underspecified "
        "or you had to guess at something, else null."
    )


def _decompose_query(
    ai_client: anthropic.Anthropic,
    query: str,
    genre_names: list[str],
    region_names: list[str],
) -> QueryPlan:
    response = ai_client.messages.parse(
        model=DISCOVER_MODEL,
        max_tokens=1024,
        messages=[
            {
                "role": "user",
                "content": _build_plan_prompt(query, genre_names, region_names),
            }
        ],
        output_format=QueryPlan,
    )
    return response.parsed_output


def _validate_plan(plan: QueryPlan, tree: GenreTree, region_names: set[str]) -> QueryPlan:
    """Drop anything the model returned that isn't actually in our data.
    This is the single most important correctness constraint in the system
    (docs/DECISIONS.md): the planner's raw output is a proposal, never
    trusted verbatim."""
    genre_candidates: list[str] = []
    for name in plan.genre_candidates:
        gid = tree.id_by_norm_name.get(normalize_name(name))
        if gid and tree.name(gid) not in genre_candidates:
            genre_candidates.append(tree.name(gid))
        if len(genre_candidates) >= 5:
            break

    mood_descriptors = [d for d in plan.mood_descriptors if d in DESCRIPTOR_VOCABULARY][:4]
    region = plan.region if plan.region in region_names else None

    era_range = plan.era_range
    if era_range:
        current_year = datetime.now(timezone.utc).year
        start, end = era_range.start_year, era_range.end_year
        if start is not None and not (1900 <= start <= current_year + 1):
            start = None
        if end is not None and not (1900 <= end <= current_year + 1):
            end = None
        era_range = EraRange(start_year=start, end_year=end) if (start or end) else None

    return QueryPlan(
        genre_candidates=genre_candidates,
        era_range=era_range,
        region=region,
        mood_descriptors=mood_descriptors,
        ambiguity_note=plan.ambiguity_note,
    )


def _execute_plan(
    plan: QueryPlan,
    tree: GenreTree,
    bands: list[dict],
    era_ready: bool,
    region_ready: bool,
    descriptor_ready: bool,
) -> list[dict]:
    exact_ids: set[str] = set()
    allowed_genre_ids: set[str] | None = None
    if plan.genre_candidates:
        allowed_genre_ids = set()
        for name in plan.genre_candidates:
            gid = tree.id_by_norm_name.get(normalize_name(name))
            if not gid:
                continue
            exact_ids.add(gid)
            allowed_genre_ids.add(gid)
            allowed_genre_ids |= tree.descendants(gid)

    current_year = datetime.now(timezone.utc).year
    scored = []
    for band in bands:
        confidence = band.get("genre_confidence")
        if confidence is not None and confidence < 0.5:
            continue
        if allowed_genre_ids is not None and band.get("genre_id") not in allowed_genre_ids:
            continue
        if plan.region and (not region_ready or band.get("region") != plan.region):
            continue

        score = 0.0
        if allowed_genre_ids is not None:
            score += (
                GENRE_EXACT_SCORE if band.get("genre_id") in exact_ids else GENRE_DESCENDANT_SCORE
            )
        if plan.region:
            score += REGION_SCORE

        era_matched = False
        if plan.era_range and era_ready:
            b_start = band.get("active_start_year")
            if b_start is not None:
                b_end = band.get("active_end_year") or current_year
                q_start = (
                    plan.era_range.start_year if plan.era_range.start_year is not None else -10_000
                )
                q_end = plan.era_range.end_year if plan.era_range.end_year is not None else 10_000
                if b_start <= q_end and b_end >= q_start:
                    era_matched = True
                    score += ERA_SCORE

        matched_descriptors: list[str] = []
        if plan.mood_descriptors and descriptor_ready:
            band_tags = set(band.get("descriptor_tags") or [])
            matched_descriptors = [d for d in plan.mood_descriptors if d in band_tags]
            if matched_descriptors:
                score += DESCRIPTOR_WEIGHT * (len(matched_descriptors) / len(plan.mood_descriptors))

        if score <= 0:
            continue

        scored.append(
            {
                "band": band,
                "score": round(score, 1),
                "genre_matched_via_descendant": allowed_genre_ids is not None
                and band.get("genre_id") not in exact_ids,
                "era_matched": era_matched,
                "matched_descriptors": matched_descriptors,
            }
        )

    scored.sort(key=lambda e: (-e["score"], -(e["band"].get("popularity") or 0)))
    return scored[:MAX_RESULTS]


def _format_era(start: int | None, end: int | None) -> str:
    if start is None and end is None:
        return "era unknown"
    return f"{start or '?'}–{end or 'present'}"


def _build_explanation(band: dict, genre_name: str | None, plan: QueryPlan, entry: dict) -> str:
    parts = []
    if genre_name:
        if entry["genre_matched_via_descendant"]:
            parts.append(f"filed under a subgenre of {genre_name}")
        else:
            parts.append(f"filed under {genre_name}")
    if entry["era_matched"] and plan.era_range:
        parts.append(
            f"active {_format_era(band.get('active_start_year'), band.get('active_end_year'))}"
        )
    if plan.region and band.get("region") == plan.region:
        parts.append(f"based in {plan.region}")
    if entry["matched_descriptors"]:
        parts.append(f"tagged {', '.join(entry['matched_descriptors'])}")
    if not parts:
        return "Matched on general catalog relevance."
    return "Matched because it's " + "; ".join(parts) + "."


def _result_payload(entry: dict, tree: GenreTree, plan: QueryPlan) -> dict:
    band = entry["band"]
    genre_path = _genre_path_names(tree, band.get("genre_id"))
    genre_name = genre_path[-1] if genre_path else None
    start, end = band.get("active_start_year"), band.get("active_end_year")
    return {
        "band_id": band["id"],
        "name": band["name"],
        "musicbrainz_id": band["musicbrainz_id"],
        "country": band.get("country"),
        "genre_id": band.get("genre_id"),
        "genre_path": genre_path,
        "era": {"start": start, "end": end} if (start or end) else None,
        "region": band.get("region"),
        "name_script": band.get("name_script"),
        "descriptor_tags": band.get("descriptor_tags") or [],
        "trivia": band.get("trivia"),
        "popularity": band.get("popularity"),
        "score": entry["score"],
        "match_explanation": _build_explanation(band, genre_name, plan, entry),
    }


@app.post("/discover")
def discover(request: DiscoverRequest):
    query = request.query.strip()
    if not query:
        raise HTTPException(status_code=400, detail="query must not be empty")

    supabase = get_supabase()
    genres, bands = _get_catalog(supabase)
    tree = GenreTree(genres)

    era_ready = _has_column(supabase, "bands", "active_start_year")
    region_ready = _has_column(supabase, "bands", "region")
    descriptor_ready = _has_column(supabase, "bands", "descriptor_tags")
    name_script_ready = _has_column(supabase, "bands", "name_script")
    trivia_ready = _has_column(supabase, "bands", "trivia")
    region_names = sorted({b["region"] for b in bands if b.get("region")}) if region_ready else []
    genre_names = [g["name"] for g in genres]

    # Explicit timeout: the SDK default is 10 minutes, far too long for a
    # live, user-facing search request to hang on a single external call.
    ai_client = anthropic.Anthropic(timeout=ANTHROPIC_TIMEOUT_SECONDS)
    try:
        raw_plan = _decompose_query(ai_client, query, genre_names, region_names)
    except Exception as exc:
        raise HTTPException(status_code=502, detail=f"query planner unavailable: {exc}") from exc

    plan = _validate_plan(raw_plan, tree, set(region_names))

    if plan.genre_candidates or plan.region or plan.era_range or plan.mood_descriptors:
        scored = _execute_plan(plan, tree, bands, era_ready, region_ready, descriptor_ready)
        results = [_result_payload(entry, tree, plan) for entry in scored]
    else:
        results = []

    if _has_table(supabase, "search_log"):
        try:
            supabase.table("search_log").insert(
                {
                    "query_text": query,
                    "structured_plan": plan.model_dump(),
                    "result_count": len(results),
                    "user_id": request.user_id,
                }
            ).execute()
        except Exception as exc:  # noqa: BLE001 - logging must never break the response
            print(f"search_log insert failed: {exc}")

    return {
        "query": query,
        "plan": plan.model_dump(),
        "results": results,
        "schema_status": {
            "era_ready": era_ready,
            "region_ready": region_ready,
            "descriptor_ready": descriptor_ready,
            "name_script_ready": name_script_ready,
            "trivia_ready": trivia_ready,
        },
    }


# --- Related artists: computed from our own relational data --------------
#
# Deliberately not an external recommendation API call — every dimension
# here (genre placement, descriptor tags, era, region) already lives in
# `bands`, so similarity is a transparent, explainable weighted overlap
# over data this project already owns, the same principle as /discover's
# scoring. No LLM involved; nothing here can hallucinate a relationship.

# Genre proximity is scored by how deep the *deepest genre the two bands
# share* sits in the tree, which is a much better proxy for real musical
# closeness than "same node / same top-level family".
#
# The tree is 3 levels: Genre (1) > Subgenre (2) > Micro-genre (3). Two
# bands both filed under "Gothic Rock" (depth 3) are genuinely close; two
# bands whose only common ancestor is "Rock" (depth 1) share almost
# nothing. ~30% of this catalog sits directly on a bare top-level node
# ("Rock", "Jazz", "Hip-Hop"), so treating a depth-1 agreement as a strong
# signal is what produced results like Bon Jovi ("Rock") being offered as
# similar to Red Hot Chili Peppers ("Rock / Funk Rock").
SIMILAR_SHARED_DEPTH_SCORE = {1: 30, 2: 70, 3: 100}

# Secondary signals. Their combined maximum (20) is deliberately smaller
# than the smallest gap between two proximity tiers (70 - 30 = 40), so era,
# region and descriptor overlap can only ever re-order bands *within* the
# same proximity tier — never promote a distant-genre band above a close
# one. Before this, "same family + era + region" (20+10+10) summed to
# exactly the "same genre" score (40) and popularity broke the tie, which
# is precisely how cross-subgenre false positives got in.
SIMILAR_DESCRIPTOR_WEIGHT = 8
SIMILAR_ERA_SCORE = 6
SIMILAR_REGION_SCORE = 6
# Tie-breaker for bands classified to the same level of detail. About 30%
# of this catalog is filed on a bare top-level node ("Jazz", "Hip-Hop"),
# and for those every candidate ties on proximity alone, leaving popularity
# to decide — which offered Miles Davis ("Jazz") a Drill artist filed three
# levels deep under Hip-Hop's neighbour. Two equally-unspecific entries are
# a more defensible pairing than one unspecific and one hyper-specialised,
# so matching specificity breaks the tie. It is a tie-breaker, not a
# similarity claim, which is why it is the smallest weight here.
SIMILAR_SAME_SPECIFICITY_SCORE = 4
MAX_SIMILAR = 8


def _genre_lineage(tree: GenreTree, genre_id: str | None) -> list[str]:
    """Ancestor ids from the top-level genre down to `genre_id` inclusive."""
    if not genre_id or genre_id not in tree.by_id:
        return []
    lineage = []
    current = tree.by_id[genre_id]
    while True:
        lineage.append(current["id"])
        parent_id = current.get("parent_genre_id")
        if not parent_id or parent_id not in tree.by_id or len(lineage) >= 3:
            break
        current = tree.by_id[parent_id]
    lineage.reverse()
    return lineage


def _shared_genre_depth(lineage_a: list[str], lineage_b: list[str]) -> int:
    """Depth (1-based) of the deepest genre both lineages pass through, 0 if none."""
    depth = 0
    for a, b in zip(lineage_a, lineage_b):
        if a != b:
            break
        depth += 1
    return depth


def _top_level_id(tree: GenreTree, genre_id: str | None) -> str | None:
    lineage = _genre_lineage(tree, genre_id)
    return lineage[0] if lineage else None


def _compute_similar(band: dict, bands: list[dict], tree: GenreTree) -> list[dict]:
    band_lineage = _genre_lineage(tree, band.get("genre_id"))
    # Without a genre placement there is no defensible way to call anything
    # similar — era and region alone describe "was around at the same time,
    # somewhere near", which is not similarity.
    if not band_lineage:
        return []

    band_tags = set(band.get("descriptor_tags") or [])
    band_start, band_end = band.get("active_start_year"), band.get("active_end_year")

    scored = []
    for other in bands:
        if other["id"] == band["id"]:
            continue
        confidence = other.get("genre_confidence")
        if confidence is not None and confidence < 0.5:
            continue

        other_lineage = _genre_lineage(tree, other.get("genre_id"))
        depth = _shared_genre_depth(band_lineage, other_lineage)
        # A shared genre is required, not merely rewarded. Era/region/
        # descriptor overlap can refine an ordering but must never be able
        # to surface a band from an unrelated part of the tree on its own.
        if depth == 0:
            continue

        score = float(SIMILAR_SHARED_DEPTH_SCORE[depth])
        shared_genre = tree.name(band_lineage[depth - 1])
        if other.get("genre_id") == band.get("genre_id"):
            reasons = [f"both filed under {shared_genre}"]
        else:
            reasons = [f"both under {shared_genre}"]

        other_tags = set(other.get("descriptor_tags") or [])
        overlap = band_tags & other_tags
        if band_tags and overlap:
            score += SIMILAR_DESCRIPTOR_WEIGHT * (len(overlap) / len(band_tags))
            reasons.append(f"shares {', '.join(sorted(overlap))}")

        if band_start and other.get("active_start_year"):
            o_start = other["active_start_year"]
            o_end = other.get("active_end_year") or o_start
            b_end = band_end or band_start
            if o_start <= b_end and o_end >= band_start:
                score += SIMILAR_ERA_SCORE
                reasons.append("overlapping era")

        if band.get("region") and other.get("region") == band.get("region"):
            score += SIMILAR_REGION_SCORE
            reasons.append(f"also based in {band['region']}")

        if len(other_lineage) == len(band_lineage):
            score += SIMILAR_SAME_SPECIFICITY_SCORE

        scored.append({"band": other, "score": round(score, 1), "reasons": reasons})

    scored.sort(key=lambda e: (-e["score"], -(e["band"].get("popularity") or 0)))
    return scored[:MAX_SIMILAR]


@app.get("/bands/{mbid}/similar")
def band_similar(mbid: str):
    mbid = mbid.lower()
    if not MBID_RE.match(mbid):
        raise HTTPException(status_code=400, detail="invalid MusicBrainz id")

    supabase = get_supabase()
    genres, bands = _get_catalog(supabase)
    tree = GenreTree(genres)
    band = next((b for b in bands if (b.get("musicbrainz_id") or "").lower() == mbid), None)
    if band is None:
        raise HTTPException(status_code=404, detail="band not in catalog")

    results = []
    for entry in _compute_similar(band, bands, tree):
        other = entry["band"]
        results.append(
            {
                "band_id": other["id"],
                "name": other["name"],
                "musicbrainz_id": other["musicbrainz_id"],
                "genre_path": _genre_path_names(tree, other.get("genre_id")),
                "score": entry["score"],
                "match_explanation": (
                    "Similar because " + "; ".join(entry["reasons"]) + "."
                    if entry["reasons"]
                    else "Similar catalog placement."
                ),
            }
        )
    return {"results": results}


# --- /discover/lyrics: identify a song/artist from a lyric fragment -------
#
# Genius's Terms of Service prohibit scraping (confirmed via web search
# before writing this — see docs/DECISIONS.md), and their official API
# never returns lyric text regardless — it's metadata-only by design, since
# lyrics are licensed content Genius monetizes via ad-supported page views.
# That's fine here: this endpoint only ever needs to know *which song and
# artist* a fragment belongs to, then hands off to this project's own
# catalog data. No lyric text is ever fetched, stored, or displayed.

GENIUS_API_BASE = "https://api.genius.com"
GENIUS_TIMEOUT_SECONDS = 10.0


class LyricSearchRequest(BaseModel):
    lyric_fragment: str
    user_id: str | None = None


def _genius_search(fragment: str, token: str) -> list[dict]:
    """Genius search hits for a lyric fragment, best-ranked first (title +
    primary artist metadata only — never lyric text)."""
    response = requests.get(
        f"{GENIUS_API_BASE}/search",
        params={"q": fragment},
        headers={"Authorization": f"Bearer {token}"},
        timeout=GENIUS_TIMEOUT_SECONDS,
    )
    response.raise_for_status()
    hits = response.json().get("response", {}).get("hits", [])
    return [hit["result"] for hit in hits if hit.get("result")]


def _pick_hit(hits: list[dict], bands: list[dict]) -> tuple[dict, dict | None] | None:
    """Choose which Genius hit to answer with, and the catalog band it maps to.

    Genius ranks partly on song *title*, so a fragment that is a famous lyric
    can be beaten by an obscure song literally named after it — "is this the
    real life" ranks a band called Emery above Queen's "Bohemian Rhapsody".
    For a music catalog the more useful answer is the highest-ranked hit whose
    artist we actually hold, so we can show a real band page; only when no hit
    matches the catalog do we fall back to Genius's own top hit.
    """
    if not hits:
        return None
    for hit in hits:
        artist = (hit.get("primary_artist") or {}).get("name")
        band = _match_band_by_name(artist, bands) if artist else None
        if band is not None:
            return hit, band
    return hits[0], None


def _match_band_by_name(name: str, bands: list[dict]) -> dict | None:
    """Exact match on normalized artist name — the best available link,
    since Genius's API exposes no MusicBrainz ID or other identifier this
    project already has (a disclosed precision limitation, docs/DECISIONS.md)."""
    target = normalize_name(name)
    for band in bands:
        if normalize_name(band["name"]) == target:
            return band
    return None


@app.post("/discover/lyrics")
def discover_lyrics(request: LyricSearchRequest):
    fragment = request.lyric_fragment.strip()
    if not fragment:
        raise HTTPException(status_code=400, detail="lyric_fragment must not be empty")

    token = os.environ.get("GENIUS_ACCESS_TOKEN")
    if not token:
        raise HTTPException(
            status_code=503,
            detail="lyric search is not configured — GENIUS_ACCESS_TOKEN is missing",
        )

    try:
        hits = _genius_search(fragment, token)
    except requests.RequestException as exc:
        raise HTTPException(status_code=502, detail=f"Genius unavailable: {exc}") from exc

    supabase = get_supabase()
    genres, bands = _get_catalog(supabase)
    tree = GenreTree(genres)

    picked = _pick_hit(hits, bands)
    if picked is None:
        return {
            "query": fragment,
            "matched_song": None,
            "catalog_match": None,
            "message": "No song found for that lyric fragment.",
        }

    hit, band = picked
    song_title = hit.get("title")
    artist_name = (hit.get("primary_artist") or {}).get("name")
    matched_song = {"title": song_title, "artist_name": artist_name}

    catalog_match = None
    message = None
    if band is None:
        message = (
            f'Found the song ("{song_title}" by {artist_name}), but this artist '
            "isn't in our catalog yet."
            if artist_name
            else "Found a possible match, but couldn't identify the artist."
        )
    else:
        genre_path = _genre_path_names(tree, band.get("genre_id"))
        start, end = band.get("active_start_year"), band.get("active_end_year")
        catalog_match = {
            "band_id": band["id"],
            "name": band["name"],
            "musicbrainz_id": band["musicbrainz_id"],
            "country": band.get("country"),
            "genre_id": band.get("genre_id"),
            "genre_path": genre_path,
            "era": {"start": start, "end": end} if (start or end) else None,
            "region": band.get("region"),
            "name_script": band.get("name_script"),
            "descriptor_tags": band.get("descriptor_tags") or [],
            "trivia": band.get("trivia"),
            "popularity": band.get("popularity"),
            "score": 100.0,
            "match_explanation": f'Identified from the lyric "{fragment}" — matched to '
            f'"{song_title}" by {band["name"]}.',
        }

    if _has_table(supabase, "search_log"):
        try:
            supabase.table("search_log").insert(
                {
                    "query_text": f"[lyric] {fragment}",
                    "structured_plan": {"matched_song": matched_song},
                    "result_count": 1 if catalog_match else 0,
                    "user_id": request.user_id,
                }
            ).execute()
        except Exception as exc:  # noqa: BLE001 - logging must never break the response
            print(f"search_log insert failed: {exc}")

    return {
        "query": fragment,
        "matched_song": matched_song,
        "catalog_match": catalog_match,
        "message": message,
    }
