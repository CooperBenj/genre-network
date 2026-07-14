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
That's the only rule that matters: **commit and push to `develop` freely; never merge to `main` without explicit human instruction.**

- `develop` is the working branch — commit and push there directly, any time, no feature-branch/PR ceremony needed for this solo project.
- `main` is production only. Never merge anything into `main` without the user explicitly asking for it — always ask first, every time, no exceptions.
- Vercel deploys `develop` as a preview environment, `main` as production.
- Render deploys from `main` only.

This applies to anyone, or any AI tool (including the assistant), contributing to this repo.
