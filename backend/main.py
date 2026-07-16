import os

from dotenv import load_dotenv
from fastapi import FastAPI
from fastapi.middleware.cors import CORSMiddleware
from supabase import Client, create_client

load_dotenv()

app = FastAPI(title="Genre Network API")

app.add_middleware(
    CORSMiddleware,
    allow_origins=[
        "http://localhost:3000",
        "http://127.0.0.1:3000",
        "https://genre-network.vercel.app",
    ],
    allow_methods=["GET"],
    allow_headers=["*"],
)


def get_supabase() -> Client:
    return create_client(os.environ["SUPABASE_URL"], os.environ["SUPABASE_KEY"])


PAGE_SIZE = 1000


def fetch_all(supabase: Client, table: str) -> list[dict]:
    """Fetch every row from `table`, paging past PostgREST's default row cap."""
    rows: list[dict] = []
    start = 0
    while True:
        end = start + PAGE_SIZE - 1
        page = supabase.table(table).select("*").range(start, end).execute().data
        rows.extend(page)
        if len(page) < PAGE_SIZE:
            break
        start += PAGE_SIZE
    return rows


@app.get("/health")
def health_check():
    return {"status": "ok"}


@app.get("/genres")
def get_genres():
    supabase = get_supabase()
    return fetch_all(supabase, "genres")


@app.get("/bands")
def get_bands():
    supabase = get_supabase()
    return fetch_all(supabase, "bands")
