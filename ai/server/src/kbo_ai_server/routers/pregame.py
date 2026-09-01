import json
from pathlib import Path

from fastapi import APIRouter, HTTPException

from kbo_ai_server.models.pregame import NewsSnippet, PregameBriefResponse, TeamRankInfo
from kbo_ai_server.services.naver_news_service import search_news

router = APIRouter()

_TEAMRANK_FILE = Path(__file__).resolve().parents[4] / "dataset" / "kbo_2026_teamrank.json"


def _load_teamrank() -> dict[str, dict]:
    with open(_TEAMRANK_FILE, encoding="utf-8") as f:
        data = json.load(f)
    return {row["team"]: row for row in data["teams"]}


def _team_rank_info(teams: dict[str, dict], team_name: str) -> TeamRankInfo:
    row = teams.get(team_name)
    if row is None:
        raise HTTPException(status_code=404, detail=f"'{team_name}' 팀 순위 정보를 찾을 수 없습니다.")
    return TeamRankInfo(
        team=row["team"],
        rank=row.get("rank"),
        w=row.get("w"),
        l=row.get("l"),
        d=row.get("d"),
        wpct=row.get("wpct"),
        gb=row.get("gb"),
    )


def _team_news(team_name: str) -> list[NewsSnippet]:
    items = search_news(f"{team_name} KBO", display=3)
    return [
        NewsSnippet(title=i.title, description=i.description, link=i.link, pub_date=i.pub_date)
        for i in items
    ]


@router.get("/api/pregame", response_model=PregameBriefResponse)
def get_pregame_brief(team_a: str, team_b: str) -> PregameBriefResponse:
    """개발용 최소 사전 정보 - 팀 순위 + 관련 뉴스만 제공한다.
    recent_form/head_to_head/key_absence 추출/검증은 ADR-0003의 다음 단계."""
    teams = _load_teamrank()

    return PregameBriefResponse(
        team_a=_team_rank_info(teams, team_a),
        team_b=_team_rank_info(teams, team_b),
        news_a=_team_news(team_a),
        news_b=_team_news(team_b),
    )
