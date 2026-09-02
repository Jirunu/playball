from pathlib import Path

from pydantic_settings import BaseSettings, SettingsConfigDict

BASE_DIR = Path(__file__).resolve().parent
DATASET_DIR = BASE_DIR.parent / "dataset"


class Settings(BaseSettings):
    # ai/ 폴더 전체가 ai/.env 하나를 공유한다 (ai/CLAUDE.md 참고)
    model_config = SettingsConfigDict(env_file=BASE_DIR.parent / ".env", extra="ignore")

    # 답변 생성(LLM)에만 사용 — 임베딩은 로컬 KURE-v1 (embeddings.py, ADR-0002 참고)
    gms_api_key: str | None = None
    gms_base_url: str = "https://gms.ssafy.io/gmsapi/api.openai.com/v1"
    gms_chat_model: str = "gpt-4.1-mini"

    # 벡터 스토어 (pgvector). 기본값은 ai/docker-compose.yml의 로컬 컨테이너를 가리킨다 —
    # 값을 안 채워도 그대로 붙는다. 운영 환경 위치가 정해지면 ai/.env의 PGVECTOR_URL로 교체.
    pgvector_url: str = "postgresql://ai:ai@localhost:5444/kbo_chatbot"


settings = Settings()
