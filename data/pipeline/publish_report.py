"""Write the public pipeline health log.

    python3 data/pipeline/publish_report.py --out DIR --ingest-result success

Reads run history from the ops tables and writes into DIR:
  runs.csv                one row per run
  reports/YYYY-MM-DD.md   that day's runs and checks
  README.md               status page: last 30 days, success rate, freshness

The output is public. Only the columns in FIELDS, check names and dates are
written; error text stays in the database. The log also works when the
database does not: the run is then recorded from GitHub's result alone.
"""

import argparse
import csv
from datetime import date, datetime, timedelta, timezone
from pathlib import Path

import psycopg

from db import connect

JOB = "ingest_releases"
METRICS = ["requests", "retries", "batches_done", "releases_in_window", "artists_checked", "new_releases", "changed_releases"]
FIELDS = ["run", "date", "status", "minutes", *METRICS, "checks_passed", "checks_failed", "loaded_through"]
STALE_DAYS = 2
PAGE_DAYS = 30
LONGEST_RUN = 120  # minutes; GitHub kills the job then


def number(value) -> int:
    return int(value) if isinstance(value, (int, float)) else 0


def run_row(run_id, started, finished, status, metrics, passed, failed) -> dict:
    """One public row. A run still marked running here was killed: ingestion is over when this runs."""
    metrics = metrics or {}
    minutes = round((finished - started).total_seconds() / 60) if finished else ""
    if minutes != "" and minutes > LONGEST_RUN:
        minutes = ""  # killed, then closed by a later run: the real length is unknown
    totals = {name: number(metrics.get(name)) for name in METRICS}
    totals["new_releases"] = number(metrics.get("incremental_new")) + number(metrics.get("reconcile_new"))
    totals["changed_releases"] = number(metrics.get("incremental_changed")) + number(metrics.get("reconcile_changed"))
    return {
        "run": str(run_id),
        "date": started.astimezone(timezone.utc).date().isoformat(),
        "status": "succeeded" if status == "succeeded" else "failed",
        "minutes": minutes,
        **totals,
        "checks_passed": passed,
        "checks_failed": failed,
        "loaded_through": "",
    }


def collect(conn) -> tuple[list[dict], dict[str, list[tuple[str, bool]]], date | None, datetime | None]:
    """Rows, checks by run, the watermark, and when the latest run started."""
    checks: dict[str, list[tuple[str, bool]]] = {}
    for run_id, name, passed in conn.execute(
        "select c.run_id, c.check_name, c.passed from ops.check_results c"
        " join ops.pipeline_runs r using (run_id) where r.job = %s order by c.run_id, c.check_name",
        (JOB,),
    ):
        checks.setdefault(str(run_id), []).append((name, passed))
    runs = conn.execute(
        "select run_id, started_at, finished_at, status, metrics from ops.pipeline_runs where job = %s order by run_id", (JOB,)
    ).fetchall()
    rows = []
    for run_id, started, finished, status, metrics in runs:
        results = [passed for _, passed in checks.get(str(run_id), [])]
        rows.append(run_row(run_id, started, finished, status, metrics, sum(results), len(results) - sum(results)))
    mark = conn.execute("select value from ops.watermarks where job = %s", (JOB,)).fetchone()
    return rows, checks, mark[0] if mark else None, runs[-1][1] if runs else None


def github_row(github_run: str, today: date, ingest_result: str) -> dict:
    """For runs that never reached the database."""
    row = {field: "" for field in FIELDS}
    status = "succeeded" if ingest_result == "success" else "failed"
    return {**row, "run": f"github-{github_run}", "date": today.isoformat(), "status": status}


def merge(old: list[dict], new: list[dict]) -> list[dict]:
    """New rows replace old ones with the same run, so publishing twice adds nothing."""
    rows = {row["run"]: {field: row.get(field, "") for field in FIELDS} for row in old}
    for row in new:
        kept = rows.get(row["run"], {}).get("loaded_through", "")
        rows[row["run"]] = {**row, "loaded_through": row["loaded_through"] or kept}
    return sorted(rows.values(), key=lambda r: (r["date"], r["run"].startswith("github-"), r["run"].zfill(12)))


