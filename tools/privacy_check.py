"""Fail if personal details or keys are about to be published.

    python3 tools/privacy_check.py              # files and every commit
    python3 tools/privacy_check.py --no-merges  # skip merge commits (pull request checks)

Checks tracked files for email addresses, home folders and keys, and commits
for author or committer emails that are not GitHub noreply addresses. It names
the place, never the value, because CI logs are public too.
"""

import re
import subprocess
import sys

PATTERNS = {
    "email address": re.compile(r"\b[\w.+-]+@[\w-]+(?:\.[\w-]+)*\.[A-Za-z]{2,}\b"),
    "home folder": re.compile(r"/(?:home|Users)/(?!runner\b)\w+"),
    "Anthropic key": re.compile(r"sk-ant-[\w-]{20,}"),
    "Supabase secret key": re.compile(r"sb_secret_\w{10,}"),
    "GitHub token": re.compile(r"gh[pousr]_\w{20,}|github_pat_\w{20,}"),
    "JWT": re.compile(r"eyJ[\w-]{15,}\.eyJ[\w-]{15,}"),
    "database URL with password": re.compile(r"postgres(?:ql)?://[^:\s]+:[^@\s]+@"),
    "private key": re.compile(r"BEGIN [A-Z ]*PRIVATE KEY"),
}
ALLOWED_EMAIL = re.compile(r"(?:^|@)(?:[\w-]+\.)*noreply\.github\.com$|^noreply@(?:github|anthropic)\.com$")


def problems_in(text: str) -> list[tuple[int, str]]:
    found = []
    for number, line in enumerate(text.splitlines(), 1):
        for kind, pattern in PATTERNS.items():
            hits = pattern.findall(line)
            if kind == "email address":
                hits = [h for h in hits if not ALLOWED_EMAIL.search(h)]
            if hits:
                found.append((number, kind))
    return found


def git(*args: str) -> str:
    return subprocess.run(["git", *args], check=True, capture_output=True, text=True, errors="replace").stdout


def main() -> int:
    problems = []
    for path in git("ls-files", "-z").split("\0"):
        if path and not path.endswith("package-lock.json"):
            with open(path, encoding="utf-8", errors="replace") as f:
                problems += [f"{path}:{line}: {kind}" for line, kind in problems_in(f.read())]
    for line in git("log", "--format=%h %ae %ce", *sys.argv[1:]).splitlines():
        commit, *emails = line.split(" ")
        if not all(ALLOWED_EMAIL.search(e) for e in emails):
            problems.append(f"commit {commit}: personal email address")
    print("\n".join(problems) or "Nothing personal found.")
    return 1 if problems else 0


if __name__ == "__main__":
    sys.exit(main())
