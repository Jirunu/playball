from pydantic import BaseModel


class RecapRequest(BaseModel):
    game_date: str
    away_team: str
    home_team: str
    away_score: int
    home_score: int


class RecapResponse(BaseModel):
    summary: str
