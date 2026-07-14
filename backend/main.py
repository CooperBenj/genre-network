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


@app.get("/health")
def health_check():
    return {"status": "ok"}


@app.get("/genres")
def get_genres():
    supabase = get_supabase()
    response = supabase.table("genres").select("*").execute()
    return response.data


@app.get("/bands")
def get_bands():
    supabase = get_supabase()
    response = supabase.table("bands").select("*").execute()
    return response.data
