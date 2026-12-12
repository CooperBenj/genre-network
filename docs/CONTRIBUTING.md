# Contributing

## Setup

Node 24, matching CI. See the [README](../README.md).

## Before pushing

```
cd frontend
npm run lint
npm run build
```

There are no automated tests for the site. Sign up, save an artist, reload. If it is still there, proceed.

## Changing genres

Edit `data/catalog/tree.txt`, run `python3 data/catalog/build_catalog.py`, commit both files. This needs the local MusicBrainz cache, which a fresh clone does not have.

Renaming a genre changes its slug. Saved visit history for the old slug stops showing.

## Branches

Work on `develop`. `main` is production and deploys on push.
