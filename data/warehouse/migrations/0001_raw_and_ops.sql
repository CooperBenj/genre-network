-- Warehouse layers, applied by data/pipeline/migrate.py.
--
--   raw  what the sources sent, untouched, append-only. A row is added only
--        when the payload changed, so reruns are free and history is kept.
--   ops  how the pipeline is doing: runs, watermarks, rotation state, checks.
--
-- Neither schema is exposed through the Supabase API. Row level security is on
-- with no policies as a second lock; the pipeline connects as the owner.

create schema if not exists raw;
create schema if not exists ops;
revoke all on schema raw, ops from anon, authenticated;

-- Every pipeline run, success or failure.
create table if not exists ops.pipeline_runs (
  run_id bigint generated always as identity primary key,
  job text not null,
  started_at timestamptz not null default now(),
  finished_at timestamptz,
  status text not null default 'running' check (status in ('running', 'succeeded', 'failed')),
  params jsonb not null default '{}',
  metrics jsonb not null default '{}',
  error text
);
create index if not exists pipeline_runs_job_started on ops.pipeline_runs (job, started_at desc);

-- Where each incremental job got to. Only moved after a successful run.
create table if not exists ops.watermarks (
  job text primary key,
  value date not null,
  run_id bigint references ops.pipeline_runs (run_id),
  updated_at timestamptz not null default now()
);

-- Quality checks recorded by each run.
create table if not exists ops.check_results (
  run_id bigint not null references ops.pipeline_runs (run_id),
  check_name text not null,
  passed boolean not null,
  detail text,
  checked_at timestamptz not null default now(),
  primary key (run_id, check_name)
);

-- Reconciliation rotation: when each artist's full release list was last read.
create table if not exists ops.artist_checks (
  artist_id text primary key,
  last_checked_at timestamptz not null,
  release_groups int not null,
  run_id bigint references ops.pipeline_runs (run_id)
);

-- MusicBrainz artist records (the catalog's input).
create table if not exists raw.mb_artist (
  artist_id text not null,
  payload_hash text not null,
  payload jsonb not null,
  run_id bigint references ops.pipeline_runs (run_id),
  loaded_at timestamptz not null default now(),
  primary key (artist_id, payload_hash)
);

-- MusicBrainz release groups (albums, EPs, singles) by catalog artists.
create table if not exists raw.mb_release_group (
  release_group_id text not null,
  payload_hash text not null,
  payload jsonb not null,
  source text not null check (source in ('search', 'browse')),
  run_id bigint references ops.pipeline_runs (run_id),
  loaded_at timestamptz not null default now(),
  primary key (release_group_id, payload_hash)
);
create index if not exists mb_release_group_loaded on raw.mb_release_group (loaded_at desc);

alter table ops.pipeline_runs enable row level security;
alter table ops.watermarks enable row level security;
alter table ops.check_results enable row level security;
alter table ops.artist_checks enable row level security;
alter table raw.mb_artist enable row level security;
alter table raw.mb_release_group enable row level security;
