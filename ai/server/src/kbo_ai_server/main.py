from fastapi import FastAPI

from kbo_ai_server.routers import health

app = FastAPI(title="kbo-ai-server")

app.include_router(health.router)
