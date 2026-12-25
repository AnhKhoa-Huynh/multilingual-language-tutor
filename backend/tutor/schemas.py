from typing import Literal

from pydantic import BaseModel, Field, field_validator

from tutor.config import LANGUAGES


class SessionInput(BaseModel):
    language: str = "en"
    explanation_language: str = "en"
    level: Literal["A1", "A2", "B1", "B2", "C1", "C2"] = "B1"
    topic: str = Field("Everyday conversation", min_length=1, max_length=160)
    preference: str = Field("", max_length=300)

    @field_validator("language", "explanation_language")
    @classmethod
    def known_language(cls, value):
        if value not in LANGUAGES:
            raise ValueError("Unsupported language")
        return value


class TurnInput(BaseModel):
    text: str = Field(min_length=1, max_length=2000)
    request_id: str = Field(pattern=r"^[a-zA-Z0-9-]{8,80}$")

    @field_validator("text")
    @classmethod
    def nonempty(cls, value):
        if not value.strip():
            raise ValueError("Write something first")
        return value.strip()


class Correction(BaseModel):
    original: str = Field(min_length=1, max_length=300)
    corrected: str = Field(min_length=1, max_length=300)
    explanation: str = Field(min_length=1, max_length=500)


class Vocabulary(BaseModel):
    term: str = Field(min_length=1, max_length=100)
    meaning: str = Field(min_length=1, max_length=250)
    example: str = Field(min_length=1, max_length=350)


class TutorReply(BaseModel):
    language: Literal["en", "fr", "vi", "es", "de", "it", "pt", "ja", "ko", "zh"] = "en"
    speech_rate: float = Field(default=0.9, ge=0.65, le=1.1)
    reply: str = Field(min_length=1, max_length=1800)
    translation: str = Field(default="", max_length=1800)
    corrections: list[Correction] = Field(default_factory=list, max_length=3)
    vocabulary: list[Vocabulary] = Field(default_factory=list, max_length=4)


class SaveVocabulary(Vocabulary):
    language: str

    @field_validator("language")
    @classmethod
    def valid_language(cls, value):
        if value not in LANGUAGES:
            raise ValueError("Unsupported language")
        return value


class Review(BaseModel):
    rating: Literal["again", "hard", "good", "easy"]
    expected_reviews: int = Field(ge=0)


class Login(BaseModel):
    password: str = Field(max_length=200)
