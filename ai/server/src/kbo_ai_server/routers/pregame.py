import json
from pathlib import Path

import httpx
from fastapi import APIRouter, HTTPException

from kbo_ai_server.config import settings
from kbo_ai_server.models.pregame import NewsSnippet, PregameBriefResponse, TeamRankInfo
from kbo_ai_server.services.naver_news_service import search_news

router = APIRouter()

_TEAMRANK_FILE = Path(__file__).resolve().parents[4] / "dataset" / "kbo_2026_teamrank.json"


def _load_teamrank() -> dict[str, dict]:
    with open(_TEAMRANK_FILE, encoding="utf-8") as f:
        data = json.load(f)
    return {row["team"]: row for row in data["teams"]}


def _load_head_to_head() -> dict[str, dict]:
    with open(_TEAMRANK_FILE, encoding="utf-8") as f:
        data = json.load(f)
    return {row["team"]: row for row in data["head_to_head"]}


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


def _recent_form(team_name: str) -> str:
    """kbo-scraper(schedule_server.py)의 최근 경기 결과로 승/패/무를 센다.
    kbo-scraper가 응답하지 않아도 죽지 않고 안전한 문구로 폴백한다.

    타임아웃을 넉넉히(20초) 잡은 이유: kbo-scraper의 (연,월) 캐시가 비어있으면
    /recent-games 내부에서 Selenium으로 그 달 일정을 실시간으로 긁는데, 이 스크래핑
    자체가 뉴스 API 호출(naver_news_service, 5초)과 달리 5초를 넘기는 경우가 흔하다."""
    try:
        response = httpx.get(
            f"{settings.kbo_scraper_base_url}/recent-games",
            params={"team": team_name, "count": 5},
            timeout=20.0,
        )
        response.raise_for_status()
    except httpx.HTTPError:
        return "정보 없음"

    games = response.json().get("games", [])
    if not games:
        return "정보 없음"

    wins = losses = draws = 0
    for g in games:
        if g["awayTeam"] == team_name:
            team_score, opp_score = g["awayScore"], g["homeScore"]
        else:
            team_score, opp_score = g["homeScore"], g["awayScore"]

        if team_score is None or opp_score is None:
            continue
        elif team_score > opp_score:
            wins += 1
        elif team_score < opp_score:
            losses += 1
        else:
            draws += 1

    parts = [f"{wins}승", f"{losses}패"]
    if draws:
        parts.append(f"{draws}무")
    return f"최근 {len(games)}경기 " + " ".join(parts)


def _head_to_head(h2h: dict[str, dict], team_a: str, team_b: str) -> str:
    row = h2h.get(team_a)
    record = row["vs"].get(team_b) if row else None
    if not record:
        return "정보 없음"

    w, l, d = record.split("-")
    parts = [f"{team_a} {w}승 {l}패"]
    if int(d):
        parts.append(f"{d}무")
    return " ".join(parts)


@router.get("/api/pregame", response_model=PregameBriefResponse)
def get_pregame_brief(team_a: str, team_b: str) -> PregameBriefResponse:
    """사전 정보 - 팀 순위·최근 5경기·팀간 상대전적 + 관련 뉴스.
    부상자 등 결장 정보(key_absence) 추출·검증은 S15P21A503-260에서 다룬다."""
    teams = _load_teamrank()
    h2h = _load_head_to_head()

    return PregameBriefResponse(
        team_a=_team_rank_info(teams, team_a),
        team_b=_team_rank_info(teams, team_b),
        news_a=_team_news(team_a),
        news_b=_team_news(team_b),
        recent_form_a=_recent_form(team_a),
        recent_form_b=_recent_form(team_b),
        head_to_head=_head_to_head(h2h, team_a, team_b),
    )
