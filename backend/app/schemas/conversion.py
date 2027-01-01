from datetime import datetime
from typing import List

from pydantic import BaseModel, ConfigDict, Field, field_validator, model_validator

from app.core.ai import LANGUAGES


class ConversionRequest(BaseModel):
    source_language: str
    target_language: str
    source_code: str = Field(max_length=20_000)

    @field_validator("source_language", "target_language")
    @classmethod
    def known(cls, language: str) -> str:
        if language not in LANGUAGES:
            raise ValueError("Choose a language from the list.")
        return language

    @model_validator(mode="after")
    def makes_sense(self):
        if self.source_language == self.target_language:
            raise ValueError("Choose two different languages.")
        if not self.source_code.strip():
            raise ValueError("Write or paste some code first.")
        return self


class ConversionHistoryItem(BaseModel):
    model_config = ConfigDict(from_attributes=True)

    id: int
    source_language: str
    target_language: str
    source_code: str
    target_code: str
    created_at: datetime


class ConversionResponse(ConversionHistoryItem):
    notes: List[str] = []
