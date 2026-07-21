from fastapi.testclient import TestClient

import main
from main import app

client = TestClient(app)

MBID = "12345678-abcd-4ef0-9876-0123456789ab"

MB_ARTIST_RESPONSE = {
    "name": "Test Artist",
    "type": "Group",
    "life-span": {"begin": "1991-04-01", "end": "2003-01-01", "ended": True},
    "area": {"name": "United States"},
    "begin-area": {"name": "Portland"},
    "relations": [
        {
            "type": "free streaming",
            "url": {"resource": "https://open.spotify.com/artist/xyz"},
        },
        {"type": "bandcamp", "url": {"resource": "https://testartist.bandcamp.com/"}},
        {
            "type": "official homepage",
            "url": {"resource": "https://testartist.example"},
        },
        {
            "type": "member of band",
            "target-type": "artist",
            "artist": {"name": "Current Member", "id": "member-1"},
            "attributes": ["guitar", "lead vocals"],
            "begin": "1991-04-01",
            "end": None,
            "ended": False,
        },
        {
            "type": "member of band",
            "target-type": "artist",
            "artist": {"name": "Former Member", "id": "member-2"},
            "attributes": ["original", "bass guitar"],
            "begin": "1991-04-01",
            "end": "1997",
            "ended": True,
        },
    ],
}

RELEASE_GROUPS = [
    {
        "id": "rg-1",
        "title": "Second",
        "first-release-date": "1995-06-01",
        "primary-type": "Album",
    },
    {
        "id": "rg-2",
        "title": "First",
        "first-release-date": "1992-02-10",
        "primary-type": "EP",
    },
    {
        "id": "rg-3",
        "title": "Undated",
        "first-release-date": "",
        "primary-type": "Album",
    },
    {
        "id": "rg-4",
        "title": "Live at Test Hall",
        "first-release-date": "1996-01-01",
        "primary-type": "Album",
        "secondary-types": ["Live"],
    },
    {
        "id": "rg-5",
        "title": "Greatest Tests",
        "first-release-date": "2004-01-01",
        "primary-type": "Album",
        "secondary-types": ["Compilation"],
    },
    {
        "id": "rg-6",
        "title": "Test Single",
        "first-release-date": "1994-05-01",
        "primary-type": "Single",
    },
]

# Two official releases of the same album (rg-1) must dedupe to one group.
MB_RELEASES_RESPONSE = {
    "release-count": 7,
    "releases": [{"release-group": rg} for rg in RELEASE_GROUPS]
    + [{"release-group": RELEASE_GROUPS[0]}],
}


class FakeResponse:
    def __init__(self, payload):
        self.payload = payload

    def raise_for_status(self):
        pass

    def json(self):
        return self.payload


def fake_mb_get(url, **kwargs):
    if url.endswith("/release"):
        return FakeResponse(MB_RELEASES_RESPONSE)
    return FakeResponse(MB_ARTIST_RESPONSE)


def test_dossier_parses_musicbrainz(monkeypatch):
    main._dossier_cache.clear()
    monkeypatch.setattr(main.requests, "get", fake_mb_get)

    body = client.get(f"/bands/{MBID}/dossier").json()

    assert body["name"] == "Test Artist"
    assert body["begin"] == "1991-04-01"
    assert body["ended"] is True
    assert body["area"] == "United States"
    assert body["begin_area"] == "Portland"
    # Sorted by year, undated last.
    assert [rg["year"] for rg in body["release_groups"]] == [
        "1992",
        "1994",
        "1995",
        "1996",
        "2004",
        None,
    ]
    assert body["links"]["spotify"] == "https://open.spotify.com/artist/xyz"
    assert body["links"]["bandcamp"] == "https://testartist.bandcamp.com/"
    assert body["links"]["homepage"] == "https://testartist.example"


def test_dossier_lineup_current_members_first(monkeypatch):
    main._dossier_cache.clear()
    monkeypatch.setattr(main.requests, "get", fake_mb_get)

    body = client.get(f"/bands/{MBID}/dossier").json()

    assert [m["name"] for m in body["lineup"]] == ["Current Member", "Former Member"]
    current, former = body["lineup"]
    assert current["current"] is True
    assert current["roles"] == ["guitar", "lead vocals"]
    assert former["current"] is False
    assert former["end"] == "1997"


