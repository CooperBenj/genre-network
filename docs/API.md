# Routes

| Path | Purpose |
|---|---|
| `/` | Intro and top-level genres |
| `/genres` | Top-level genres |
| `/genres/[slug]?page=` | Subgenres and artists, 50 per page |
| `/artists/[id]` | One artist |
| `/search?q=` | Name search, two characters minimum |
| `/signup`, `/login` | Accounts |
| `/ask?q=` | AI search, signed in only. `q` reruns a past question |
| `/profile` | Saved artists, explored genres and AI search history, signed in only |
| `/api/ai-search` | AI search, POST |
| `/api/keepalive` | Database health |

`/api/keepalive` returns `{"database":"ok"}` with status 200, or 503 with the reason: `not configured`, `error` or `unreachable`.

`POST /api/ai-search` takes `{"query": "..."}` (3 to 300 characters) with `Authorization: Bearer <Supabase access token>`. It returns `query`, `plan` (`summary`, `genres`, `tags`, `countries`, `active_from`, `active_to`), `ignored` (terms Claude suggested that the catalog lacks), `model`, `usage` and up to 30 `results` (`id`, `name`, `where`, `score`, `reasons`). Errors are `{"error": "..."}` with 400, 401, 422, 429 (daily limit), 502 or 503 (not configured or busy).

There is no other public API. The browser uses the Supabase client for the rest.
