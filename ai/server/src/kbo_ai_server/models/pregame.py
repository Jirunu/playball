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
    """부상자 등 결장 정보(key_absence)는 아직 미구현 - S15P21A503-260 참고."""

    team_a: TeamRankInfo
    team_b: TeamRankInfo
    news_a: list[NewsSnippet]
    news_b: list[NewsSnippet]
    recent_form_a: str
    recent_form_b: str
    head_to_head: str
