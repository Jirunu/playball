import re
from datetime import datetime
from typing import NamedTuple
from zoneinfo import ZoneInfo

import httpx
from fastapi import APIRouter, BackgroundTasks, HTTPException

from kbo_ai_server.config import settings
from kbo_ai_server.models.pregame import (
    KeyPlayer,
    LineupEntry,
    NewsSnippet,
    PitcherRecord,
    PitchKind,
    PregameBriefResponse,
    StarterAnalysis,
    TeamRankInfo,
    TeamRecord,
)
from kbo_ai_server.services.naver_news_service import search_news
from kbo_ai_server.services.news_extraction_service import extract_team_info
from kbo_ai_server.services.rag_client import index_pregame_chunk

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


def _find_todays_game(team_a: str, team_b: str) -> dict | None:
    """오늘 team_a·team_b가 맞붙는 경기를 Naver 스포츠 비공식 API에서 찾아 상세
    정보를 반환한다. kbo-cli/kbo-web-prototype과 동일한 소스·방식(개인 학습·관전용
    비공식 게이트웨이, kbo-cli README 면책조항 참고) - 경기가 없거나 조회에
    실패하면 None(호출부가 각자 필요한 폴백을 결정한다). `_fetch_starters()`와
    `_fetch_pregame_preview()`가 같은 "오늘 경기 찾기"를 공유한다."""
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
            return None

        detail_res = httpx.get(
            f"{_NAVER_SPORTS_BASE}/schedule/games/{game['gameId']}",
            headers=headers,
            timeout=5.0,
        )
        detail_res.raise_for_status()
        return detail_res.json().get("result", {}).get("game", {})
    except httpx.HTTPError:
        return None


def _find_todays_game_via_scraper(team_a: str, team_b: str) -> dict | None:
    """kbo-scraper의 /schedule-today로 오늘 team_a·team_b 경기를 찾는다.
    `_fetch_pregame_preview()`가 홈/원정만 판단하면 되는 자리에서, Naver Sports
    (`_find_todays_game()`)의 성공 여부와 무관하게 동작하도록 쓴다(S15P21A503-790).

    이전엔 `_fetch_pregame_preview()`도 `_find_todays_game()`(Naver)이 찾은 `game`을
    그대로 받아 홈/원정을 판단했는데, Naver 조회가 실패하면(경기가 오늘 날짜가
    아니거나 Naver가 매치를 못 찾으면) kbo-scraper 호출 자체를 건너뛰고 전부
    None으로 폴백해버렸다(실측: SSG vs NC(어제 경기)로 라인업/키플레이어/팀기록/
    선발분석 전부 null). kbo-scraper는 애초에 자기 `/schedule-today`에 홈/원정
    정보가 있어서 Naver가 굳이 필요 없었다."""
    try:
        response = httpx.get(f"{settings.kbo_scraper_base_url}/schedule-today", timeout=10.0)
        response.raise_for_status()
    except httpx.HTTPError:
        return None
    games = response.json().get("games", [])
    return next(
        (g for g in games if {g.get("awayTeam"), g.get("homeTeam")} == {team_a, team_b}),
        None,
    )


def _fetch_starters(
    team_a: str, team_b: str, game: dict | None
) -> tuple[str | None, str | None]:
    """오늘 경기의 선발투수. `game`은 호출부가 `_find_todays_game()`으로 미리 찾아
    넘긴다 - `_fetch_pregame_preview()`도 같은 조회가 필요해서, 이 함수 안에서
    또 조회하면 Naver Sports 호출이 요청당 2배로 나간다(S15P21A503-607).

    game이 없으면(경기 없음·조회 실패) (None, None)으로 조용히 폴백한다(선발투수는
    부가 정보라 필수 데이터가 아님).

    home/away를 반드시 구분해서 매칭해야 한다 - 두 팀 다 무작위로 아무 선발투수나
    받으면 안 되고, team_a가 홈이면 homeStarterName을, 원정이면 awayStarterName을
    받아야 한다(실제로 헷갈리기 쉬운 지점이라 명시)."""
    if game is None:
        return None, None

    home_starter = game.get("homeStarterName")
    away_starter = game.get("awayStarterName")
    is_a_home = game.get("homeTeamName") == team_a
    starter_a = home_starter if is_a_home else away_starter
    starter_b = away_starter if is_a_home else home_starter
    return starter_a, starter_b


def _parse_team_record(data: dict | None) -> TeamRecord | None:
    if not data:
        return None
    return TeamRecord(
        team=data.get("team"),
        season_record=data.get("seasonRecord"),
        recent_form=data.get("recentForm"),
        era=data.get("era"),
        avg=data.get("avg"),
        avg_runs_scored=data.get("avgRunsScored"),
        avg_runs_allowed=data.get("avgRunsAllowed"),
    )


