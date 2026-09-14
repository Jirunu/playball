from pydantic import BaseModel


class GameInfo(BaseModel):
    away_team: str
    home_team: str
    starts_at: str | None = None
    status: str
    away_score: int | None = None
    home_score: int | None = None
    stadium: str


class ScheduleResponse(BaseModel):
    date: str
    games: list[GameInfo]
