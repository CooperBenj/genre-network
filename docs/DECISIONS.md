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

**Plain interface.** Cream background, orange to pink accent, system font.

## July 2026, since removed

**3D genre map.** Built, then deleted. Good engineering, awkward way to find a band.

**Excavation theme and locked genres.** Removed. It hid the catalog from people who came to see it.

**Natural-language and lyric search.** A language model turned queries into filters; lyrics went through the Genius API. It worked, and needed a server, paid keys and upkeep. Gone with the server.

**Artist dossiers and cover art.** Fetched live from rate-limited services. Gone with the server.