def test_dossier_release_counts_by_type(monkeypatch):
    """Live albums and compilations must not count as studio albums."""
    main._dossier_cache.clear()
    monkeypatch.setattr(main.requests, "get", fake_mb_get)

    body = client.get(f"/bands/{MBID}/dossier").json()

    assert body["release_counts"] == {
        "album": 2,  # "Second" and "Undated" only
        "ep": 1,
        "single": 1,
        "live": 1,
        "compilation": 1,
        "other": 0,
    }
    by_title = {rg["title"]: rg["category"] for rg in body["release_groups"]}
    assert by_title["Live at Test Hall"] == "live"
    assert by_title["Greatest Tests"] == "compilation"
    assert by_title["Second"] == "album"


def test_release_groups_browse_pages_past_first_page(monkeypatch):
    pages = [
        {
            "release-count": 150,
            "releases": [{"release-group": {"id": f"a{i}", "title": f"A{i}"}} for i in range(100)],
        },
        {
            "release-count": 150,
            "releases": [{"release-group": {"id": f"b{i}", "title": f"B{i}"}} for i in range(50)],
        },
    ]
    calls = []

    def fake_get(path, params):
        calls.append(params["offset"])
        return pages[len(calls) - 1]

    monkeypatch.setattr(main, "_mb_get", fake_get)
    groups = main._mb_get_release_groups(MBID)
    assert len(groups) == 150
    assert calls == [0, 100]


def test_dossier_is_cached(monkeypatch):
    main._dossier_cache.clear()
    calls = {"n": 0}

    def counting_get(url, **kwargs):
        calls["n"] += 1
        return fake_mb_get(url, **kwargs)

    monkeypatch.setattr(main.requests, "get", counting_get)
    client.get(f"/bands/{MBID}/dossier")
    client.get(f"/bands/{MBID}/dossier")
    # One artist lookup + one release-group browse, once.
    assert calls["n"] == 2


def test_dossier_rejects_bad_id():
    response = client.get("/bands/not-a-uuid/dossier")
    assert response.status_code == 400


def test_dossier_fails_fast_when_mb_queue_is_busy(monkeypatch):
    """A request that can't get a turn in the MusicBrainz queue within
    MB_LOCK_TIMEOUT_SECONDS must fail fast with a 503, not hang — this is
    the fix for a real reproduced bug: a burst of concurrent cover-art
    lookups starved a dossier request for 45+ seconds (see docs/DECISIONS.md)."""
    main._dossier_cache.clear()
    monkeypatch.setattr(main, "MB_LOCK_TIMEOUT_SECONDS", 0.05)
    main._mb_lock.acquire()  # simulate another request already holding the queue
    try:
        response = client.get(f"/bands/{MBID}/dossier")
    finally:
        main._mb_lock.release()
    assert response.status_code == 503


def test_cover_degrades_quietly_and_uncached_when_mb_queue_is_busy(monkeypatch):
    """Same busy condition, but for /cover: since art is decorative, the
    response should be a clean {"cover_url": null}, not an error — and must
    NOT be cached (a transient busy state is not "no art exists")."""
    main._cover_cache.clear()
    monkeypatch.setattr(main, "MB_LOCK_TIMEOUT_SECONDS", 0.05)
    main._mb_lock.acquire()
    try:
        response = client.get(f"/bands/{MBID}/cover")
    finally:
        main._mb_lock.release()
    assert response.status_code == 200
    assert response.json() == {"cover_url": None}
    assert MBID not in main._cover_cache


def test_romanization_degrades_quietly_and_uncached_when_mb_queue_is_busy(monkeypatch):
    """Same busy condition, but for /romanization — also decorative, same
    quiet-degrade contract as /cover."""
    main._romanization_cache.clear()
    monkeypatch.setattr(main, "MB_LOCK_TIMEOUT_SECONDS", 0.05)
    main._mb_lock.acquire()
    try:
        response = client.get(f"/bands/{MBID}/romanization")
    finally:
        main._mb_lock.release()
    assert response.status_code == 200
    assert response.json() == {"romanized_name": None}
    assert MBID not in main._romanization_cache
