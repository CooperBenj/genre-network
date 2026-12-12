# Routes

| Path | Purpose |
|---|---|
| `/` | Intro and top-level genres |
| `/genres` | Top-level genres |
| `/genres/[slug]?page=` | Subgenres and artists, 50 per page |
| `/artists/[id]` | One artist |
| `/search?q=` | Name search, two characters minimum |
| `/signup`, `/login` | Accounts |
| `/profile` | Saved artists and explored genres, signed in only |
| `/api/keepalive` | Database health |

`/api/keepalive` returns `{"database":"ok"}` with status 200, or 503 with the reason: `not configured`, `error` or `unreachable`.

There is no other public API. The browser uses the Supabase client for the rest.
