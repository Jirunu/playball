from pathlib import Path

from pydantic_settings import BaseSettings, SettingsConfigDict

GMS_OPENAI_BASE_URL = "https://gms.ssafy.io/gmsapi/api.openai.com/v1"

# ai/ 폴더 전체가 ai/.env 하나를 공유한다 (ai/CLAUDE.md 참고)
_AI_ENV_FILE = Path(__file__).resolve().parents[3] / ".env"


class Settings(BaseSettings):
    model_config = SettingsConfigDict(env_file=_AI_ENV_FILE, extra="ignore")

    # kbo-scraper는 Kotlin/Spring Boot 앱이었으나 삭제되고 Python schedule_server.py로
    # 대체됨(포트도 8080 -> 8020으로 바뀜). 아직 이 값을 실제로 쓰는 코드는 없음(죽은 설정값).
    kbo_scraper_base_url: str = "http://localhost:8020"
    kbo_chatbot_base_url: str = "http://localhost:8010"
    gms_api_key: str | None = None
    gms_model: str = "gpt-4.1-mini"
    naver_news_client_id: str | None = None
    naver_news_client_secret: str | None = None


settings = Settings()
