"""Build out the 3-level genre hierarchy (Genre -> Subgenre -> Micro-genre).

Takes the 20 existing top-level seed genres (data/ingestion/musicbrainz.py
SEED_GENRES) as level 1, and for each one asks the AI to generate:
  - 5-8 subgenres (level 2)
  - 3-5 micro-genres per subgenre (level 3)

US-focused: the prompt asks the AI to prefer subgenres/micro-genres with a
distinct US regional or cultural identity, and to flag any that are
inherently global (not particularly tied to the US) so the printed summary
can call them out. That flag is reporting-only for now — it is not persisted
to Supabase, since docs/DATA_DICTIONARY.md doesn't define a column for it.

Requires a parent_genre_id column on genres (self-referencing FK) to store
the hierarchy. supabase-py is a REST client with no DDL support, so if the
column doesn't exist yet, this script prints the ALTER TABLE statement to
run once in the Supabase SQL editor and stops.

Requires backend/.env to define:
    SUPABASE_URL       - project REST URL
    SUPABASE_KEY       - key with insert rights on genres
    ANTHROPIC_API_KEY  - an LLM API key

Usage:
    python data/ingestion/seed_genre_tree.py
"""

import os
import sys
from pathlib import Path

import anthropic
from dotenv import load_dotenv
from pydantic import BaseModel
from supabase import create_client

INGESTION_DIR = Path(__file__).resolve().parent
sys.path.insert(0, str(INGESTION_DIR))

from musicbrainz import SEED_GENRES  # noqa: E402

BACKEND_ENV_PATH = INGESTION_DIR.parent.parent / "backend" / ".env"
load_dotenv(BACKEND_ENV_PATH)

MODEL = "claude-opus-4-8"
MIN_SUBGENRES, MAX_SUBGENRES = 5, 8
MIN_MICRO_GENRES, MAX_MICRO_GENRES = 3, 5

ADD_PARENT_COLUMN_SQL = """
ALTER TABLE genres ADD COLUMN IF NOT EXISTS parent_genre_id uuid REFERENCES genres(id);
"""


class MicroGenre(BaseModel):
    name: str
    is_global: bool


class SubGenre(BaseModel):
    name: str
    is_global: bool
    micro_genres: list[MicroGenre]


class SubgenreTree(BaseModel):
    subgenres: list[SubGenre]


def has_parent_column(client) -> bool:
    try:
        client.table("genres").select("parent_genre_id").limit(1).execute()
    except Exception:
        return False
    return True


def generate_subgenre_tree(client: anthropic.Anthropic, top_genre: str) -> SubgenreTree:
    """Ask the AI for a subgenre + micro-genre tree under one top-level genre."""
    prompt = (
        f'Generate a music subgenre taxonomy for the top-level genre "{top_genre}".\n\n'
        f"Produce between {MIN_SUBGENRES} and {MAX_SUBGENRES} subgenres of "
        f'"{top_genre}". For each subgenre, produce between {MIN_MICRO_GENRES} and '
        f"{MAX_MICRO_GENRES} micro-genres — more specific styles or scenes nested "
        "under that subgenre.\n\n"
        "Focus on the US music scene: prefer subgenres and micro-genres with a "
        "distinct US regional or cultural identity (tied to a specific American "
        "city, scene, or era) over generic international ones. For every "
        "subgenre and micro-genre, set is_global to true if it is inherently a "
        "global/international style not particularly tied to the US (e.g. it "
        "originated elsewhere or is equally prominent worldwide), and false if "
        "it has a distinct US regional or cultural identity.\n\n"
        "Use real, recognized genre names a music fan would know. Do not "
        f'duplicate "{top_genre}" itself as a subgenre, and do not repeat names '
        "across subgenres."
    )
    response = client.messages.parse(
        model=MODEL,
        max_tokens=4096,
        messages=[{"role": "user", "content": prompt}],
        output_format=SubgenreTree,
    )
    return response.parsed_output


