import httpx
from fastapi import APIRouter, HTTPException

from kbo_ai_server.config import settings
from kbo_ai_server.models.pregame import NewsSnippet, PregameBriefResponse, TeamRankInfo
from kbo_ai_server.services.naver_news_service import search_news
from kbo_ai_server.services.news_extraction_service import extract_team_info

router = APIRouter()

# ai/kbo-scraper/boxscore_service.py의 TEAM_INFO와 동일한 10개 팀 - BE의 BettingOption.label이
# 정식 전체명("두산 베어스")이나 KBO 레거시 코드("OB")로 저장될 수 있는데,
# kbo_2026_teamrank.json은 축약명("두산")을 키로 쓴다. BE에 별도 변환 표를 두면 팀
# 추가·개명 시 두 곳이 어긋날 위험이 있어, AI가 이미 가진 팀 데이터를 단일 소스로 삼아
# 여기서 정규화한다.
_TEAM_INFO = {
    "두산": {"fullName": "두산 베어스", "kboCode": "OB"},
    "삼성": {"fullName": "삼성 라이온즈", "kboCode": "SS"},
    "롯데": {"fullName": "롯데 자이언츠", "kboCode": "LT"},
    "한화": {"fullName": "한화 이글스", "kboCode": "HH"},
    "LG": {"fullName": "LG 트윈스", "kboCode": "LG"},
    "KIA": {"fullName": "KIA 타이거즈", "kboCode": "HT"},
    "키움": {"fullName": "키움 히어로즈", "kboCode": "WO"},
    "NC": {"fullName": "NC 다이노스", "kboCode": "NC"},
    "KT": {"fullName": "KT 위즈", "kboCode": "KT"},
    "SSG": {"fullName": "SSG 랜더스", "kboCode": "SK"},
}
# BE의 BettingOption.label은 관리자가 팀명을 입력하면 자동으로 "{팀명} 승"(예: "두산
# 베어스 승") 형태로 채워지는 값이라 완전일치가 아니라 포함 검사가 필요하다 - 짧은
# 별칭이 긴 별칭 안에서 먼저 걸려 엉뚱하게 매칭되지 않도록 긴 별칭부터 검사한다.
_ALIASES_BY_LENGTH = sorted(
    (
        (alias, short)
        for short, info in _TEAM_INFO.items()
        for alias in (short, info["fullName"], info["kboCode"])
    ),
    key=lambda pair: len(pair[0]),
    reverse=True,
)


def _normalize_team_name(name: str) -> str:
    """정식 전체명·KBO 레거시 코드가 포함돼 있으면 축약명으로 변환. 어떤 팀명도 포함돼
    있지 않으면 그대로 반환한다."""
    for alias, short in _ALIASES_BY_LENGTH:
        if alias in name:
            return short
    return name


def _fetch_teamrank_data() -> dict:
    """kbo-scraper의 /teamrank(내부적으로 6시간 캐시)를 호출한다. 예전엔
    ai/dataset/kbo_2026_teamrank.json 정적 파일을 직접 읽었으나, 이 파일이 배포
    이미지에 포함되지 않아 EC2에서 동작하지 않았다(S15P21A503-429). 순위는 응답의
    핵심 데이터라 실패 시 조용히 폴백하지 않고 502로 명확히 알린다."""
    try:
        response = httpx.get(f"{settings.kbo_scraper_base_url}/teamrank", timeout=30.0)
        response.raise_for_status()
    except httpx.HTTPError as error:
        raise HTTPException(
            status_code=502, detail=f"팀 순위 조회 실패: {type(error).__name__}"
        ) from error
    return response.json()


def _teamrank_by_team(data: dict) -> dict[str, dict]:
    return {row["team"]: row for row in data["teams"]}


def _head_to_head_by_team(data: dict) -> dict[str, dict]:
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


def _head_to_head_line(h2h: dict[str, dict], team_name: str, opponent: str) -> str:
    """team_name 시점의 opponent 상대전적. 승-무-패 순서로 표기한다."""
    row = h2h.get(team_name)
    record = row["vs"].get(opponent) if row else None
    if not record:
        return "정보 없음"

    w, l, d = record.split("-")
    return f"{w}승 {d}무 {l}패"


def _rank_line(team_row: TeamRankInfo) -> str:
    if not team_row.rank:
        return "순위 정보 없음"
    return f"{team_row.rank}위 · {team_row.w}승 {team_row.l}패 {team_row.d}무 · 승률 {team_row.wpct} · 게임차 {team_row.gb}"


@router.get("/api/pregame", response_model=PregameBriefResponse)
def get_pregame_brief(team_a: str, team_b: str) -> PregameBriefResponse:
    """사전 정보 - 팀 순위·최근 5경기·팀간 상대전적·뉴스 요약·부상자 정보·특이사항(양 팀 각각)."""
    team_a = _normalize_team_name(team_a)
    team_b = _normalize_team_name(team_b)

    teamrank_data = _fetch_teamrank_data()
    teams = _teamrank_by_team(teamrank_data)
    h2h = _head_to_head_by_team(teamrank_data)

    team_a_rank = _team_rank_info(teams, team_a)
    team_b_rank = _team_rank_info(teams, team_b)
    recent_form_a = _recent_form(team_a)
    recent_form_b = _recent_form(team_b)
    head_to_head_a = _head_to_head_line(h2h, team_a, team_b)
    head_to_head_b = _head_to_head_line(h2h, team_b, team_a)

    news_summary_a, key_absence_a, notable_facts_a = extract_team_info(
        team_a, recent_form_a, _rank_line(team_a_rank), _team_news(team_a)
    )
    news_summary_b, key_absence_b, notable_facts_b = extract_team_info(
        team_b, recent_form_b, _rank_line(team_b_rank), _team_news(team_b)
    )

    return PregameBriefResponse(
        team_a=team_a_rank,
        team_b=team_b_rank,
        news_summary_a=news_summary_a,
        news_summary_b=news_summary_b,
        key_absence_a=key_absence_a,
        key_absence_b=key_absence_b,
        recent_form_a=recent_form_a,
        recent_form_b=recent_form_b,
        head_to_head_a=head_to_head_a,
        head_to_head_b=head_to_head_b,
        notable_facts_a=notable_facts_a,
        notable_facts_b=notable_facts_b,
    )
