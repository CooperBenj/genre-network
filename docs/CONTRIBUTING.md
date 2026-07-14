# Contributing / Local Setup

## Requirements
Node 22+, Python 3.12+, a Supabase project, a an LLM API key.

## Setup
1. `cd frontend && npm install`
2. `cd backend && python3 -m venv .venv && source .venv/bin/activate && pip install -r requirements.txt -r requirements-dev.txt`
3. Copy `backend/.env.example` to `backend/.env` and fill in credentials.

## Running locally
- Backend: `uvicorn main:app --reload` → localhost:8000/health
- Frontend: `npm run dev` → localhost:3000

## Git Workflow
Flow: `feature/your-feature` → `develop` (via PR) → `main` (via PR).

- `main` is production only, protected, never committed to directly.
- `develop` is the integration branch, always the starting point for new work.
- Every new piece of work starts with:
  ```
  git checkout develop
  git pull
  git checkout -b feature/your-feature
  ```
- Open a PR into `develop`; CI must pass before merge.
- This is a solo project: once CI passes, the feature branch PR into `develop` auto-merges without waiting for manual approval.
- `develop` is merged into `main` (via PR) to release to production — this step always requires explicit human instruction. Never auto-merge `develop` into `main`.
- Vercel deploys `develop` as a preview environment, `main` as production.
- Render deploys from `main` only.

This applies to anyone, or any AI tool (including the assistant), contributing to this repo — never commit directly to `main`, and never merge to `main` without the user explicitly asking for it.