def print_tree_summary(tree_by_top_genre: dict[str, SubgenreTree]) -> None:
    print("\n=== Genre Tree Summary ===\n")
    for top_genre, tree in tree_by_top_genre.items():
        print(f"{top_genre}")
        for sub in tree.subgenres:
            flag = "  [global]" if sub.is_global else ""
            print(f"  - {sub.name}{flag}")
            for micro in sub.micro_genres:
                micro_flag = "  [global]" if micro.is_global else ""
                print(f"      - {micro.name}{micro_flag}")
        print()


def fetch_top_level_ids(client) -> dict[str, str]:
    """Look up ids for the existing top-level SEED_GENRES (parent_genre_id is null)."""
    existing = client.table("genres").select("id, name, parent_genre_id").execute().data
    name_to_id = {
        row["name"]: row["id"] for row in existing if row["parent_genre_id"] is None
    }

    missing = [name for name in SEED_GENRES if name not in name_to_id]
    if missing:
        to_insert = [{"name": name} for name in missing]
        inserted = client.table("genres").insert(to_insert).execute().data
        for row in inserted:
            name_to_id[row["name"]] = row["id"]
        print(
            f"Inserted {len(inserted)} missing top-level genre(s): {', '.join(missing)}"
        )

    return name_to_id


def insert_tree(
    client, top_genre_ids: dict[str, str], tree_by_top_genre: dict[str, SubgenreTree]
) -> None:
    """Insert subgenres, then micro-genres, skipping names that already exist."""
    existing_names = {
        row["name"] for row in client.table("genres").select("name").execute().data
    }

    subgenres_inserted = 0
    subgenres_skipped = 0
    subgenre_id_by_name: dict[str, str] = {}

    for top_genre, tree in tree_by_top_genre.items():
        top_genre_id = top_genre_ids[top_genre]
        for sub in tree.subgenres:
            if sub.name in existing_names:
                subgenres_skipped += 1
                continue
            row = (
                client.table("genres")
                .insert({"name": sub.name, "parent_genre_id": top_genre_id})
                .execute()
                .data[0]
            )
            existing_names.add(sub.name)
            subgenre_id_by_name[sub.name] = row["id"]
            subgenres_inserted += 1

    print(
        f"Subgenres: inserted {subgenres_inserted}, skipped {subgenres_skipped} (already existed)."
    )

    micro_inserted = 0
    micro_skipped = 0
    micro_skipped_no_parent = 0

    for tree in tree_by_top_genre.values():
        for sub in tree.subgenres:
            parent_id = subgenre_id_by_name.get(sub.name)
            for micro in sub.micro_genres:
                if micro.name in existing_names:
                    micro_skipped += 1
                    continue
                if parent_id is None:
                    # sub.name already existed before this run and wasn't (re)inserted,
                    # so we don't know its id without an extra lookup — skip.
                    micro_skipped_no_parent += 1
                    continue
                client.table("genres").insert(
                    {"name": micro.name, "parent_genre_id": parent_id}
                ).execute()
                existing_names.add(micro.name)
                micro_inserted += 1

    print(
        f"Micro-genres: inserted {micro_inserted}, skipped {micro_skipped} (already existed), "
        f"skipped {micro_skipped_no_parent} (parent subgenre already existed, id unknown)."
    )


def main() -> None:
    supabase_url = os.environ["SUPABASE_URL"]
    supabase_key = os.environ["SUPABASE_KEY"]
    supabase = create_client(supabase_url, supabase_key)

    if not has_parent_column(supabase):
        print(
            "genres.parent_genre_id column not found. Run this once in the Supabase SQL editor:\n"
        )
        print(ADD_PARENT_COLUMN_SQL)
        print("Then re-run this script.")
        return

    ai_client = anthropic.Anthropic(api_key=os.environ["ANTHROPIC_API_KEY"])

    tree_by_top_genre: dict[str, SubgenreTree] = {}
    for top_genre in SEED_GENRES:
        print(f"Generating subgenre tree for {top_genre}...")
        try:
            tree_by_top_genre[top_genre] = generate_subgenre_tree(ai_client, top_genre)
        except anthropic.APIError as exc:
            print(f"  error generating tree for '{top_genre}': {exc}")

    print_tree_summary(tree_by_top_genre)

    top_genre_ids = fetch_top_level_ids(supabase)
    insert_tree(supabase, top_genre_ids, tree_by_top_genre)


if __name__ == "__main__":
    main()
