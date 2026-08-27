from fastapi import FastAPI

from kbo_ai_server.routers import health, qna, summary

app = FastAPI(title="kbo-ai-server")

app.include_router(health.router)
app.include_router(summary.router)
app.include_router(qna.router)
