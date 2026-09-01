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
    """개발용 최소 버전 - recent_form/head_to_head는 kbo-scraper DB 연동 후 채울 예정
    (ADR-0003 참고). 지금은 순위 + 관련 뉴스만 제공한다."""

    team_a: TeamRankInfo
    team_b: TeamRankInfo
    news_a: list[NewsSnippet]
    news_b: list[NewsSnippet]
