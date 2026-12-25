# Runbook

How to run, check and fix the data pipeline.

## What runs when

| Job | Trigger | What it does |
|---|---|---|
| `ingest_releases` | GitHub Actions `Pipeline`, daily 09:17 UTC | Incremental search for new releases by catalog artists, then reconcile a rotating set of artists within a request budget |
| `load_artists` | By hand, after `run.py` downloads artists | Lands raw artist files in `raw.mb_artist` |
| `run.py` | By hand | Builds `catalog.json` from raw artist files |

The database connection string is the `SUPABASE_DB_URL` secret in GitHub, and the same line in `frontend/.env.local` locally. Never commit it.

## Is it healthy?

```sql
-- Last 10 runs
select run_id, job, status, started_at, finished_at - started_at as took, metrics, left(error, 200)
from ops.pipeline_runs order by run_id desc limit 10;

-- Failed checks
select r.run_id, r.started_at, c.check_name, c.detail
from ops.check_results c join ops.pipeline_runs r using (run_id)
where not c.passed order by r.run_id desc;

-- Freshness: the incremental watermark should be today or yesterday
select * from ops.watermarks;

-- Backfill progress: artists whose full release list has never been read
select count(*) from (select distinct artist_id from raw.mb_artist) a
where not exists (select 1 from ops.artist_checks c where c.artist_id = a.artist_id);
```

## Public health log

Every run, good or bad, adds an automated commit to the `gh-pages` branch: a status page, `runs.csv` and one report a day. It is written by `publish_report.py` and holds only counts, statuses and check names. Errors stay in `ops.pipeline_runs`.

- **A day is missing:** GitHub dropped or delayed the schedule, or the `publish` job failed. Check Actions, then run Pipeline by hand.
- **Marked stale:** no complete load for over two days. See "When it fails".
- **A run named `github-...`:** it failed before it could write to the database. Open that run in Actions.

## Site deploys

Vercel deploys the site on push: `PROD` to the live URL, other branches to previews (`gh-pages` is skipped). GitHub shows a `Vercel` status on each commit it builds.

**No `Vercel` status on a new commit:** Vercel is not listening to this repository. In the Vercel project, check Settings → Git (connected repository) and Settings → Environments → Production (branch `PROD`). Changing either does not deploy by itself; the next push does.

## Run by hand

GitHub: Actions → Pipeline → Run workflow, choose mode and budget.

Locally:

```
python3 -m venv .venv && .venv/bin/pip install -r data/pipeline/requirements.txt
.venv/bin/python data/pipeline/migrate.py
.venv/bin/python data/pipeline/ingest_releases.py --mode incremental
.venv/bin/python data/pipeline/ingest_releases.py --mode reconcile --budget 3000
```

Everything is safe to rerun. Raw tables only gain a row when content changed, and the watermark only moves after a successful incremental run.

## When it fails

| Symptom | Likely cause | Do |
|---|---|---|
| Check `search loaded every batch` failed | MusicBrainz stayed busy for over five minutes on some batches, twice, or the 90-minute limit was reached | Nothing. Everything else was saved, and the next run covers the same window because the watermark did not move. If it repeats for days, check musicbrainz.org status. |
| `reconcile_stopped` in the metrics | Reconcile hit a busy spell or the time limit | Nothing. The next run carries on from there. |
| `400 Bad Request` | A query MusicBrainz rejects, often a search over 500 results | Read the error in `ops.pipeline_runs`. The search splits large batches; a single artist over 500 releases in the window is reported as an incomplete batch instead. |
| Check `search returned results` failed | Zero releases for 4,000 artists means the query or the source broke | Run one search by hand and compare with the code. |
| Check `search read every page` failed | An artist with over 500 releases in the window | Reconcile reads that artist in full; no action unless it repeats. |
| Connection errors | Wrong or rotated database password | Reset it in Supabase (Connect → Reset database password), then update the GitHub secret and `.env.local`. |
| Run stuck `running` | The process was killed (timeout, cancelled job) | Safe to ignore; the next run marks it failed once it is three hours old. |

## Backfill

A new database has no release history. Reconcile fills it a budget at a time, least recently checked artists first. To finish sooner, run reconcile by hand with a bigger budget; it stops cleanly at the budget and keeps its progress.

## Change the warehouse

Add a numbered file in `data/warehouse/migrations/`. Never edit an applied one. `migrate.py` applies new files in order, each in one transaction, and the scheduled workflow runs it before every load.
