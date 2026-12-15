"""A polite MusicBrainz API client: one request a second, retries when busy.

MusicBrainz asks clients to stay at or under one request per second and
answers 503 when they do not, or when it is simply busy. Requests are spaced
1.5 seconds apart. Every request here goes through one pacer, and
the client counts requests so each run can report what it spent.
"""

import json
import time
import urllib.error
import urllib.parse
import urllib.request

BASE = "https://musicbrainz.org/ws/2/"
USER_AGENT = "GenreNetworkPipeline/1.0"
PAGE = 100


class MusicBrainz:
    def __init__(self, pause: float = 1.5, retries: int = 6, opener=urllib.request.urlopen, sleep=time.sleep):
        self.pause, self.retries, self.opener, self.sleep = pause, retries, opener, sleep
        self.requests = 0
        self.retried = 0
        self._last = 0.0

    def get(self, path: str, **params) -> dict:
        url = BASE + path + "?" + urllib.parse.urlencode({**params, "fmt": "json"})
        request = urllib.request.Request(url, headers={"User-Agent": USER_AGENT, "Accept": "application/json"})
        for attempt in range(self.retries + 1):
            wait = self._last + self.pause - time.monotonic()
            if wait > 0:
                self.sleep(wait)
            self._last = time.monotonic()
            self.requests += 1
            try:
                with self.opener(request, timeout=30) as response:
                    return json.load(response)
            except urllib.error.HTTPError as error:
                if error.code not in (429, 500, 502, 503, 504) or attempt == self.retries:
                    raise
                retry_after = error.headers.get("Retry-After", "") if error.headers else ""
                # Never shorter than our own backoff: MusicBrainz often says "retry after 1s"
                # while still busy, which would burn every retry in seconds.
                delay = max(5 * 2**attempt, float(retry_after) if retry_after.isdigit() else 0)
            except (urllib.error.URLError, TimeoutError):
                if attempt == self.retries:
                    raise
                delay = 5 * 2**attempt
            # Busy is normal for MusicBrainz. Back off 5s, 10s ... 160s (about 5 minutes in all).
            self.retried += 1
            self.sleep(min(delay, 300))
        raise RuntimeError("unreachable")

    def all_pages(self, path: str, key: str, max_requests: int | None = None, **params) -> tuple[list, bool]:
        """Every item across pages, and whether it got them all within max_requests."""
        items, offset, total, spent = [], 0, None, 0
        while total is None or offset < total:
            if max_requests is not None and spent >= max_requests:
                return items, False
            body = self.get(path, limit=PAGE, offset=offset, **params)
            spent += 1
            page = body.get(key) or []
            total = body.get("count", body.get(f"{key[:-1]}-count", 0))
            items.extend(page)
            if not page:
                break
            offset += len(page)
        return items, True