def _parse_starter_analysis(data: dict | None) -> StarterAnalysis | None:
    if not data or not data.get("pitcher"):
        return None
    pitcher_data = data["pitcher"]
    pitcher = PitcherRecord(
        player=pitcher_data.get("player"),
        style=pitcher_data.get("style"),
        record=pitcher_data.get("record"),
        era=pitcher_data.get("era"),
        war=pitcher_data.get("war"),
        games=pitcher_data.get("games"),
        avg_innings=pitcher_data.get("avgInnings"),
        qs=pitcher_data.get("qs"),
        whip=pitcher_data.get("whip"),
    )
    pitches = [
        PitchKind(type=p["type"], usage_rate=p["usageRate"], avg_speed=p["avgSpeed"])
        for p in data.get("pitches") or []
    ]
    return StarterAnalysis(pitcher=pitcher, pitches=pitches)


class PregamePreview(NamedTuple):
    lineup_a: list[LineupEntry] | None
    lineup_b: list[LineupEntry] | None
    key_players_a: list[KeyPlayer] | None
    key_players_b: list[KeyPlayer] | None
    team_record_a: TeamRecord | None
    team_record_b: TeamRecord | None
    starter_analysis_a: StarterAnalysis | None
    starter_analysis_b: StarterAnalysis | None


_EMPTY_PREGAME_PREVIEW = PregamePreview(None, None, None, None, None, None, None, None)


def _fetch_pregame_preview(team_a: str, team_b: str) -> PregamePreview:
    """kbo-scraper의 /pregame-preview(최근 라인업·키플레이어·팀 전력비교·선발투수
    전력분석, S15P21A503-595)를 오늘 경기 기준으로 호출한다. 홈/원정 판단은
    `_find_todays_game_via_scraper()`로 kbo-scraper 자체 스케줄을 쓴다(S15P21A503-790 -
    예전엔 Naver의 `game`을 받아 썼는데, Naver 조회 실패가 이 함수까지 전부
    비게 만드는 불필요한 결합이었다). 경기가 없거나 크롤링이 실패하면 전부
    None으로 폴백한다(선발투수와 같은 부가 정보 취급 - 전체 요청을 502로 만들지
    않는다)."""
    game = _find_todays_game_via_scraper(team_a, team_b)
    if game is None:
        return _EMPTY_PREGAME_PREVIEW

    # kbo-scraper의 /schedule-today 필드명이라 Naver(homeTeamName)와 다르다 - homeTeam.
    is_a_home = game.get("homeTeam") == team_a
    away_team, home_team = (team_b, team_a) if is_a_home else (team_a, team_b)
    game_date = datetime.now(_KST).date().isoformat()

    try:
        response = httpx.get(
            f"{settings.kbo_scraper_base_url}/pregame-preview",
            params={"game_date": game_date, "away_team": away_team, "home_team": home_team},
            timeout=30.0,
        )
        response.raise_for_status()
    except httpx.HTTPError:
        return _EMPTY_PREGAME_PREVIEW

    data = response.json()
    lineup_away = [LineupEntry(**e) for e in data.get("recentLineupAway") or []] or None
    lineup_home = [LineupEntry(**e) for e in data.get("recentLineupHome") or []] or None
    key_players_away = [KeyPlayer(**e) for e in data.get("keyPlayersAway") or []] or None
    key_players_home = [KeyPlayer(**e) for e in data.get("keyPlayersHome") or []] or None
    team_record_away = _parse_team_record(data.get("teamRecordAway"))
    team_record_home = _parse_team_record(data.get("teamRecordHome"))
    starter_away = _parse_starter_analysis(data.get("starterAway"))
    starter_home = _parse_starter_analysis(data.get("starterHome"))

    if is_a_home:
        return PregamePreview(
            lineup_home, lineup_away, key_players_home, key_players_away,
            team_record_home, team_record_away, starter_home, starter_away,
        )
    return PregamePreview(
        lineup_away, lineup_home, key_players_away, key_players_home,
        team_record_away, team_record_home, starter_away, starter_home,
    )


