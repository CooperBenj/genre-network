"""Tell GitHub Actions to hide every part of the database address in its logs.

GitHub masks the whole SUPABASE_DB_URL secret, but an error message can name
the host or user on its own, and logs of a public repository are public.
"""

from urllib.parse import unquote, urlsplit

from db import database_url


def parts(url: str) -> set[str]:
    split = urlsplit(url)
    user = unquote(split.username or "")
    found = {split.hostname, split.password, unquote(split.password or "")}
    if "." in user:  # "postgres.<project>"; plain "postgres" is not worth hiding
        found |= {user, user.split(".", 1)[1]}
    return {p for p in found if p}


if __name__ == "__main__":
    for part in sorted(parts(database_url())):
        print(f"::add-mask::{part}")
