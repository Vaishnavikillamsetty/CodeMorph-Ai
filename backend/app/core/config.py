import os
import secrets
from typing import List, Optional
from pydantic_settings import BaseSettings
from pydantic import Field

class Settings(BaseSettings):
    PROJECT_NAME: str = "CodeMorph AI"
    VERSION: str = "1.0.0"
    API_V1_STR: str = "/api/v1"
    
    # Environment
    ENVIRONMENT: str = Field(default="development", env="ENVIRONMENT")
    # Signs the logins. Without it a random key is used, so a restart signs everyone out.
    SECRET_KEY: str = Field(default_factory=lambda: secrets.token_urlsafe(48), env="SECRET_KEY")

    # The admin account is created on first start, and only when both are set.
    ADMIN_EMAIL: Optional[str] = Field(default=None, env="ADMIN_EMAIL")
    ADMIN_PASSWORD: Optional[str] = Field(default=None, env="ADMIN_PASSWORD")
    ACCESS_TOKEN_EXPIRE_MINUTES: int = 60 * 24 * 7  # 7 days
    
    # Database - PostgreSQL
    DATABASE_URL: str = Field(
        default="postgresql+psycopg2://postgres:postgres@localhost:5432/codemorph",
        env="DATABASE_URL"
    )
    
    # CORS
    BACKEND_CORS_ORIGINS: List[str] = [
        "http://localhost:5173",
        "http://localhost:3000",
        "http://127.0.0.1:5173",
        "http://127.0.0.1:3000",
    ]
    
    # AI Model API Keys (Read from environment variables)
    OPENAI_API_KEY: Optional[str] = Field(default=None, env="OPENAI_API_KEY")
    GEMINI_API_KEY: Optional[str] = Field(default=None, env="GEMINI_API_KEY")
    ANTHROPIC_API_KEY: Optional[str] = Field(default=None, env="ANTHROPIC_API_KEY")
    DEEPSEEK_API_KEY: Optional[str] = Field(default=None, env="DEEPSEEK_API_KEY")
    
    # Billing / Stripe
    STRIPE_SECRET_KEY: Optional[str] = Field(default=None, env="STRIPE_SECRET_KEY")
    STRIPE_WEBHOOK_SECRET: Optional[str] = Field(default=None, env="STRIPE_WEBHOOK_SECRET")
    
    # Free limits
    FREE_TIER_CONVERSION_LIMIT: int = 5

    class Config:
        env_file = ".env"
        case_sensitive = True

settings = Settings()

if settings.ENVIRONMENT == "production" and "SECRET_KEY" not in settings.model_fields_set:
    raise RuntimeError("Set SECRET_KEY before running in production.")
