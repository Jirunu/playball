from pathlib import Path

from pydantic_settings import BaseSettings, SettingsConfigDict

BASE_DIR = Path(__file__).resolve().parent
DATASET_DIR = BASE_DIR.parent / "dataset"
VECTOR_DB_DIR = BASE_DIR / ".lancedb"


class Settings(BaseSettings):
    # ai/ 폴더 전체가 ai/.env 하나를 공유한다 (ai/CLAUDE.md 참고)
    model_config = SettingsConfigDict(env_file=BASE_DIR.parent / ".env", extra="ignore")

    # 답변 생성(LLM)에만 사용 — 임베딩은 로컬 KURE-v1 (embeddings.py, ADR-0002 참고)
    gms_api_key: str | None = None
    gms_base_url: str = "https://gms.ssafy.io/gmsapi/api.openai.com/v1"
    gms_chat_model: str = "gpt-4.1-mini"


settings = Settings()
