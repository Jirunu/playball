import re
from datetime import datetime
from zoneinfo import ZoneInfo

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
    """뉴스 검색은 팀 이름이 본문 어디에든 있으면 걸려서, 국가대표 발표처럼 여러 팀
    선수가 나열되는 기사가 섞여 들어온다(실측 확인 - description이 잘려서 team_name이
    다른 선수 이름 옆에만 살짝 걸리는 경우, LLM이 그 스니펫 전체를 이 팀 것으로 착각).
    제목에 team_name이 없는 기사는 "이 팀이 주인공"이 아닐 가능성이 높으므로 애초에
    LLM에 넘기지 않는다 - 프롬프트만으로는 안정적으로 걸러지지 않아 코드로 필터링한다
    (S15P21A503-474).

    본문 발췌 위치(앞/뒤)를 신뢰 신호로 써보는 시도도 해봤으나, 네이버 검색이 검색어에
    따라 발췌 위치를 다르게 주는 방식이 일관되지 않아(실측 확인: 검색어를 정식명으로
    바꾸자 다른 팀 기사가 새로 앞쪽에 걸림) 오히려 더 불안정해져 되돌렸다 - 제목 기준
    필터만 유지한다. 이 필터는 "제목에 팀 이름이 없는 진짜 자기 팀 부상 기사"(예:
    선수 이름만 제목에 나오는 기사)는 놓칠 수 있다는 한계가 있다(안전한 방향의 누락 -
    거짓 정보보다 "정보 없음"이 낫다는 원칙과 일치, 계획서 참고).

    또한 description을 완전한 문장 끝까지만 남기고 뒤를 자른다 - 네이버 검색 스니펫이
    "...선발 투수는 두산..."처럼 이름이 나오기 직전에 잘려서 오는 경우, 그대로 LLM에
    주면 "부상 복귀 선수"처럼 이름 없이 애매하게 언급하는 어색한 문장이 나온다(실측
    확인). 아예 그 잘린 문장 자체를 잘라내서 LLM한테 언급할 재료를 안 준다.

    title도 같은 이유로 "..."로 끝나면(잘렸으면) LLM에는 안 준다 - description만
    고치고 title은 그대로 두니 title에 남은 "'부상 복귀' 두산 벤..." 같은 문구를
    보고 여전히 애매하게 언급하는 것이 실측으로 재현됐다. title은 relevance 필터
    (team_name 포함 여부)에만 쓰고, LLM에 넘기는 스니펫에는 잘린 title 대신 빈
    문자열을 준다 - description이 이미 같은 정보를 완전한 문장으로 담고 있다."""
    items = [item for item in search_news(f"{team_name} KBO", display=10) if team_name in item.title]
    return [
        NewsSnippet(
            title="" if i.title.endswith("...") else i.title,
            description=_trim_to_complete_sentences(i.description),
            link=i.link,
            pub_date=i.pub_date,
        )
        for i in items[:3]
    ]


_SENTENCE_END_RE = re.compile(r".*[다요함음]\.")


def _trim_to_complete_sentences(text: str) -> str:
    """마지막으로 완결된 문장(...다./요./함./음.)까지만 남기고 그 뒤는 버린다.
    완결된 문장이 하나도 없으면 원문 그대로 반환한다."""
    match = _SENTENCE_END_RE.match(text)
    return match.group(0) if match else text