def table(rows: list[dict]) -> str:
    lines = ["| Date | Run | Status | Minutes | New releases | Changed | Requests | Retries | Checks |", "|---|---|---|---|---|---|---|---|---|"]
    for r in rows:
        checks = f"{r['checks_passed']} passed, {r['checks_failed']} failed" if r["checks_passed"] != "" else ""
        cells = [r["date"], r["run"], r["status"], r["minutes"], r["new_releases"], r["changed_releases"], r["requests"], r["retries"], checks]
        lines.append("| " + " | ".join(str(c) for c in cells) + " |")
    return "\n".join(lines)


def status_page(rows: list[dict], watermark: date | None, database_ok: bool, today: date) -> str:
    since = (today - timedelta(days=PAGE_DAYS - 1)).isoformat()
    recent = [r for r in rows if r["date"] >= since]
    good = sum(r["status"] == "succeeded" for r in recent)
    if not database_ok:
        fresh = "unknown, the database could not be reached"
    elif watermark is None:
        fresh = "no complete load yet"
    else:
        age = (today - watermark).days
        fresh = f"{watermark.isoformat()}, {'**stale**' if age > STALE_DAYS else 'up to date'}"
    return f"""# Genre Network pipeline health

Written automatically by the daily release pipeline after every run, good or bad.

- **Latest run:** {f"{recent[-1]['date']}, {recent[-1]['status']}" if recent else "none in the last 30 days"}
- **Releases loaded through:** {fresh}
- **Last {PAGE_DAYS} days:** {good} of {len(recent)} runs succeeded

{table(recent[::-1])}

All runs: [runs.csv](runs.csv). Details by day: [reports](reports).
"""


def day_report(day: str, rows: list[dict], checks: dict[str, list[tuple[str, bool]]]) -> str:
    todays = [r for r in rows if r["date"] == day]
    parts = [f"# Pipeline runs on {day}", "", table(todays)]
    for r in todays:
        if checks.get(r["run"]):
            parts += ["", f"## Checks for run {r['run']}", ""]
            parts += [f"- {'passed' if passed else '**failed**'}: {name}" for name, passed in checks[r["run"]]]
    return "\n".join(parts) + "\n"


def publish(out: Path, today: date, now: datetime, ingest_result: str, github_run: str, open_db=connect) -> str:
    """Write the log and return the latest run's status."""
    log = out / "runs.csv"
    old = list(csv.DictReader(log.read_text().splitlines())) if log.exists() else []
    try:
        with open_db() as conn:
            rows, checks, watermark, last_started = collect(conn)
        database_ok = True
    except (psycopg.Error, ConnectionError):
        rows, checks, watermark, last_started, database_ok = [], {}, None, None, False
    # A job that failed before it could log itself (setup, migrations, no database) leaves no row.
    if not database_ok or last_started is None or now - last_started > timedelta(hours=4):
        rows.append(github_row(github_run, today, ingest_result))
    elif watermark:
        rows[-1]["loaded_through"] = watermark.isoformat()
    merged = merge(old, rows)

    (out / "reports").mkdir(parents=True, exist_ok=True)
    with log.open("w", newline="") as f:
        writer = csv.DictWriter(f, FIELDS, lineterminator="\n")
        writer.writeheader()
        writer.writerows(merged)
    for day in {r["date"] for r in rows}:
        (out / "reports" / f"{day}.md").write_text(day_report(day, merged, checks))
    (out / "README.md").write_text(status_page(merged, watermark, database_ok, today))
    return rows[-1]["status"]


def main() -> None:
    parser = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    parser.add_argument("--out", type=Path, required=True)
    parser.add_argument("--ingest-result", default="success", help="GitHub's result for the ingest job")
    parser.add_argument("--github-run", default="local")
    args = parser.parse_args()
    now = datetime.now(timezone.utc)
    print(publish(args.out, now.date(), now, args.ingest_result, args.github_run))


if __name__ == "__main__":
    main()
