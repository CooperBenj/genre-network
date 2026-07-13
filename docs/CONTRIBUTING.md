# Contributing / Local Setup

## Requirements
Node 22+, Python 3.12+, a Supabase project, a Claude API key.

## Setup
1. `cd frontend && npm install`
2. `cd backend && python3 -m venv .venv && source .venv/bin/activate && pip install -r requirements.txt -r requirements-dev.txt`
3. Copy `backend/.env.example` to `backend/.env` and fill in credentials.

## Running locally
- Backend: `uvicorn main:app --reload` → localhost:8000/health
- Frontend: `npm run dev` → localhost:3000

## Workflow
Branch from `develop`, open a PR, CI must pass before merge. `main` is production.
