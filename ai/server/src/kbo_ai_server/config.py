from pydantic_settings import BaseSettings, SettingsConfigDict

GMS_OPENAI_BASE_URL = "https://gms.ssafy.io/gmsapi/api.openai.com/v1"


class Settings(BaseSettings):
    model_config = SettingsConfigDict(env_file=".env", extra="ignore")

    kbo_scraper_base_url: str = "http://localhost:8080"
    gms_api_key: str | None = None
    gms_model: str = "gpt-4.1-mini"


settings = Settings()
