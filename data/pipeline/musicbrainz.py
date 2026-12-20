"""A polite MusicBrainz API client: one request a second, retries when busy.

MusicBrainz asks clients to stay at or under one request per second and
answers 503 when they do not, or when it is simply busy. Requests are spaced
1.5 seconds apart. Busy spells usually clear within seconds, so a request is
retried often with short waits, for up to five minutes. Every request here goes through one pacer, and
the client counts requests so each run can report what it spent.
"""

import http.client
import json
import random
import time
import urllib.error
import urllib.parse
import urllib.request

BASE = "https://musicbrainz.org/ws/2/"
USER_AGENT = "GenreNetworkPipeline/1.0"
PAGE = 100
GIVE_UP_AFTER = 300  # seconds spent on one request
MAX_WAIT = 15  # seconds between tries, unless the server asks for longer


class MusicBrainzBusy(RuntimeError):
    """MusicBrainz kept failing for GIVE_UP_AFTER seconds on one request."""


class OutOfTime(RuntimeError):
    """The run's own time limit is up."""


class MusicBrainz:
    def __init__(
        self,
        pause: float = 1.5,
        give_up_after: float = GIVE_UP_AFTER,
        max_seconds: float | None = None,
        opener=urllib.request.urlopen,
        sleep=time.sleep,
        clock=time.monotonic,
    ):
        self.pause, self.give_up_after = pause, give_up_after
        self.opener, self.sleep, self.clock = opener, sleep, clock
        self.deadline = clock() + max_seconds if max_seconds is not None else float("inf")
        self.requests = 0
        self.retried = 0
        self._last = float("-inf")

    def get(self, path: str, **params) -> dict:
        url = BASE + path + "?" + urllib.parse.urlencode({**params, "fmt": "json"})
        request = urllib.request.Request(url, headers={"User-Agent": USER_AGENT, "Accept": "application/json"})
        started, attempt = self.clock(), 0
        while True:
            if self.clock() >= self.deadline:
                raise OutOfTime("time limit reached")
            wait = self._last + self.pause - self.clock()
            if wait > 0:
                self.sleep(wait)
            self._last = self.clock()
            self.requests += 1
            retry_after = ""
            try:
                with self.opener(request, timeout=30) as response:
                    return json.load(response)
            except urllib.error.HTTPError as error:
                if error.code not in (429, 500, 502, 503, 504):
                    raise
                retry_after = error.headers.get("Retry-After", "") if error.headers else ""
                cause = error
            except (OSError, http.client.HTTPException) as error:  # network trouble, timeouts, cut connections
                cause = error
            # 2s, 4s, 8s, then 15s. Jitter keeps us from retrying in step with other clients.
            delay = min(2 * 2**attempt, MAX_WAIT) + random.random()
            if retry_after.isdigit():
                delay = max(delay, float(retry_after))
            if self.clock() + delay >= self.deadline:
                raise OutOfTime("time limit reached while MusicBrainz was busy") from cause
            if self.clock() + delay - started > self.give_up_after:
                raise MusicBrainzBusy(f"gave up on {path} after {attempt + 1} tries: {cause}") from cause
            attempt += 1
            self.retried += 1
            self.sleep(delay)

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
