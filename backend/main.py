from fastapi import FastAPI

app = FastAPI(title="Genre Network API")


@app.get("/health")
def health_check():
    return {"status": "ok"}
