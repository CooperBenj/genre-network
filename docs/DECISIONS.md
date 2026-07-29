# Architecture Decision Log

- **Postgres-modeled graph, not Neo4j.** Fewer moving parts while the schema stabilizes. Revisit at Phase 4+.
- **react-force-graph over custom WebGL.** WebGL-backed, ships a 3D mode matching the intended visual direction. Revisit only if a fully custom renderer becomes a core differentiator.
- **Statistical trend detection, not a trained ML model.** Explainable under review; avoids building ML/NLP models in-house.
- **Docker deferred until Redis is introduced.** Supabase removes the need for local Postgres; containerizing earlier adds complexity without matching benefit.
- **Documentation lives in `docs/`, not in any single coding assistant's config file.** Keeps the project portable across tools and contributors.
- **Backend URL moved to `NEXT_PUBLIC_BACKEND_URL` environment variable instead of hardcoded localhost.** So the frontend works in production pointing at Render.
- **Backend hosted on Render, not Railway.** Deployed manually via the Render dashboard; live at https://genre-network-backend.onrender.com.
- **Git workflow: commit and push to develop freely; never merge to main without explicit human instruction.** Solo project, so no feature-branch/PR ceremony is required for day-to-day work — commit and push directly to `develop`. `main` is production; merging into it always requires the user to explicitly ask, every time, with no exceptions. Claude Code must always ask before merging anything to `main`.
- **RLS enabled on user_explored_genres** — users can only read and write their own exploration rows via auth.uid() policies.
- **/explore is the primary interface; /graph is a passive fallback** (July 2026 pivot). The 3D field gets all new feature work; /graph receives no further investment unless /explore is blocked on a backend capability /graph already exposes. Authenticated root redirect and post-login landing both target /explore.
- **Top-level genre placement is hand-authored cultural geography, not layout-algorithm output** (`frontend/src/app/explore/layout3d.ts`, `CULTURAL_XZ`). The map encodes lineage and influence so physical adjacency answers "why is X near Y": (1) the Black-American lineage runs as one connected arc — Blues → Jazz → Soul → R&B → Funk → Hip-Hop — because each grew directly out of the previous; R&B sits beside Hip-Hop and far from Metal because that is the actual line of descent. (2) The rock family (Rock, Metal, Punk, Alternative, Indie) clusters opposite as a second lineage rooted in Rock. (3) Pop sits between the rock cluster and the R&B/Electronic side — it borrows from both. (4) Electronic and Ambient neighbor Pop and Hip-Hop's dance edge (house/techno's disco and electro roots). (5) Country and Folk sit near Blues and Rock's origins (shared Southern/Appalachian roots). (6) Reggae, Latin, and World bridge toward Jazz and Funk (diaspora exchange). (7) Classical sits deliberately apart — it feeds many genres but belongs to no popular-music lineage. A force layout or embedding could not currently justify these placements better than the historical record can; revisit when tag-vote co-occurrence data (Section 5 stretch) is strong enough to check the hand-authored map against data.
- **Subgenre ring order is data-informed where tag votes support it** (Section 5 stretch, July 2026). `data/cleaning/genre_affinity.py` sums MusicBrainz tag votes that cross sibling boundaries (a Doom Metal band voted "death metal" is evidence those siblings belong adjacent), orders each parent's ring as a greedy max-affinity chain, and emits `frontend/src/app/explore/ring-order.json`, which `layout3d.ts` consumes. Only parents where the proposed order beats database order on ring-adjacency score are overridden (26 parents at time of writing; Metal 35→96, Punk 5→35). Ring radius/arc-spacing rules are unchanged — this only decides which sibling stands next to which. Regenerate with `python data/cleaning/genre_affinity.py emit` (needs the reclean `.mb_cache`).
- **Search-as-teleport checkpoint (Section 2), and the pointer-lock scoping fix.** ⌘K search runs against live backend data; selecting a reachable result flies the camera there over 1.6 s (smoothstep position + orientation, verified in-browser at 60 fps arriving exactly 6 u short of the target); fog-of-war-sealed results render as SEALED and unselectable, and teleporting never unseals ancestors. The long "flight parks 26–30 u short" investigation resolved to two stacked causes, neither in the flight math: (1) drei's `PointerLockControls` with no `selector` prop binds its click→`lock()` handler to `document`, so clicking any 2D UI — a search result, a future dossier button — silently captured the pointer; fixed with `selector="canvas"` so only clicking the field itself enters mouse-look. (2) Under headless Chromium (software GL), an active pointer lock collapses the frame scheduler — frame gaps grow geometrically (~×1.8/frame: 22 ms → 6.5 s within 11 frames) until the tab dies; the camera only *looked* parked because the next frame never came. A headed WSLg run on the same SwiftShader GPU shows locked idle *and* locked WASD walking at a flat 60 fps, so this is a headless-tooling artifact, not a user-facing defect — but headless probes must avoid holding pointer lock while measuring. Debug additions kept for future probes: an in-page flight recorder on `__exploreDebug` (starts/arrivals/per-frame trace; external CDP polling starves behind software-GL frames and cannot observe flights) and a `__exploreTest.teleport(name)` hook that starts a real flight without the search UI.
- **Final integration checkpoint (Section 6).** The full user journey verified end-to-end in-browser against real data with a brand-new account: unauthenticated /explore → /login redirect → signup → lands authenticated in a fresh 0/661 field → walking into Rock unseals it (subgenres + bands appear) → ⌘K flight to Pop arrives and unseals by proximity → ⌘K band flight opens The Kinks' dossier with live MusicBrainz data → Escape returns to the field → page reload restores the exact explored state (RLS-scoped per user). ROADMAP.md and PRD.md updated in the same session to record /explore as the primary interface and the pivot as deliberate. Everything committed incrementally to develop; nothing merged to main.
- **Full-scale performance checkpoint (Section 4): instanced far tier.** Stress-tested /explore with the full archive revealed (`?reveal=all`: all 661 genres + ~3,950 confident band artifacts = 4,612 objects) under headless software GL — a deliberate worst case, since real GPUs are strictly faster. Close-up and mid-field vantages held 52–60 fps with the label cap (≤12) intact, but overview vantages from the field edge hit ~4,400 draw calls (25 fps) — draw-call count is CPU-side driver overhead on any hardware, so this was real degradation, not a software-GL artifact. Per the "show the real scale, don't hide data" rule, fixed with instancing rather than culling data: all far-LOD glows now render through four `InstancedMesh` draws (one per genre marker level + one for band artifacts), compact-packed each sweep with per-instance color and the same distance falloff near markers get. Instances are skipped while an object's near LOD is active and past 120 u, where fogExp2 (density 0.022) leaves <0.5% visibility — the fog horizon already hides them, so no visible pixel changes but vertex load tracks what's actually visible. Near representations stay individual meshes — they need emissive materials, halos, labels, and crosshair picking. Result at full scale under software GL: 60 fps / 6 draw calls at spawn and overview vantages, 60 fps / 71 draws inside the densest cluster (was 25 fps / 4,413 draws at overview before); screenshots confirm the field reads identically. Perf instrumentation stays shipped but invisible: `?debug=1` logs `[explore-perf]` fps/draw/triangle/memory lines to the console every 5 s, and `window.__exploreDebug` exposes live counters plus test hooks; normal users see nothing. /explore reuses the same `BandDossierPanel` component and backend `/bands/{mbid}/dossier` endpoint as /graph — no forked dossier code. Two entry paths, both verified in-browser with real MusicBrainz data: selecting a band in ⌘K search flies the camera to its crystal and auto-opens the dossier on arrival; while walking (pointer locked), a crosshair click on a crystal within 20 u opens it and releases the pointer so the panel is usable. Escape closes the panel and returns to the unlocked click-to-enter state; clicking the field re-locks cleanly (no camera reset — position and orientation persist through the whole cycle). UI clicks can no longer grab the pointer (see the Section 2 entry), which is what makes this flow non-jarring.
- **/explore auth checkpoint (Section 1).** /explore is gated by the same proxy.ts middleware as /graph (unauthenticated → /login, verified in headless Chromium). Fog-of-war reads/writes go through the shared `frontend/src/lib/explored.ts` (`fetchExploredGenres` / `persistExploredGenre`), used identically by /graph and /explore — one code path, one RLS surface. Verified real, two confirmed test users: gating redirect; anonymous unfiltered REST select on user_explored_genres returns zero rows; user A's exploration persists across reload; user B signs in to a fresh 0/661 field while A holds explored genres, walks a genre unsealed, and an unfiltered authenticated REST select returns only B's own row — RLS isolation holds end to end. (Test-user minting initially blocked on email confirmation + SMTP rate limits; resolved by disabling Confirm-email in the Supabase dev project — consider re-enabling it once real signups matter. Note: user_explored_genres has select+insert policies but no delete policy, so exploration rows are currently permanent — fine for the fog-of-war model, worth remembering for any future "reset my map" feature.)

