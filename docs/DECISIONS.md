# Decisions

What was chosen, and what it replaced.

## December 2026

**Scope cut to browse, save, track.** The July build did more and, by December, did not run. The database had stopped responding and the backend returned errors.

**Static catalog.** The data changes rarely. Serving it from a database added a failure point and bought nothing.

**No application server.** The old backend took about 38 seconds to wake. The browser now talks to Supabase, and everything else is rendered by Next.js.

**New genre tree, 357 entries.** The old 661 lived only in the database, partly model generated. The new one is a text file that can be read and argued with.

**Browsing needs no account.** Asking for signup before showing anything is a good way to show nothing.

**Email confirmation off.** The built-in mail service is heavily rate limited. The cost is unverified addresses.

**Latin-script names only.** An English-language interface for an English-reading audience. This reverses July.

**AI search back, without a server.** One Next.js route asks the AI for a plan constrained to the catalog's own vocabulary, then plain code runs it. The AI never picks the artists, so it cannot invent one. Signed in only, 20 a day, so a public link cannot run up the bill.

**AI search on the cheapest model, with a free backup.** A smaller model instead of a larger one: turning a sentence into a plan is a small job. Keyword matching takes over when the key is missing or out of credit, so search never looks broken.

**Catalog build became a pipeline.** Extract, transform, quality gates, load, with a quarantine and a run report. The old single script read a cache nothing could rebuild. The first run of the gates caught a wrong rule (a year floor of 1800 that failed Bach); the rule was fixed, not the data.

**July code deleted.** `backend/` and the old `data/` scripts are in git history before December 14, 2026.

**Plain interface.** Cream background, orange to pink accent, system font.

## July 2026, since removed

**3D genre map.** Built, then deleted. Good engineering, awkward way to find a band.

**Excavation theme and locked genres.** Removed. It hid the catalog from people who came to see it.

**Lyric search.** Went through the Genius API. It worked, and needed a server, paid keys and upkeep. Gone with the server. Natural-language search came back in December in a smaller form.

**Artist dossiers and cover art.** Fetched live from rate-limited services. Gone with the server.
