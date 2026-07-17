from fastapi.testclient import TestClient

import main
from main import app

client = TestClient(app)

MBID = "12345678-abcd-4ef0-9876-0123456789ab"

MB_RESPONSE = {
    "name": "Test Artist",
    "type": "Group",
    "life-span": {"begin": "1991-04-01", "end": "2003-01-01", "ended": True},
    "area": {"name": "United States"},
    "begin-area": {"name": "Portland"},
    "release-groups": [
        {"title": "Second", "first-release-date": "1995-06-01", "primary-type": "Album"},
        {"title": "First", "first-release-date": "1992-02-10", "primary-type": "EP"},
        {"title": "Undated", "first-release-date": "", "primary-type": "Album"},
    ],
    "relations": [
        {
            "type": "free streaming",
            "url": {"resource": "https://open.spotify.com/artist/xyz"},
        },
        {"type": "bandcamp", "url": {"resource": "https://testartist.bandcamp.com/"}},
        {"type": "official homepage", "url": {"resource": "https://testartist.example"}},
    ],
}


class FakeResponse:
    def raise_for_status(self):
        pass

    def json(self):
        return MB_RESPONSE


def test_dossier_parses_musicbrainz(monkeypatch):
    main._dossier_cache.clear()
    monkeypatch.setattr(main.requests, "get", lambda *a, **kw: FakeResponse())

    body = client.get(f"/bands/{MBID}/dossier").json()

    assert body["name"] == "Test Artist"
    assert body["begin"] == "1991-04-01"
    assert body["ended"] is True
    assert body["area"] == "United States"
    assert body["begin_area"] == "Portland"
    # Sorted by year, undated last.
    assert [rg["year"] for rg in body["release_groups"]] == ["1992", "1995", None]
    assert body["links"]["spotify"] == "https://open.spotify.com/artist/xyz"
    assert body["links"]["bandcamp"] == "https://testartist.bandcamp.com/"
    assert body["links"]["homepage"] == "https://testartist.example"


def test_dossier_is_cached(monkeypatch):
    main._dossier_cache.clear()
    calls = {"n": 0}

    def fake_get(*args, **kwargs):
        calls["n"] += 1
        return FakeResponse()

    monkeypatch.setattr(main.requests, "get", fake_get)
    client.get(f"/bands/{MBID}/dossier")
    client.get(f"/bands/{MBID}/dossier")
    assert calls["n"] == 1


def test_dossier_rejects_bad_id():
    response = client.get("/bands/not-a-uuid/dossier")
    assert response.status_code == 400
