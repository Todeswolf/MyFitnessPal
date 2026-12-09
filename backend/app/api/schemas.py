"""Request schemas with strict bounds - every input is validated server-side."""

from __future__ import annotations

from typing import Literal

from pydantic import BaseModel, ConfigDict, Field

Score = Field(ge=1, le=5)


class Strict(BaseModel):
    model_config = ConfigDict(extra="forbid")


class SetupIn(Strict):
    setup_token: str = Field(min_length=8, max_length=200)
    username: str = Field(min_length=3, max_length=40, pattern=r"^[A-Za-z0-9_.-]+$")
    password: str = Field(min_length=1, max_length=256)


class LoginIn(Strict):
    username: str = Field(min_length=1, max_length=40)
    password: str = Field(min_length=1, max_length=256)


class PasswordIn(Strict):
    current_password: str = Field(min_length=1, max_length=256)
    new_password: str = Field(min_length=1, max_length=256)


class ProfileIn(Strict):
    birth_year: int | None = Field(default=None, ge=1920, le=2015)
    sex: Literal["m", "f"] | None = None
    height_cm: float | None = Field(default=None, ge=120, le=230)
    experience: Literal["none", "beginner", "intermediate"] | None = None
    low_impact: bool | None = None
    cardio_test: Literal["cooper", "ukk"] | None = None
    schedule: dict[str, Literal["gym", "home_strength", "hiit", "zone2", "rest"]] | None = None
    slot_choices: dict[str, str] | None = Field(default=None, max_length=20)
    equipment: dict[str, bool] | None = Field(default=None, max_length=10)
    parq: dict[str, bool] | None = Field(default=None, max_length=12)
    onboarded: bool | None = None


class ReadinessIn(Strict):
    sleep_quality: int = Score
    energy: int = Score
    soreness: int = Score
    stress: int = Score
    sleep_hours: float | None = Field(default=None, ge=0, le=16)
    resting_hr: int | None = Field(default=None, ge=30, le=130)
    steps: int | None = Field(default=None, ge=0, le=100_000)


class BodyIn(Strict):
    weight_kg: float | None = Field(default=None, ge=30, le=300)
    waist_cm: float | None = Field(default=None, ge=40, le=250)


class WorkoutIn(Strict):
    type: str = Field(max_length=30)


class SetIn(Strict):
    block_key: str = Field(max_length=40)
    exercise_id: str = Field(max_length=60)
    set_index: int = Field(ge=0, le=50)
    set_type: Literal["warmup", "work", "test", "interval", "steady", "done"]
    target_load_kg: float | None = Field(default=None, ge=0, le=600)
    target_reps: int | None = Field(default=None, ge=0, le=200)
    target_rir: float | None = Field(default=None, ge=0, le=10)
    target_seconds: int | None = Field(default=None, ge=0, le=36_000)
    load_kg: float | None = Field(default=None, ge=0, le=600)
    reps: int | None = Field(default=None, ge=0, le=200)
    rir: float | None = Field(default=None, ge=0, le=10)
    seconds: int | None = Field(default=None, ge=0, le=36_000)
    distance_m: float | None = Field(default=None, ge=0, le=100_000)
    avg_hr: int | None = Field(default=None, ge=30, le=240)
    rounds: int | None = Field(default=None, ge=0, le=100)


class FinishIn(Strict):
    session_rpe: float = Field(ge=0, le=10)
    duration_min: float = Field(ge=1, le=600)
    notes: str | None = Field(default=None, max_length=2000)
