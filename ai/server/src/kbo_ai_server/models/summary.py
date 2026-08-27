from pydantic import BaseModel, Field


class TeamInput(BaseModel):
    name: str
    recent_form: str
    rank: int
    key_absence: str | None = None


class SummaryRequest(BaseModel):
    game_id: str
    team_a: TeamInput
    team_b: TeamInput
    head_to_head: str


class TeamSummary(BaseModel):
    recent_form: str
    rank: int
    key_absence: str | None = None


class SummaryResponse(BaseModel):
    team_a: TeamSummary
    team_b: TeamSummary
    head_to_head: str
    notable_facts: list[str] = Field(default_factory=list)