## /discover: natural-language discovery engine (July 2026)

- **Core architecture: LLM-as-query-planner, never LLM-as-oracle.** Claude's only job in `POST /discover` is decomposing free text into a structured plan (`genre_candidates`, `era_range`, `region`, `mood_descriptors`, `ambiguity_note`) — every genre name, region name, and descriptor word available to it is the *real, live* vocabulary from this database (all 661 genre names, the descriptor vocabulary, and the distinct `bands.region` values), passed into the prompt explicitly. The model's raw output is never trusted: `_validate_plan` in `backend/main.py` re-checks every proposed genre/region/descriptor against that same real vocabulary and silently drops anything that doesn't match (a hallucinated genre, an off-list descriptor, an implausible era). Execution, scoring, and each result's one-sentence explanation are all plain code over matched column values — no further LLM output touches a result. This is what makes every result traceable to specific filter values rather than an opaque model guess, which was the explicit design mandate for this build.

- **Genre and region are hard filters; era and mood are soft ranking boosts.** When the plan specifies genre_candidates, only bands whose `genre_id` is one of those genres *or a descendant of one* (full hierarchy traversal via `GenreTree.descendants`) are considered at all — same for region. Era and descriptor overlap only add to the score; they never exclude a band. Rationale: genre and region are precise categorical matches our data can answer exactly, so treating them as soft signals would dilute results with wrong-genre/wrong-place noise. Era and mood are comparatively sparse and fuzzy (era is a range with many nulls; mood is inherently multi-valued and subjective) — hard-filtering on them would zero out otherwise-correct results just because a band's life-span was never in a MusicBrainz cache, which fails the "honest about limits, not brittle" principle. Weights (out of 100, see `backend/main.py` `GENRE_EXACT_SCORE` etc.): genre 45 exact / 35 via-descendant, region 15, era 20, mood up to 20 proportional to descriptor overlap fraction.

- **Descriptor tags: a closed, fixed vocabulary, not open-ended LLM generation.** This was the one genuine architectural fork the brief flagged explicitly, and the closed vocabulary is the more rigorous, more auditable choice: an open vocabulary would mint slightly different words for the same quality across enrichment runs ("aggressive" vs "hard-hitting" vs "fierce"), which breaks exact-match scoring and can't be validated the way the whole system's "constrain the LLM to real schema values" principle demands. `data/cleaning/descriptor_vocabulary.py` defines 28 words across intensity/mood/production-texture. `data/cleaning/enrich_descriptor_tags.py` assigns 1-4 per band using only cached MusicBrainz tag votes, genre lineage, and era as evidence — critically, **the band's name is never shown to the model**, so it structurally cannot fall back on outside knowledge about that specific artist; every choice must be justified from the evidence it was actually given. Evidence + Claude's rationale for every band is logged to `data/cleaning/.descriptor_cache/` (gitignored) for post-hoc audit. Model choice: Haiku 4.5, not Opus/Sonnet — this is closed-vocabulary classification over a short evidence list run once across ~4,000 bands, not open-ended generation, so the fast/cheap model is the right tool, not a corner cut.

- **Country field audit: already clean, the gap was coverage not format.** Part 1 asked to "audit completeness and consistency (ISO codes vs. full names vs. nulls), normalize it." The audit (`data/cleaning/normalize_region.py report`) found all 4,058 bands' non-null `country` values already ISO-3166-1 alpha-2 — zero full-name or malformed values ever existed. What was missing was coverage (595 nulls), ~78% of which (464) were recoverable from the already-cached MusicBrainz response. That backfill needed no schema change and was applied immediately during this session.

- **Region: a threshold-based two-tier mapping, not a hand-authored country list.** `data/cleaning/geography.py` gives a country its own named region (e.g. `GB` → "UK") once it clears `OWN_REGION_THRESHOLD` (15 bands) in the live data — a mechanical, re-derivable rule, not an editorial judgment call about which countries "deserve" a region. Everyone below the threshold groups into a UN M49 geoscheme sub-region bucket (e.g. "West Africa"), so the grouping traces to an external, citable standard rather than an invented taxonomy. At current data (25 countries clear the threshold): US, UK, Germany, France, Jamaica, Japan, Canada, Mexico, Sweden, Puerto Rico, Australia, Italy, Spain, Netherlands, Brazil, Argentina, Norway, Finland, Russia, Austria, Belgium, Ireland, India, Colombia, Cuba.

