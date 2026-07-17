import os
import re
import threading
import time

import requests
from dotenv import load_dotenv
from fastapi import FastAPI, HTTPException
from fastapi.middleware.cors import CORSMiddleware
from supabase import Client, create_client

load_dotenv()

app = FastAPI(title="Genre Network API")

app.add_middleware(
    CORSMiddleware,
    allow_origins=[
        "http://localhost:3000",
        "http://127.0.0.1:3000",
        "https://genre-network.vercel.app",
    ],
    allow_methods=["GET"],
    allow_headers=["*"],
)


def get_supabase() -> Client:
    return create_client(os.environ["SUPABASE_URL"], os.environ["SUPABASE_KEY"])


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


def _mb_get(mbid: str) -> dict:
    """Fetch one artist from MusicBrainz, enforcing their 1 req/sec limit."""
    global _mb_last_request
    with _mb_lock:
        wait = 1.0 - (time.monotonic() - _mb_last_request)
        if wait > 0:
            time.sleep(wait)
        _mb_last_request = time.monotonic()
    response = requests.get(
        f"https://musicbrainz.org/ws/2/artist/{mbid}",
        params={"fmt": "json", "inc": "url-rels+release-groups"},
        headers={"User-Agent": MUSICBRAINZ_UA},
        timeout=10,
    )
    response.raise_for_status()
    return response.json()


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


@app.get("/bands/{mbid}/dossier")
def band_dossier(mbid: str):
    mbid = mbid.lower()
    if not MBID_RE.match(mbid):
        raise HTTPException(status_code=400, detail="invalid MusicBrainz id")
    if mbid in _dossier_cache:
        return _dossier_cache[mbid]

    try:
        data = _mb_get(mbid)
    except requests.RequestException as exc:
        raise HTTPException(status_code=502, detail=f"MusicBrainz unavailable: {exc}") from exc

    life_span = data.get("life-span") or {}
    release_groups = sorted(
        (
            {
                "title": rg.get("title"),
                "year": (rg.get("first-release-date") or "")[:4] or None,
                "type": rg.get("primary-type"),
            }
            for rg in data.get("release-groups", [])
        ),
        key=lambda rg: rg["year"] or "9999",
    )

    dossier = {
        "name": data.get("name"),
        "type": data.get("type"),
        "begin": life_span.get("begin"),
        "end": life_span.get("end"),
        "ended": life_span.get("ended", False),
        "area": (data.get("area") or {}).get("name"),
        "begin_area": (data.get("begin-area") or {}).get("name"),
        "release_groups": release_groups,
        "links": _classify_links(data.get("relations", [])),
    }
    _dossier_cache[mbid] = dossier
    return dossier
