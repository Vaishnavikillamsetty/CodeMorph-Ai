import secrets
from typing import List, Optional

from pydantic import field_validator
from pydantic_settings import BaseSettings, SettingsConfigDict


class Settings(BaseSettings):
    """Every value can be set as an environment variable or in backend/.env."""

    model_config = SettingsConfigDict(env_file=".env", case_sensitive=True, extra="ignore")

    PROJECT_NAME: str = "CodeMorph"
    VERSION: str = "2.0.0"
    API_V1_STR: str = "/api/v1"
    ENVIRONMENT: str = "development"

    # Signs the logins. Without it a random key is used, so a restart signs everyone out.
    SECRET_KEY: str = ""
    ACCESS_TOKEN_EXPIRE_MINUTES: int = 60 * 24

    # The admin account is created on first start, and only when both are set.
    ADMIN_EMAIL: Optional[str] = None
    ADMIN_PASSWORD: Optional[str] = None

    DATABASE_URL: str = "postgresql+psycopg2://postgres:postgres@localhost:5432/codemorph"

    # Websites that may call this API, as a JSON list.
    BACKEND_CORS_ORIGINS: List[str] = ["http://localhost:5173", "http://127.0.0.1:5173", "https://vaishnavikillamsetty.github.io"]

    OPENAI_API_KEY: Optional[str] = None
    OPENAI_MODEL: str = "gpt-4o"

    FREE_TIER_CONVERSION_LIMIT: int = 5
    # Stops the AI bill from growing when many people sign up at once.
    AI_DAILY_LIMIT: int = 200

    @field_validator("DATABASE_URL")
    @classmethod
    def name_the_driver(cls, url: str) -> str:
        """Hosts hand out postgres:// addresses. SQLAlchemy needs the driver in the name."""
        for start in ("postgres://", "postgresql://"):
            if url.startswith(start):
                return "postgresql+psycopg2://" + url[len(start):]
        return url


settings = Settings()

if not settings.SECRET_KEY:
    if settings.ENVIRONMENT == "production":
        raise RuntimeError("Set SECRET_KEY before running in production.")
    settings.SECRET_KEY = secrets.token_urlsafe(48)
