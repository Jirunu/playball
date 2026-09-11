from pathlib import Path

from fastapi import FastAPI
from fastapi.middleware.cors import CORSMiddleware
from fastapi.staticfiles import StaticFiles

from kbo_ai_server.routers import health, pregame, qna, recap, schedule, summary

app = FastAPI(title="kbo-ai-server")
app.add_middleware(
    CORSMiddleware,
    allow_origins=["*"],
    allow_methods=["*"],
    allow_headers=["*"],
)

app.include_router(health.router)
app.include_router(summary.router)
app.include_router(qna.router)
app.include_router(pregame.router)
app.include_router(schedule.router)
app.include_router(recap.router)

_STATIC_DIR = Path(__file__).resolve().parents[2] / "static"
if _STATIC_DIR.exists():
    app.mount("/", StaticFiles(directory=str(_STATIC_DIR), html=True), name="static")
