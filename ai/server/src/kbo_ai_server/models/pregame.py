from pydantic import BaseModel


class NewsSnippet(BaseModel):
    title: str
    description: str
    link: str
    pub_date: str


class TeamRankInfo(BaseModel):
    team: str
    rank: str | None = None
    w: str | None = None
    l: str | None = None
    d: str | None = None
    wpct: str | None = None
    gb: str | None = None


class PregameBriefResponse(BaseModel):
    team_a: TeamRankInfo
    team_b: TeamRankInfo
    news_summary_a: str
    news_summary_b: str
    key_absence_a: str | None
    key_absence_b: str | None
    recent_form_a: str
    recent_form_b: str
    head_to_head_a: str
    head_to_head_b: str
    notable_facts_a: list[str]
    notable_facts_b: list[str]
