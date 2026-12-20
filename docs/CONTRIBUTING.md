# Contributing

## Setup

Node 24, matching CI. See the [README](../README.md).

## Before pushing

```
cd frontend
npm run lint
npm test
npm run build
python3 -m unittest discover ../data/pipeline/tests
```

`npm test` covers AI search apart from the Claude call. There are no browser tests: sign up, save an artist, reload. If it is still there, proceed.

## Changing genres

Edit `data/pipeline/tree.txt`, run `python3 data/pipeline/run.py`, commit `tree.txt`, `catalog.json` and `last_run.json`. On a fresh clone the first run downloads every artist from MusicBrainz, a bit over an hour. Later runs only fetch what is missing; `--offline` skips the network entirely.

## Adding artists

Append MusicBrainz ids to `data/pipeline/artist_ids.txt` and run the pipeline.

Renaming a genre changes its slug. Saved visit history for the old slug stops showing.

## Branches

Branch from `DEV` and open a pull request into it. `PROD` is production and deploys on push; only `DEV` is merged into it.
