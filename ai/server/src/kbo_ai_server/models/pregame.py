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


class LineupEntry(BaseModel):
    order: int
    position: str
    player: str
    war: float | None


class KeyPlayer(BaseModel):
    category: str
    rank: str
    player: str
    value: str | None
    detail: str | None


class TeamRecord(BaseModel):
    team: str | None
    season_record: str | None
    recent_form: str | None
    era: float | None
    avg: float | None
    avg_runs_scored: float | None
    avg_runs_allowed: float | None


class PitcherRecord(BaseModel):
    player: str | None
    style: str | None
    record: str | None
    era: float | None
    war: float | None
    games: int | None
    avg_innings: float | None
    qs: int | None
    whip: float | None


class PitchKind(BaseModel):
    type: str
    usage_rate: str
    avg_speed: str


class StarterAnalysis(BaseModel):
    pitcher: PitcherRecord
    pitches: list[PitchKind]


class PregameBriefResponse(BaseModel):
    team_a: TeamRankInfo
    team_b: TeamRankInfo
    news_summary_a: str
    news_summary_b: str
    recent_form_a: str | None
    recent_form_b: str | None
    head_to_head_a: str | None
    head_to_head_b: str | None
    recent_lineup_a: list[LineupEntry] | None
    recent_lineup_b: list[LineupEntry] | None
    key_players_a: list[KeyPlayer] | None
    key_players_b: list[KeyPlayer] | None
    team_record_a: TeamRecord | None
    team_record_b: TeamRecord | None
    starter_analysis_a: StarterAnalysis | None
    starter_analysis_b: StarterAnalysis | None
