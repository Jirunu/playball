from pydantic import BaseModel

from kbo_ai_server.models.summary import TeamInput


class QnaRequest(BaseModel):
    game_id: str
    question: str
    team_a: TeamInput
    team_b: TeamInput
    head_to_head: str


class QnaResponse(BaseModel):
    answer: str
    guardrail_triggered: bool = False