def _recent_form(team_name: str) -> str | None:
    """kbo-scraper(schedule_server.py)의 최근 경기 결과로 승/패/무를 센다.
    kbo-scraper가 응답하지 않아도 죽지 않고 None으로 폴백한다(S15P21A503-518 -
    BE가 문자열 매칭 대신 null 체크로 값 유무를 판단할 수 있도록).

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
        return None

    games = response.json().get("games", [])
    if not games:
        return None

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


def _head_to_head_line(h2h: dict[str, dict], team_name: str, opponent: str) -> str | None:
    """team_name 시점의 opponent 상대전적. 승-무-패 순서로 표기한다. 기록이 없으면
    None(S15P21A503-518)."""
    row = h2h.get(team_name)
    record = row["vs"].get(opponent) if row else None
    if not record:
        return None

    w, l, d = record.split("-")
    return f"{w}승 {d}무 {l}패"


def _rank_line(team_row: TeamRankInfo) -> str:
    if not team_row.rank:
        return "순위 정보 없음"
    return f"{team_row.rank}위 · {team_row.w}승 {team_row.l}패 {team_row.d}무 · 승률 {team_row.wpct} · 게임차 {team_row.gb}"


_NAVER_SPORTS_BASE = "https://api-gw.sports.naver.com"
_NAVER_UA = "kbo-web-prototype/0.1 (+personal project; prototype)"
# 컨테이너 시스템 타임존이 뭐든(EC2 호스트는 KST여도 컨테이너는 TZ 환경변수가
# 없어 UTC로 도는 경우가 흔함) 항상 한국 날짜 기준으로 "오늘"을 계산하기 위해
# 명시적으로 KST를 지정한다(S15P21A503-560, ruff DTZ011).
_KST = ZoneInfo("Asia/Seoul")


def _fetch_starters(team_a: str, team_b: str) -> tuple[str | None, str | None]:
    """오늘 team_a·team_b가 맞붙는 경기의 선발투수를 Naver 스포츠 비공식 API에서
    가져온다. kbo-cli/kbo-web-prototype과 동일한 소스·방식(개인 학습·관전용 비공식
    게이트웨이, kbo-cli README 면책조항 참고) - 실패하거나 아직 발표 전이면
    (None, None)으로 조용히 폴백한다(선발투수는 부가 정보라 필수 데이터가 아님).

    home/away를 반드시 구분해서 매칭해야 한다 - 두 팀 다 무작위로 아무 선발투수나
    받으면 안 되고, team_a가 홈이면 homeStarterName을, 원정이면 awayStarterName을
    받아야 한다(실제로 헷갈리기 쉬운 지점이라 명시)."""
    today_str = datetime.now(_KST).date().isoformat()
    try:
        headers = {"User-Agent": _NAVER_UA}
        schedule_res = httpx.get(
            f"{_NAVER_SPORTS_BASE}/schedule/games",
            params={"upperCategoryId": "kbaseball", "fromDate": today_str, "toDate": today_str},
            headers=headers,
            timeout=5.0,
        )
        schedule_res.raise_for_status()
        games = schedule_res.json().get("result", {}).get("games", [])

        game = next(
            (
                g
                for g in games
                if g.get("categoryId") == "kbo"
                and {g.get("homeTeamName"), g.get("awayTeamName")} == {team_a, team_b}
            ),
            None,
        )
        if game is None:
            return None, None

        detail_res = httpx.get(
            f"{_NAVER_SPORTS_BASE}/schedule/games/{game['gameId']}",
            headers=headers,
            timeout=5.0,
        )
        detail_res.raise_for_status()
        detail = detail_res.json().get("result", {}).get("game", {})

        home_starter = detail.get("homeStarterName")
        away_starter = detail.get("awayStarterName")
        is_a_home = detail.get("homeTeamName") == team_a
        starter_a = home_starter if is_a_home else away_starter
        starter_b = away_starter if is_a_home else home_starter
        return starter_a, starter_b
    except httpx.HTTPError:
        return None, None


@router.get("/api/pregame", response_model=PregameBriefResponse)
def get_pregame_brief(team_a: str, team_b: str) -> PregameBriefResponse:
    """사전 정보 - 팀 순위·최근 5경기·팀간 상대전적·뉴스 요약(양 팀 각각)."""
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
    starter_a, starter_b = _fetch_starters(team_a, team_b)

    # recent_form_a/b는 API 응답에는 None을 그대로 노출하되(S15P21A503-518), LLM
    # 프롬프트에는 기존과 동일하게 "정보 없음" 폴백을 넘겨 news_summary 생성
    # 동작(-474에서 검증됨)을 바꾸지 않는다.
    news_summary_a = extract_team_info(
        team_a, recent_form_a or "정보 없음", _rank_line(team_a_rank), _team_news(team_a), starter_a
    )
    news_summary_b = extract_team_info(
        team_b, recent_form_b or "정보 없음", _rank_line(team_b_rank), _team_news(team_b), starter_b
    )

    return PregameBriefResponse(
        team_a=team_a_rank,
        team_b=team_b_rank,
        news_summary_a=news_summary_a,
        news_summary_b=news_summary_b,
        recent_form_a=recent_form_a,
        recent_form_b=recent_form_b,
        head_to_head_a=head_to_head_a,
        head_to_head_b=head_to_head_b,
    )
