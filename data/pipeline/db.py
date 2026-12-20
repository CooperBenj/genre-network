"""Warehouse connection and run tracking.

The connection string comes from SUPABASE_DB_URL (GitHub Actions secret), or
from that line in frontend/.env.local when run on a laptop. It is never printed.
"""

import hashlib
import json
import os
import traceback
from contextlib import contextmanager
from pathlib import Path

import psycopg
from psycopg.types.json import Jsonb

ROOT = Path(__file__).resolve().parents[2]


def database_url() -> str:
    url = os.environ.get("SUPABASE_DB_URL", "").strip()
    env_file = ROOT / "frontend" / ".env.local"
    if not url and env_file.exists():
        for line in env_file.read_text().splitlines():
            if line.startswith("SUPABASE_DB_URL="):
                url = line.split("=", 1)[1].strip().strip('"')
    if not url:
        raise SystemExit("SUPABASE_DB_URL is not set (env var or frontend/.env.local)")
    return url


def connect() -> psycopg.Connection:
    try:
        return psycopg.connect(database_url(), connect_timeout=20, application_name="genre-network-pipeline")
    except psycopg.OperationalError:
        # The original message names the host and user, and CI logs are public.
        raise ConnectionError("could not connect to the warehouse (details hidden)") from None


@contextmanager
def tracked_run(conn: psycopg.Connection, job: str, params: dict):
    """Log a run in ops.pipeline_runs. Yields a dict to fill with metrics.

    The run row is committed straight away, so a crash still leaves a trace.
    On an exception the run is marked failed with the traceback, then re-raised.
    A killed process cannot do that, so the next run closes what it left behind.
    """
    conn.execute(
        "update ops.pipeline_runs set status = 'failed', finished_at = now(), error = 'killed before finishing'"
        " where job = %s and status = 'running' and started_at < now() - interval '3 hours'",
        (job,),
    )
    run_id = conn.execute(
        "insert into ops.pipeline_runs (job, params) values (%s, %s) returning run_id", (job, Jsonb(params))
    ).fetchone()[0]
    conn.commit()
    metrics: dict = {"run_id": run_id}
    try:
        yield metrics
    except BaseException as error:
        conn.rollback()
        conn.execute(
            "update ops.pipeline_runs set status = 'failed', finished_at = now(), metrics = %s, error = %s where run_id = %s",
            (Jsonb(metrics), "".join(traceback.format_exception(error))[-4000:], run_id),
        )
        conn.commit()
        raise
    conn.execute(
        "update ops.pipeline_runs set status = 'succeeded', finished_at = now(), metrics = %s where run_id = %s",
        (Jsonb(metrics), run_id),
    )
    conn.commit()


def record_check(conn: psycopg.Connection, run_id: int, name: str, passed: bool, detail: str = "") -> bool:
    conn.execute(
        "insert into ops.check_results (run_id, check_name, passed, detail) values (%s, %s, %s, %s)"
        " on conflict (run_id, check_name) do update set passed = excluded.passed, detail = excluded.detail",
        (run_id, name, passed, detail),
    )
    return passed


def payload_hash(payload: dict) -> str:
    return hashlib.sha256(json.dumps(payload, sort_keys=True, ensure_ascii=False).encode()).hexdigest()