def _pregame_evidence_lines(brief: PregameBriefResponse) -> list[str]:
    """/api/pregame 구조화 응답을 근거 문장 목록으로 바꾼다(S15P21A503-696). 있는
    필드만 담고 없는 건 그냥 생략한다 - 사전요약이 항상 모든 필드를 채우는 건
    아니라서(예: 오늘 경기가 없으면 라인업·선발투수 분석 등은 전부 None)."""
    lines: list[str] = []
    for rank_info, recent_form, head_to_head, starter, lineup, key_players in (
        (brief.team_a, brief.recent_form_a, brief.head_to_head_a,
         brief.starter_analysis_a, brief.recent_lineup_a, brief.key_players_a),
        (brief.team_b, brief.recent_form_b, brief.head_to_head_b,
         brief.starter_analysis_b, brief.recent_lineup_b, brief.key_players_b),
    ):
        team = rank_info.team
        if rank_info.rank:
            lines.append(
                f"{team} 순위: {rank_info.rank}위 · {rank_info.w}승 {rank_info.l}패 "
                f"{rank_info.d}무 · 승률 {rank_info.wpct} · 게임차 {rank_info.gb}"
            )
        if recent_form:
            lines.append(f"{team} {recent_form}")
        if head_to_head:
            # "9승 0무 4패"처럼 레이블이 섞인 형식은 LLM이 숫자를 잘못 옮기는 경우가
            # 실측으로 확인됐다(4번 중 1번 오답) - S15P21A503-670이 이미 검증한
            # "승-패-무" 숫자 형식으로 통일해서 정확도를 높인다.
            w, d, l = head_to_head.replace("승", "-").replace("무", "-").replace("패", "").split("-")
            lines.append(f"{team} 시점 상대전적(승-패-무 순): {w.strip()}-{l.strip()}-{d.strip()}")
        if starter and starter.pitcher.player:
            p = starter.pitcher
            lines.append(f"{team} 오늘 선발투수: {p.player}, 시즌 {p.record}, 평균자책점 {p.era}")
        if lineup:
            order = ", ".join(f"{e.order}번 {e.position} {e.player}" for e in lineup)
            lines.append(f"{team} 최근 라인업: {order}")
        if key_players:
            kp = ", ".join(f"{k.category} {k.rank}위 {k.player}({k.value})" for k in key_players)
            lines.append(f"{team} 키플레이어: {kp}")
    return lines


def write_through_pregame_cache(game_id: str, brief: PregameBriefResponse) -> None:
    """사전요약을 근거 문장으로 바꿔 kbo-chatbot에 write-through 저장한다
    (S15P21A503-696). 실패해도 예외를 던지지 않는다(index_pregame_chunk 참고) -
    캐싱은 부가 기능이라 호출부(HTTP 응답이든 /qna 답변이든)를 막으면 안 된다."""
    lines = _pregame_evidence_lines(brief)
    if not lines:
        return
    text = "\n".join(lines)
    game_date = datetime.now(_KST).date().isoformat()
    index_pregame_chunk(game_id, text, game_date)


def _build_pregame_brief(team_a: str, team_b: str) -> PregameBriefResponse:
    """사전 정보 - 팀 순위·최근 5경기·팀간 상대전적·뉴스 요약(양 팀 각각). HTTP
    라우트(get_pregame_brief_route)와 qna_service의 캐시 미스 폴백이 공유하는
    순수 함수 - 이 함수 자체는 write-through 저장을 하지 않는다(호출부가 각자
    필요에 맞게 처리, 아래 라우트 참고)."""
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
    # Naver 오늘 경기 조회는 _fetch_starters()(선발투수 이름, 뉴스 요약용)에만
    # 필요하다 - _fetch_pregame_preview()는 더 이상 이 값을 안 쓴다(S15P21A503-790,
    # kbo-scraper 자체 스케줄로 홈/원정을 독립적으로 판단하도록 바꿨다 - Naver
    # 조회 실패가 kbo-scraper 프리뷰까지 함께 비게 만드는 결합을 없앴다).
    todays_game = _find_todays_game(team_a, team_b)
    starter_a, starter_b = _fetch_starters(team_a, team_b, todays_game)
    preview = _fetch_pregame_preview(team_a, team_b)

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
        recent_lineup_a=preview.lineup_a,
        recent_lineup_b=preview.lineup_b,
        key_players_a=preview.key_players_a,
        key_players_b=preview.key_players_b,
        team_record_a=preview.team_record_a,
        team_record_b=preview.team_record_b,
        starter_analysis_a=preview.starter_analysis_a,
        starter_analysis_b=preview.starter_analysis_b,
    )


@router.get("/api/pregame", response_model=PregameBriefResponse)
def get_pregame_brief(
    team_a: str, team_b: str, background_tasks: BackgroundTasks, game_id: str | None = None
) -> PregameBriefResponse:
    """사전 정보 - 팀 순위·최근 5경기·팀간 상대전적·뉴스 요약(양 팀 각각).

    game_id가 오면(BE가 하루 1번 이 API를 호출할 때, S15P21A503-696) 응답을 만든
    김에 kbo-chatbot에 write-through 저장한다 - 이러면 그 경기 상세 페이지의
    챗봇이 나중에 실제로 열렸을 때는 이미 캐시가 있어서 실시간 스크래핑 없이
    바로 답한다. 저장은 백그라운드 태스크로 돌려서 이 응답 자체가 그만큼
    느려지지 않는다(BE가 매일 정해진 시간에 호출하는 API라 응답 지연에 민감함)."""
    brief = _build_pregame_brief(team_a, team_b)
    if game_id:
        background_tasks.add_task(write_through_pregame_cache, game_id, brief)
    return brief