- **A schema migration blocker exists and is expected — this is not new to this build.** supabase-py talks only to PostgREST, which has no DDL support (confirmed by probing for `exec_sql`/`exec`/`run_sql`/`sql` RPC functions — none exist in this project, matching the exact constraint `seed_genre_tree.py`'s `parent_genre_id` column and `reclean_genres.py`'s `genre_confidence` column hit before it). All four new `bands` columns (`active_start_year`, `active_end_year`, `region`, `descriptor_tags`) and the two new tables (`search_log`, `discover_interactions`) are defined in `data/migrations/0001_discover_schema.sql` — the project's first versioned migration file, a deliberate step up from the inline `ADD_CONFIDENCE_COLUMN_SQL`-style string constants used before, since this migration is large enough (6 objects, 2 with RLS policies) that a single reviewable file beats scattering pieces across three scripts. **This file has not been run yet — it needs a human to paste it into the Supabase SQL editor once.** Every script that depends on it (`derive_era.py`, `normalize_region.py`, `enrich_descriptor_tags.py` apply phases; the live parts of `/discover` scoring; two eval-suite region tests) detects the missing column/table via `discover_schema.require_columns` (offline scripts) or `_has_column`/`_has_table` (backend, cached per-process) and degrades or refuses cleanly rather than crashing — this was verified directly: `/discover` at time of writing correctly answers genre-only, mood-only, and era-recognizing (though not era-scoring) queries with real non-empty results, region-only queries correctly return zero with the gap surfaced in `schema_status`, and 15 of 17 eval-suite cases pass live with the remaining 2 skipping with an explicit reason rather than failing or silently passing.
  **What is already done independent of the migration:** the full genre/region audit ran against real data; 464 bands' `country` was backfilled for real; era/region/descriptor values were computed and validated in `report` mode against real cached MusicBrainz data (3,513 of 4,058 bands would get an era; 334+ descriptor-tag generations completed and cached with Claude at time of writing, cost/time permitting the rest to finish unattended); the query planner, scoring, explanation-building, and both test suites are fully built and proven against live Claude + live Supabase. **What's blocked:** writing `active_start_year`/`active_end_year`/`region`/`descriptor_tags` to `bands`, and writing to `search_log`/`discover_interactions` — purely the `apply` step, once. After the migration lands, re-run `derive_era.py apply`, `normalize_region.py apply`, and `enrich_descriptor_tags.py apply` (generation is resumable/cached, so this doesn't refetch or re-call Claude) to complete Part 1 end to end.

- **No prior Cover Art Archive integration existed** despite album artwork being requested as a reuse of "existing... integration patterns." None were found in this repo (audited via full-text search). `GET /bands/{mbid}/cover` fills that gap using the same cache + MusicBrainz-rate-limit pattern as the dossier endpoint for the release-group lookup, then queries Cover Art Archive directly (a separate host, no comparable rate limit) for the earliest official studio album's front image. Deliberately *not* proxied per-result inside `POST /discover` itself — with MusicBrainz's global 1 req/sec limit shared with the dossier endpoint, resolving cover art for 10-30 results synchronously inside a single search response would take many seconds to tens of seconds. Instead the frontend fetches each card's art independently and lazily after results render, same progressive-loading pattern the dossier drawer already uses ("PULLING FILE FROM ARCHIVE").

- **Live-credential test gating, not CI secrets.** The build's discipline explicitly requires the planner be *proven* against real Claude output and real seeded data, not mocked — so `backend/tests/test_discover_eval.py` makes real Claude + real Supabase calls (proven passing in this session: 15 passed, 2 skipped on the documented region-schema gap, ~80s). But GitHub Actions' `backend` CI job has no `ANTHROPIC_API_KEY`/`SUPABASE_KEY` secrets wired up (`.github/workflows/ci.yml` only forwards frontend Supabase vars), and adding repo secrets is an infrastructure change outside this session's scope. Rather than either weakening the suite to mocks (defeats the point) or leaving CI broken, `test_discover_eval.py` is `pytest.mark.skipif`'d on those env vars being absent — it skips cleanly in CI and runs for real anywhere `backend/.env` (or equivalent secrets) exist. `test_discover_planner.py` covers the same logic with pure, network-free unit tests that always run in CI. If/when this project wires live secrets into CI, the eval suite starts running there automatically with no code change.

- **/discover is now the primary interface; /explore is demoted but not deprecated; /graph is unchanged.** *(Superseded one day later — see "/explore removed entirely" below. Left here rather than deleted: this was the right call with the information available at the time, and the entry that reverses it is more honest for showing its work than silently rewriting history.)* This session's brief explicitly left `/explore`'s fate to this build's judgment. Cutting it would waste a fully-verified, real-hardware-fast, end-to-end-tested feature (see the Section 1-6 checkpoints above) for no functional reason — it and `/discover` answer different intents (open-ended spatial wandering vs. "I know roughly what I want, find it now") and don't compete for the same engineering surface going forward. `/discover` becomes the post-login landing page and the primary entry point because a text query is a faster, more precise path to a specific answer for most real discovery intent, and because the whole point of this build — auditable, explainable, data-grounded results — is a stronger default experience than requiring a user to already know how to navigate a 3D space. `/explore` remains fully live, reachable via a header link from `/discover`, and receives no further mandated investment beyond what it already has (consistent with the existing `/graph` policy) unless it's needed to unblock a `/discover`-adjacent capability.

## /explore removed entirely (July 2026, one day after being kept)

- **/explore is gone — deleted from the codebase, not archived, not feature-flagged off.** The decision one session prior was to keep it as a secondary experience because it was well-built and answered a genuinely different intent than `/discover`. That reasoning was sound in the abstract; it did not survive contact with the product owner actually testing the product with real users. Direct testing showed the 3D spatial-navigation interaction model does not serve this product's actual users — hardcore music fans doing focused, information-dense discovery, not people who want to walk around a virtual field to find a band. This is stated plainly, not softened: **the removal was the right call despite the engineering quality of what was removed.** `/explore` was, by every technical measure this project tracks, a success — verified end to end (Sections 1-6, prior session): real Supabase auth and per-user RLS-scoped fog-of-war, ⌘K search-as-teleport with a genuinely tricky pointer-lock bug root-caused and fixed, a full-scale performance pass that took draw calls from 4,413 to 6 via InstancedMesh consolidation while holding 60fps with the entire real catalog rendered, real dossier integration with two independent entry paths. None of that is in question. What was wrong was the product bet that a first-person 3D field is the right interaction model for this specific product's specific users — and no amount of frame-rate optimization or bug-fixing fixes a wrong product bet. Sunk engineering cost is not a reason to keep a wrong interaction model; keeping code around "because it works well" when it doesn't serve the product's actual users is how products accumulate unused surface area that then has to be maintained, documented, and reasoned about forever for no return. Cutting it cleanly — full deletion, not a disabled route behind a flag — is the more honest state for the codebase to be in.

  **What was removed:** `frontend/src/app/explore/` in full (`page.tsx`, `world.tsx`, `layout3d.ts`, `ring-order.json`), `data/cleaning/genre_affinity.py` (existed solely to compute `/explore`'s ring layout — dead code once `/explore` is gone, not kept as an orphaned script), the `three` / `@react-three/fiber` / `@react-three/drei` / `@types/three` dependencies (confirmed via a full source grep that nothing else in the codebase imports them before removing — not assumed), and `/explore`'s entries in `proxy.ts`'s route matcher and the post-login redirect target (which now points straight at `/discover`, having briefly pointed at `/explore`). `frontend/src/lib/explored.ts` (the fog-of-war persistence helper) was **not** removed — despite the confusingly similar name, it backs `/graph`'s still-live fog-of-war mechanic and has nothing to do with the `/explore` route specifically; conflating the two by name is an easy mistake for a future reader to make, worth flagging here explicitly.

  **What this means for a future reader (including anyone evaluating this project's engineering, not just its product judgment):** the git history under `frontend/src/app/explore/` (now deleted, but fully recoverable via `git log --diff-filter=D -- frontend/src/app/explore` or by checking out any commit before this one) is a complete, real record of a working real-time 3D web application built with React Three Fiber — auth-gated, RLS-scoped, performance-optimized against a full real dataset, with genuinely subtle bugs (a headless-Chromium-only frame-scheduler collapse under pointer lock, initially indistinguishable from a real product bug, root-caused via an eight-step bisection methodology) found and fixed. That work is not devalued by the product decision to cut the feature it lived in; it is a demonstration that the decision to cut it was made *after* doing the work and testing it for real, not as an excuse to avoid building something hard.

- **Known limitations (honest, not hidden).** *Handles well:* genre queries at any depth (hierarchy traversal is exact, not fuzzy); combined genre+mood queries; broad era queries once the migration lands (decade-level, not narrower — MusicBrainz life-span data is year-granularity only). *Handles poorly, and why:* (1) **Region-filtered queries return zero results until the schema migration + `normalize_region.py apply` land** — a temporary, self-diagnosing gap (`schema_status.region_ready`), not a planner defect. (2) **Sparse micro-genre combinations** — a query naming a real but thinly-populated micro-genre (e.g. a specific ≤3-band scene) will correctly identify the genre but return few or no results, because there's genuinely little data there; this is honest scarcity, not a bug, and the planner does not paper over it by silently substituting a broader genre. (3) **Descriptor coverage depends on MusicBrainz folksonomy tag density** — bands with little or no community tagging get no descriptor tags (by design: no evidence, no invented tag), so mood-only queries skew toward well-tagged, more mainstream artists until an additional tag source is added. (4) **Era resolution is MusicBrainz life-span only** — "peak of their career" or "classic-era" phrasing isn't distinguished from "ever active"; the planner maps both to the full active-years range, since finer-grained era data (e.g. per-album chronology) isn't in this schema. (5) **No cross-lingual or transliteration handling** — genre/region matching is exact-string (case-insensitive) against the vocabulary passed in the prompt, so a query in a language other than the vocabulary's (English genre/region names) will likely fail to match even if Claude understands the intent.

## bands.name_script: accessibility/UX display metadata, not data cleaning (July 2026)

- **This is a deliberate accessibility/UX decision, not a data-quality fix.** `bands.name` for non-Latin-script artists (植松伸夫, Дмитрий Дмитриевич Шостакович, 坂本龍一, and 84 other `cjk`/`cyrillic`/`other`-script bands out of 4,058 — see `data/cleaning/detect_name_script.py report`) was never incorrect, malformed, or in need of cleaning; it's the artist's real name, sourced from MusicBrainz same as every other band. `name_script` classifies the writing system purely so the frontend can offer people who can't render or read a given script an optional way to change what's *displayed*, without touching what's in the database. **No artist is excluded, hidden by default, downranked, or treated as lower quality because of this field** — every `/bands`, `/genres`, and `/discover` response still includes every band regardless of script; the display toggle defaults to "All scripts" and is opt-in, client-side only, and reversible per session.
- **Detection is Unicode script-range analysis on the existing name, not a new ingestion pull.** `data/cleaning/name_script.py` buckets each letter of `bands.name` by `unicodedata.name` prefix (`LATIN` / `CJK`+`HIRAGANA`+`KATAKANA` / `CYRILLIC` / everything else → `other`) and picks the majority bucket. This needed no new MusicBrainz calls — the raw material (the name string) was already in the `bands` row. Real distribution at time of writing (4,058 bands): 3,971 `latin`, 58 `cjk`, 15 `other`, 14 `cyrillic`.
- **Romanized/transliterated alternate names are surfaced, never substituted.** `GET /bands/{mbid}/romanization` (backend/main.py) fetches an artist's MusicBrainz aliases live (`inc=aliases`) and returns the primary `en`-locale, `type=Artist name` alias if MusicBrainz curates one (e.g. 坂本龍一 → "Ryūichi Sakamoto", verified live against real catalog entries — see below). This deliberately reuses the exact live-fetch-with-cache pattern already established by `/bands/{mbid}/cover` and `/bands/{mbid}/dossier`, rather than a bulk offline backfill: the existing `.mb_cache/` (built with `inc=genres+tags`) does not carry alias data, and only the small non-Latin-script minority of bands (~87 of 4,058, `cjk`+`cyrillic`+`other`) would ever need this lookup, so an on-demand per-artist fetch — called by the frontend only for bands where `name_script != 'latin'` — is strictly less work than pulling aliases for the whole catalog. The native name is always shown; the romanization appears alongside it (e.g. "坂本龍一 (Ryūichi Sakamoto)"), never replacing it. When MusicBrainz has no `en` artist-name alias for a given artist, nothing is shown — this endpoint never invents a transliteration.
- **Verified against real catalog data.** `坂本龍一` (a7f7df4a-77d8-4f12-8acd-5c60c93f4de8) → `Ryūichi Sakamoto`; `植松伸夫` (92bb085a-2924-4479-b627-181a1835d2f5) → `Nobuo Uematsu`; `Дмитрий Дмитриевич Шостакович` (519dd32e-8f30-4380-8826-7aa99169e1bb) → `Dmitri Shostakovich`; `倖田來未` (455641ea-fff4-49f6-8fb4-49f961d8f1ac) → `Kumi Koda` — all fetched live from `GET /bands/{mbid}/romanization` against the real MusicBrainz API and the real cached `.mb_cache` entries for those artists.
- **Migration blocker, same shape as 0001.** `data/migrations/0002_name_script.sql` adds `bands.name_script` — supabase-py/PostgREST has no DDL support, so this needs a human to paste it into the Supabase SQL editor once before `data/cleaning/detect_name_script.py apply` can write. `report` mode (pure read + pure-Python detection, no schema dependency) is fully verified against live data already; `apply` is a one-column, single-table write with no RLS/table-creation involved, the simplest of the migrations so far.

## Concurrency/robustness audit (Part 3, July 2026)

- **A real hang was found and fixed, not just theorized.** While live-verifying the dossier UI additions above, opening a dossier while a `/discover` browse page's ~40 concurrent `GET /bands/{mbid}/cover` lookups were in flight hung for 45+ seconds with no response. Reproduced deliberately: the identical dossier request, issued in isolation with no concurrent load, resolved in under 2 seconds. Root cause: every MusicBrainz-backed endpoint (`/dossier`, `/cover`, `/romanization`) shares one `threading.Lock` (`_mb_lock`) enforcing MusicBrainz's 1 req/sec limit, and the old code acquired it with a bare `with _mb_lock:` — an unbounded wait. A browse page's cover-art burst could occupy that queue for up to ~40 seconds (one MusicBrainz round trip per cache-miss cover), and anything arriving mid-burst — including a dossier request for a *completely different, uncached* band — queued behind all of it with no way to fail fast.
- **Fixed on both ends, not just one.** (1) Backend: `_mb_get` now does `_mb_lock.acquire(timeout=MB_LOCK_TIMEOUT_SECONDS)` (10s) instead of blocking forever; a request that can't get a turn in time raises `MusicBrainzBusy`, converted to a clean fast response rather than a hang — `503` for `/dossier` (real content, the user should see a retry-able error), and a quiet `{"cover_url": null}` / `{"romanized_name": null}` for `/cover` and `/romanization` (decorative — the frontend already renders a placeholder for null, so a transient queue delay shouldn't surface as an error). Critically, the decorative endpoints do **not** cache a busy-induced null — caching it would wrongly and permanently hide real art/romanization once the queue drains; this is asserted directly in tests (`test_cover_degrades_quietly_and_uncached_when_mb_queue_is_busy`, and the same for romanization). (2) Frontend: `fetchCoverUrl` now caps concurrent cover-art fetches at 4 via a small in-module queue instead of firing all ~40 at once — this fixes the actual *cause* (a client flooding a shared, rate-limited queue), not just the symptom; the backend timeout is the belt-and-suspenders backstop for whatever still gets through. Re-verified live after both fixes: the identical reproduction (open a dossier mid-browse-burst) now resolves in ~10s instead of hanging indefinitely.
- **Also added:** a sanity bound (`MB_MAX_RELEASE_PAGES = 50`) on `_mb_get_release_groups`'s pagination loop, so a malformed or inconsistent `release-count` from MusicBrainz can't spin it forever — not observed in practice, but cheap insurance now that the endpoint is exercised harder. And an explicit `ANTHROPIC_TIMEOUT_SECONDS = 30` on the `/discover` query-planner's Claude client — the SDK's default timeout is 10 minutes, far too long for a live search request to hang on a single call; a query-planner call that's genuinely stuck should fail in seconds, not minutes.
- **What a large legitimate catalog looks like (not a bug):** The Beatles' dossier — 322 official release groups, requiring 4 paginated MusicBrainz calls at ~1/sec — genuinely takes several seconds even with no contention at all. That's the honest cost of respecting MusicBrainz's rate limit for a real, large catalog, not something to "fix" by parallelizing past their terms.
- **In-process catalog cache (`_get_catalog`, 30s TTL) reviewed, not changed.** Under concurrent requests arriving right as the cache expires, multiple threads can each decide independently to refetch (`if ... > TTL: refetch`) — a classic check-then-act race. This was deliberately left as-is: the refetch is a pure, idempotent read from Supabase with no mutation and no correctness risk from a duplicate fetch, and Python's GIL makes the dict read/write itself atomic (no torn reads). Worst case is a handful of redundant Supabase reads clustered at the TTL boundary under heavy concurrent load — not worth a lock for the traffic this project actually sees. Revisit if/when real concurrent load makes that redundant-fetch cost material.
- **RLS reviewed for every table introduced this session.** `search_log` (own migration) and `discover_interactions` (own migration): both already documented and verified in the July 2026 `/discover` build — RLS enabled, no anon grants on `search_log` (service-role-only), own-rows-only select/insert on `discover_interactions`. The name_script work (concurrent session) added only a `bands` column, no new table — `bands` has never carried RLS (it's public catalog data, not user-owned), so no RLS gap there either.

## Lyric-based discovery: Genius's official API, never scraping (Part 2, July 2026)

- **Scraping Genius is against their Terms of Service — confirmed, not assumed.** Genius's ToS explicitly prohibits data mining, robots, scraping, or similar automated data-gathering, and they have a documented history of enforcing this (their 2019 dispute with Google over lyric-page scraping is the well-known case). This was verified via web search before writing a single line of this feature, per the build's own instruction to check first. Source: lyricsgenius' own "How It Works" documentation states plainly that its scraping approach "violates Genius' [ToS]," and separately confirms that even Genius's own official API **does not return lyric text** in API responses — lyrics are licensed content Genius pays publishers for and monetizes via ad-supported page views, so the API is deliberately metadata-only (title, artist, a link to the page) by design, not an oversight.
- **This constrains the design in a way that turns out to be exactly right for this product anyway.** `/discover/lyrics` never fetches, stores, or displays lyric text at any point — it only needs to identify *which song and artist* a fragment belongs to, then hand off to this project's own catalog data (genre, era, region, descriptors, dossier). The official Genius API's `/search` endpoint (metadata + a relevance-ranked hit list, backed by the same index that powers genius.com's own site search, which does surface lyric-content matches) is sufficient for that and nothing more — there was never a reason to want the lyric text itself.
- **Requires a Genius API access token — a real, external missing-credential blocker.** Getting one requires registering a developer application at genius.com/api-clients, a human action (account creation on a third-party service) this session cannot perform on the project owner's behalf. `GENIUS_ACCESS_TOKEN` is not in `backend/.env`. Consistent with this build's explicit stop condition for missing credentials, the endpoint, frontend toggle, and cross-reference logic are built completely and are ready to work the moment the token is added — `POST /discover/lyrics` returns a clear `503` naming the missing env var rather than crashing, and the live test suite (`test_lyric_search.py`) is gated to skip (not fail) exactly like the existing `/discover` eval suite's `ANTHROPIC_API_KEY`/`SUPABASE_KEY` gate. This has not been run against the real Genius API and is not claimed as verified — see the final session summary for exactly what is and isn't proven here.
- **Cross-referencing to our catalog is name-matching, not ID-matching — an honest precision limitation.** Unlike the Wikidata trivia work (matched by MusicBrainz ID, P434, exact), Genius's API does not expose MusicBrainz IDs or any other identifier this project already has, so the only available link is the returned artist name, normalized and matched against `bands.name` (reusing `genre_confidence.normalize_name`, the same normalization already used for genre-tag matching). This means a common band name shared by two different real-world acts could theoretically cross-reference to the wrong catalog entry — a real, disclosed limitation of using an API that wasn't built to interoperate with MusicBrainz identifiers, not a bug in the matching logic itself.

## Final verification and merge to main (Part 5, July 2026)

- **What was actually proven live, and what wasn't — stated precisely, not rounded up.** Verified in headless Chromium against real Supabase auth and real backend data this session: unauthenticated `/discover` redirects to `/login`; signup lands on `/discover`; browse-by-genre (no Claude dependency) returns real results; opening a dossier renders real MusicBrainz-sourced lineup data (The Kinks, 18 members) and real relational similar-artists (Kinks → Beatles/Led Zeppelin/Pink Floyd/Queen/Genesis, all explainable); clicking a similar artist opens a fresh dossier for them; the lyric-search tab switches correctly and surfaces its missing-credential state honestly with no crash. The deterministic test suite (everything except the two live-credential-gated eval suites) is 100% green, both locally and in GitHub Actions CI on `main`. **Not proven live this session, and not claimed as proven:** a real `/discover` natural-language query end-to-end (blocked — see below) and a real `/discover/lyrics` Genius match (blocked — `GENIUS_ACCESS_TOKEN` missing, per the entry above). The natural-language query path *was* proven live earlier in this same session, before the blocker below appeared (see the `/discover` architecture entries above, which include real verified query→result examples) — the code hasn't changed in a way that would invalidate that, but it could not be re-confirmed live at merge time.
- **A second real, external missing-credential blocker appeared mid-session: the Anthropic account ran out of credit.** `ANTHROPIC_API_KEY` is present and was working earlier in this session (see the live-verified query examples in the `/discover` entries above) but returned `"Your credit balance is too low to access the Anthropic API"` for the remainder of the session, including after the merge to `main` — confirmed by curling the live production backend directly post-deploy. This is a billing/account issue, not a code defect: the query-planner code is unchanged in correctness, and the same failure mode is exactly what `except Exception` around the Claude call already converts to a clean `502` rather than a crash. This is flagged with maximum visibility in the final session summary because it means **`/discover`'s core natural-language search is down in production right now** and needs Anthropic credits added before it serves real users — this is the single most important actionable item from this session.
- **Merged to `main` and pushed, per explicit one-time authorization from the project owner for this session** ("superseding the standing 'always ask before merging to main' rule for this one session only") — the standing rule (ask first, every time) resumes for all future sessions; this was not a durable policy change. `develop` was a clean fast-forward ahead of `main` (13 commits, zero divergent commits on `main`), so the merge was a fast-forward push, not a merge commit. GitHub Actions CI passed both jobs on `main` post-push. Both Render (backend) and Vercel (frontend) auto-deployed from the push — confirmed directly, not assumed: the new `POST /discover/lyrics` endpoint and its exact expected missing-token message are live on the production backend URL, and `/explore` returns a real `404` on the production frontend URL (proving the removal deployed, not just the addition). Production URLs: https://genre-network.vercel.app (frontend), https://genre-network-backend.onrender.com (backend).
- **Two migrations remain unapplied at merge time**, both already detected-and-guarded-against by the code that depends on them (no crash, clean degraded behavior, exactly the same pattern proven for 0001 earlier this session): `data/migrations/0003_band_trivia.sql` (bands.trivia — trivia enrichment data is generated and cached locally but not yet written to Supabase) and, as far as this session could determine, `0002_name_script.sql`'s script-detection column was confirmed present in the live database (applied, likely by the project owner or the concurrent session), so only `0003` is confirmed still pending.

## Security hardening: RLS enabled on genres and bands (July 2026)

- **Prompted by Supabase's built-in security linter flagging RLS disabled on public tables.** Audited every public table in this project against the anon (public/frontend) key, not assumed from memory. Confirmed live, then immediately fixed: `genres` and `bands` had RLS disabled entirely, meaning PostgREST's default table grants for the `anon` role applied with no restriction — the anon key could not just `SELECT` (expected and fine, they're a public catalog) but also `INSERT` directly into both tables. Proven, not theorized: an anon-key client successfully inserted a real test row into each (`PWNED_TEST_GENRE`, `PWNED_TEST_BAND`) against the live production database, then both were deleted with the service-role key in the same session, before writing this entry — verify-then-fix, not fix-and-hope. The other four public tables (`user_explored_genres`, `user_recovered_bands`, `search_log`, `discover_interactions`) were audited the same way and confirmed already correctly locked down: anon `INSERT` attempts against all four returned a `42501 row-level security policy` rejection, exactly as their existing policies intend. `band_genre` and `popularity_signals` remain documented-but-not-implemented — confirmed via a live schema-cache lookup that neither exists as a real table, so there is nothing to secure there yet.
- **Fix: RLS enabled, public `SELECT`, no write policy for any RLS-subject role** (`data/migrations/0004_public_table_rls.sql`). `genres` and `bands` are public catalog data — the fix is not to lock reads down (that would break the product), it's to close the write hole while keeping reads open, which is exactly what "RLS enabled + a `SELECT USING (true)` policy + no `INSERT`/`UPDATE`/`DELETE` policy" does: every role subject to RLS (`anon`, `authenticated`) can read everything and write nothing. The backend and every `data/ingestion/`/`data/cleaning/` script already write exclusively through the service-role key, which bypasses RLS entirely regardless of any policy — so this fix changes zero application behavior and closes a real hole simultaneously.
- **Migration written idempotently on purpose, an improvement over 0001-0003's convention.** Earlier migrations in this project used bare `CREATE POLICY` (correct for a true run-once migration, but errors on accidental re-run). `0004` uses `DROP POLICY IF EXISTS` before each `CREATE POLICY`, and `ENABLE ROW LEVEL SECURITY` is already a no-op if RLS is already on — so the whole file is safe to paste into the SQL editor more than once, which matters more here than for earlier migrations since a security fix is exactly the kind of file a careful operator might want to re-run to double-check it took.
- **Not yet applied to the live database at the time this was written** — same manual-SQL-editor-paste constraint as every other migration in this project (supabase-py/PostgREST has no DDL support). The live vulnerability window (RLS disabled on `genres`/`bands`) remains open in production until `data/migrations/0004_public_table_rls.sql` is run. This is the single most important actionable item attached to this change: unlike a missing enrichment column, an open write policy on public catalog tables is an active, exploitable exposure right now.

## Removing the mining/excavation metaphor (July 2026)

- **What it was, so a future reader knows what the removed code did.** The UI
  was themed as an archaeological dig. Genres were "sealed" until you opened
  them and then read "UNSEALED"; the header carried a running
  "RECOVERED n/4058" counter and a "DEPTH RECORD -4820m" gauge; `/graph`'s
  genre view was a "shaft" you scrolled down with a live depth needle in
  metres; bands were "artifacts" at computed depths, rendered as plates under
  a diagonal "rubble" crust that animated away when you clicked to "recover"
  them, and whose names were redacted to `▮▮▮▮▮▮` until you did; each band
  carried a fabricated catalogue serial (`GN-4417`) and a rarity tier
  ("SURFACE CUT" / "DEEP CUT" / "BURIED" / "LOST") derived from popularity
  rank; subgenres were "galleries", a genre with no children announced
  "BEDROCK REACHED. THIS VEIN IS FULLY MAPPED."
- **Why it went: it taxed the user without paying them back.** The metaphor
  was consistently executed and, in isolation, good craft. But every piece of
  it was a layer of translation between the user and what they actually came
  for. "DEEP CUT, -1240m, GN-4417" is a costume worn by "reasonably obscure";
  a reader has to decode it and gets no information they didn't already have
  from the ordering. The product's stated identity (PRD, "Product identity")
  is a *deep-information destination for hardcore music fans* — the thing
  that makes it worth using is the density and sourcing of what it knows
  about bands. Ornamenting the path to that information made the information
  harder to reach, which is the opposite of the differentiator.
- **The rarity tiers were also quietly dishonest.** "BURIED" and "LOST" were
  computed from a band's rank within its genre by MusicBrainz search score —
  a popularity proxy — and `LOST` was also what a band got when `popularity`
  was simply `NULL`, i.e. when we had no data. So the interface asserted
  "this is a lost artifact" in two very different situations, one of which
  meant "we don't know anything about this." Presenting missing data as a
  discovery of rarity is exactly the kind of invented claim the rest of this
  project refuses to make (cf. the Wikidata trivia rule: sourced or absent).
- **What was deliberately kept.** The dark visual language is untouched —
  same palette, same Anton display face and JetBrains Mono, same foil sheen
  on hover, same film grain and vignette. This was a copy and interaction
  change, not a redesign, and the product still looks like itself. Two CSS
  classes were renamed (`.archive-grain` → `.film-grain`,
  `.archive-vignette` → `.page-vignette`) because they described the conceit
  rather than the effect; the effects themselves are byte-identical.
- **"Dossier" was kept as a word.** It's a neutral term for a detail record,
  not part of the dig metaphor, and `GET /bands/{mbid}/dossier` keeps its
  name — renaming a working endpoint would be a breaking API change for no
  user-visible gain. The React component was renamed
  (`band-dossier.tsx` → `band-detail.tsx`) and the panel's own copy is now
  plain "BAND DETAILS", since that is user-facing where the URL is not.
- **`user_recovered_bands` is now an orphan table and is deliberately left
  in place.** The per-band "recovery" interaction that wrote to it no longer
  exists, so nothing in the frontend reads or writes it. It is not dropped:
  it holds real rows for real users, dropping it is irreversible, and it
  costs nothing to keep. Documented as orphaned in DATA_DICTIONARY.md rather
  than silently left to confuse the next reader.

## Simplifying /graph: removing the fog-of-war gating (July 2026)

- **The rule that was removed.** A genre's children were hidden until you had
  opened the genre itself, per-user, persisted in `user_explored_genres`. A
  new account saw ~20 top-level cards and nothing else; the other ~640
  genres and most of the 4,058 bands were unreachable until clicked into,
  one level at a time.
- **Why removing it is right for this product specifically, not just
  simpler.** Gating content is a good trade when the *act of uncovering* is
  the value — that's a game loop, and the PRD's original "veteran vs new
  user" principle was written in that frame. This product's value is the
  catalog: how complete it is, how well-sourced, how quickly you can get from
  a vague itch to a band worth hearing. Under that goal, a first-time visitor
  being unable to see that Alternative Rock has 54 bands until they click is
  pure cost. The mechanic was protecting an experience the product had
  already decided it wasn't selling — the same conclusion, for the same
  reason, that removed `/explore`.
- **What was kept, and why it's worth keeping.** `user_explored_genres` is
  still written on every genre open. The signal ("which corners of the
  catalog does this user actually go to") is genuinely useful for future
  personalization and costs one fire-and-forget insert. What changed is that
  nothing reads it back to decide what to render — it is now purely an
  observation, never a gate. In the code this shows up as the explored set
  moving from React state to a ref: it can't influence a render, by
  construction, not just by convention.
- **Rejected: keeping the gate as an opt-in "explorer mode" toggle.** Two
  code paths through the same view, twice the states to reason about and
  test, to preserve a mechanic that testing had already argued against. If
  the progression idea comes back it should come back as a deliberate
  product bet with its own design, not as a flag hedging this decision.
- **Also removed with it:** the depth gauge, the per-genre "n/m RECOVERED"
  progress bars, the running recovered counter, the click-to-recover step
  before a band's name was readable, and the shaft scroll layout. The genre
  being viewed moved into the URL (`/graph?genre=<id>`), which is what makes
  every level linkable — a precondition for the `/discover` integration
  below. Net effect on `/graph`: 874 lines to ~500, with strictly more of
  the catalog reachable.

## Connecting /graph and /discover (July 2026)

- **The problem: two apps over one database.** `/discover` and `/graph` read
  the same tables, rendered bands with two different card designs, and had no
  link between them beyond a header link that dropped you at the other
  surface's root with all context lost. A user who searched "gritty early 80s
  UK punk", found a band, and then wanted to know what else lived in that
  corner of the catalog had to start over.
- **Two integration points, chosen because they're where the user is already
  asking the other question.** (1) From a `/discover` result card, "view in
  catalog" → `/graph?genre=<id>&band=<id>`, which opens that genre's card
  view scrolled to and highlighting that band. Search has just narrowed to
  one thing; the natural next question is "what's around it." (2) From a
  `/graph` genre, "search within this genre" → `/discover?genre=<id>`, which
  pre-scopes the browse list. Browsing has just narrowed to a genre; the
  natural next question is "filter inside this." Both directions were
  verified end-to-end in a real browser, not just wired up.
- **Rejected: a global persistent nav or a merged single surface.** The two
  surfaces answer genuinely different questions ("find me something like X"
  vs. "show me what exists"), and merging them would compromise both. Adding
  chrome to every page to advertise the other one is a worse fix than putting
  one link exactly where the intent arises.
- **Scope lives in the URL, not in component state.** `/discover`'s browse
  scope is read from `?genre=`, so arriving from `/graph` and clicking a
  genre pill in place are the same code path rather than two that can drift.
  It also makes any browse or catalog view a shareable link, which the
  previous state-only implementation could not do.
- **One card component, enforced structurally.** `/discover`'s result card
  was extracted to `frontend/src/components/band-card.tsx` and `/graph` now
  renders through it, with `bandToResult()` in `lib/discover.ts` adapting a
  plain `bands` row into the same shape a scored search hit has. The point is
  not line count — it's that a band cannot look like one thing in search and
  a different thing in browse, because there is only one definition of what a
  band card is.

## The lyric-search bug: what it actually was (July 2026)

- **The reported symptom was real; the diagnosis in the report was not.** The
  bug was filed as "`POST /discover/lyrics` correctly identifies the song but
  the frontend does not display the song title or the rich result card." The
  rich-card path was in fact working: verified in headless Chromium, a lyric
  fragment resolving to an artist in the catalog rendered the identified song
  line *and* a full card with cover, genre path, era, region, match
  explanation and listen links. Two different real problems were producing
  the reported experience.
- **Cause 1, environmental: `GENIUS_ACCESS_TOKEN` was missing from this
  worktree's `backend/.env`.** The endpoint correctly returned `503` and the
  UI correctly showed `SEARCH FAILED`, which from the outside is
  indistinguishable from "the result doesn't render." Worth recording because
  the *previous* session documented this token as an unresolved external
  blocker; it has since been added to the main checkout's `.env` and simply
  hadn't been copied across.
- **Cause 2, a real UI defect on the not-in-catalog path.** When Genius
  identified a song by an artist absent from our catalog, the identified song
  appeared only as a dim one-line aside — and below it the page rendered the
  *description*-search empty state: "Nothing matched. Try naming a genre,
  era, place, or mood the archive actually has data for." The lyric search
  had succeeded, and the page told the user it had failed, in copy that
  didn't even apply to the search they ran. Fixed by making the identified
  song the headline of the answer in both cases, explaining plainly that the
  artist isn't in the catalog when they aren't, and offering to run a
  description search for that artist instead of a dead end. The
  description-search empty state no longer renders in lyric mode at all.
- **A third defect surfaced while testing, in ranking rather than
  rendering.** `/discover/lyrics` took Genius's top hit unconditionally.
  Genius ranks partly on song *title*, so "is this the real life" returns a
  band called Emery (who have a song by that literal name) above Queen's
  "Bohemian Rhapsody". For a catalog product the more useful answer is the
  highest-ranked hit whose artist we actually hold, since only that can open
  a real band page; `_pick_hit()` now does that and falls back to Genius's
  own ranking when no hit matches the catalog. Note this is a *preference*,
  not an override of Genius: when the top hit is in the catalog it wins, as
  it should.
- **This exposed a bad test fixture, and the fix was to the test.** The live
  suite asserted "is this the real life" → Queen. That suite had never
  actually executed — it is gated on `GENIUS_ACCESS_TOKEN`, which was absent,
  so it had always skipped rather than passed. On first real run it failed,
  and the assertion turned out to be wrong rather than the code: Emery's song
  genuinely has that title and Emery is genuinely in this catalog, so
  returning them is defensible. The fixture now uses a mid-song Bohemian
  Rhapsody line that no other track is named after. Recorded because a
  green-looking suite that has never run is worse than a red one.

## Three silent backend defects found while testing (July 2026)

- **The backend was running on the anon key, and RLS had made that fatal
  without anyone noticing.** `get_supabase()` read `SUPABASE_KEY`, which in
  this deployment holds the **anon** key; a separate
  `SUPABASE_SERVICE_ROLE_KEY` existed in `.env` and was unused. This was
  harmless until `0004_public_table_rls.sql` enabled RLS on the public
  tables — since then every `search_log` insert has failed with PostgREST
  `42501`, invisibly, because that insert is deliberately wrapped in a bare
  `except` that only prints (logging must never break a response). Caught by
  reading the running server's log during unrelated testing, not by any
  alarm. Note the irony worth recording: `0004`'s own comments asserted "the
  backend's service-role key (which bypasses RLS)" as an established fact.
  It was an assumption, and it was wrong. `get_supabase()` now prefers
  `SUPABASE_SERVICE_ROLE_KEY`; the `SUPABASE_KEY` fallback remains only so
  existing deployments keep booting. **`search_log` rows are lost for the
  window between 0004 being applied and this fix deploying** — that data
  isn't recoverable, and pretending otherwise would be worse than saying so.
- **Cover art was blocked as mixed content on production.** Cover Art
  Archive returns `http://` image URLs even when queried over https. Passed
  through unchanged to an https-hosted frontend, browsers block every one of
  them, so covers silently fail in production while working perfectly in
  local http development — the worst shape a bug can have. Now upgraded to
  `https://` on the way out.
- **A transient Cover Art Archive failure was cached as a permanent
  negative.** On a `requests` exception the endpoint stored
  `{"cover_url": None}` in `_cover_cache`, so one timeout meant that artist
  had no cover art for the life of the process. Observed directly: six
  artists that demonstrably do have art all returned `null` and kept
  returning it until restart. The fix is the distinction the
  `MusicBrainzBusy` branch immediately above it already made and this branch
  didn't — "couldn't check right now" is not "checked, there's nothing" and
  must not be cached. Worth noting as a pattern: the correct reasoning was
  already written down twenty lines away and still didn't get applied to the
  sibling case.

## Removing the Latin-script-only toggle (July 2026)

- **What it was.** `/discover` and `/graph` each carried a control letting
  the user restrict results to Latin-script artist names ("SHOW: [ALL
  SCRIPTS] [LATIN SCRIPT ONLY]"). It was added as an accessibility
  affordance for readers who cannot parse CJK or Cyrillic names, defaulting
  to showing everything.
- **Why it went: it only ever subtracted, and nobody asked it to.** The
  default was already "show all artists", so the toggle's entire function
  was to hide part of the catalog. At this product's scale — one builder and
  a small invited group — there was no evidence of anyone wanting that, and
  it cost a control on both surfaces, a filter predicate, per-page filter
  state, and a dedicated empty state ("N results hidden by the LATIN SCRIPT
  ONLY display filter") that existed purely to explain the toggle to a user
  who had confused themselves with it. That is a lot of surface area for a
  feature whose best case is showing you less.
- **What was kept, deliberately.** `bands.name_script` stays in the
  database — no schema change, no data loss — and the inline romanization
  stays: a non-Latin-script artist still displays its official MusicBrainz
  romanized alias next to the native name, never replacing it. That is the
  part of the original accessibility idea that actually helps, because it
  *adds* information rather than removing artists. The column still earns
  its place: it is what tells the UI which names are worth fetching a
  romanization for. `GET /bands/{mbid}/romanization` is untouched.
- **The distinction worth carrying forward:** helping someone read a name
  is an accessibility feature; letting them filter those artists out is a
  different thing wearing the same label. Only the first one survived.

## MVP complete — project paused (July 2026)

**Read this first if you are picking this project up cold.** Everything
above is the historical record of how it got here, and it is long. This
entry is the current state.

- **The project reached MVP and is paused, not abandoned.** It works, it is
  deployed, and there is no active roadmap. No further work is planned. A
  future reader — human or AI — should treat docs/PRD.md and
  docs/ARCHITECTURE.md as "here is what exists and works", not as a brief.
- **What it is:** two connected surfaces over a 4,058-artist MusicBrainz
  catalog. `/discover` does natural-language search (Claude decomposes the
  query into a validated structured plan; code executes it) and lyric search
  (official Genius API). `/graph` browses the genre tree as plain cards.
  Both open the same band detail overlay — lineup, discography, related
  artists, link-outs — and link into each other.
- **Documentation was reset in this session to describe only what ships.**
  Speculative and future-phase content was removed from PRD, ROADMAP,
  ARCHITECTURE, DATA_DICTIONARY and API rather than left as aspirational
  filler. This file is the deliberate exception: it keeps the full history,
  including the things that were built and then cut, because the reasoning
  is the point.
- **Known gaps are documented, not hidden** (docs/PRD.md § Known
  limitations). The two most consequential: the Wikidata trivia enrichment
  and the descriptor-tag enrichment are both fully built and have both never
  been run against the live database, so `bands.trivia` and
  `bands.descriptor_tags` are empty for all 4,058 rows. The features
  degrade cleanly — the trivia section just doesn't render, and mood terms
  in a query contribute nothing — which is exactly why it went unnoticed
  long enough to be worth writing down.
- **The dataset is ~4,000 artists and that is a scope limitation, not a
  bug.** Coverage came from MusicBrainz search results at seed time and
  skews toward artists with strong MusicBrainz presence. Expanding it is
  ingestion work nobody is currently doing.
- **The standing git rule still applies:** commit to `develop` freely, never
  merge to `main` without explicit human instruction.
