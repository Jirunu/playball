from pydantic_settings import BaseSettings, SettingsConfigDict


class Settings(BaseSettings):
    model_config = SettingsConfigDict(env_file=".env", extra="ignore")

    kbo_scraper_base_url: str = "http://localhost:8080"
    llm_api_key: str | None = None


settings = Settings()
