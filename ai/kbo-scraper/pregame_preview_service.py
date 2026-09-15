"""사전 요약용 "최근 라인업"·"키플레이어" - KBO 게임센터 "프리뷰" 탭.
자세한 배경은 ai/kbo-scraper/docs/pregame-preview-data-source.md 참고.

박스스코어와 같은 내부(ASMX) API 계열(GetLineUpAnalysis/GetTeamKeyPlayer)이라 같은
방식(Playwright로 렌더링하며 네트워크 응답 가로채기)을 쓴다 - boxscore_service.py의
GAME_CENTER_URL·build_game_id를 그대로 재사용한다.
"""

import json
import re

from boxscore_service import GAME_CENTER_URL, build_game_id

_BR_RE = re.compile(r"<br\s*/?>", re.IGNORECASE)
_TAG_RE = re.compile(r"<[^>]+>")
_NAME_RE = re.compile(r"class='name'>([^<]*)")
_RATE_RE = re.compile(r"class='rate'>([^<]*)")
_DATE_RE = re.compile(r"class='date'>([^<]*)")
_RECORD_RE = re.compile(r"class='record'>(.*?)</div>", re.DOTALL)
_STYLE_RE = re.compile(r"class='style'>([^<]*)")
_TEAM_NAME_RE = re.compile(r"<span>([^<]+)</span>")

_KEY_PLAYER_CATEGORY_MAP = {
    "승리기여": "win_contribution",
    "타율": "avg",
    "OPS": "ops",
}


def _html_lines(html: str | None) -> list[str]:
    """<br>로 줄바꿈된 셀 HTML을 줄 단위 평문 리스트로 바꾼다."""
    text = _BR_RE.sub("\n", html or "")
    text = _TAG_RE.sub("", text)
    return [line.strip() for line in text.split("\n") if line.strip()]


def _parse_key_player_cell(html: str | None) -> dict | None:
    """키플레이어 셀 HTML을 파싱한다. 1위 행과 2/3위 행이 마크업이 서로 달라서
    (1위는 <div class='no1-cell'>로 감싸고 종목에 따라 <span class='record'>가
    추가로 붙음, 2/3위는 <div class='no-cell'>로 더 단순함) 줄바꿈 기준이 아니라
    class 속성을 앵커로 값을 뽑는다 - 두 마크업 모두에서 동작한다."""
    if not html:
        return None
    name_m = _NAME_RE.search(html)
    if not name_m:
        return None

    rate_m = _RATE_RE.search(html)
    date_m = _DATE_RE.search(html)
    record_m = _RECORD_RE.search(html)

    value = (rate_m.group(1).strip() if rate_m else "")
    if date_m:
        value = f"{value} {date_m.group(1).strip()}".strip()

    detail = None
    if record_m:
        detail = _BR_RE.sub(" ", record_m.group(1))
        detail = _TAG_RE.sub("", detail)
        detail = re.sub(r"\s+", " ", detail).strip()

    return {
        "player": name_m.group(1).strip(),
        "value": value or None,
        "detail": detail,
    }


def _to_float(text: str | None) -> float | None:
    if text is None:
        return None
    try:
        return float(text)
    except ValueError:
        return None


def _to_int(text: str | None) -> int | None:
    if text is None:
        return None
    try:
        return int(text)
    except ValueError:
        return None


def _parse_lineup_table(raw: str | None) -> list[dict]:
    """GetLineUpAnalysis의 팀별 라인업 테이블(이중 인코딩 JSON 문자열)을 파싱한다.
    각 행: [타순, 포지션, 선수명, WAR]."""
    if not raw:
        return []
    table = json.loads(raw)
    entries = []
    for row in table.get("rows", []):
        cells = row.get("row", [])
        if len(cells) < 4:
            continue
        order_text = (cells[0].get("Text") or "").strip()
        try:
            order = int(order_text)
        except ValueError:
            continue
        entries.append(
            {
                "order": order,
                "position": (cells[1].get("Text") or "").strip(),
                "player": (cells[2].get("Text") or "").strip(),
                "war": _to_float(cells[3].get("Text")),
            }
        )
    return entries


def _parse_key_players(lineup_json: dict | None) -> tuple[list[dict], list[dict]]:
    """GetTeamKeyPlayer 응답(단일 테이블, 9행 = 3 카테고리 x 3순위)을 팀별로 나눈다.
    5칸짜리 행이 새 카테고리 시작(첫 칸이 라벨), 4칸짜리 행은 직전 카테고리를 잇는다."""
    away_players: list[dict] = []
    home_players: list[dict] = []
    if not lineup_json:
        return away_players, home_players

    current_category = None
    for row in lineup_json.get("rows", []):
        cells = row.get("row", [])
        if len(cells) == 5:
            label_lines = _html_lines(cells[0].get("Text"))
            label = "".join(label_lines)
            current_category = next(
                (v for k, v in _KEY_PLAYER_CATEGORY_MAP.items() if k in label), None
            )
            rank_text, away_html, _, home_html = (c.get("Text") for c in cells[1:])
        elif len(cells) == 4:
            rank_text, away_html, _, home_html = (c.get("Text") for c in cells)
        else:
            continue

        if current_category is None:
            continue

        for target, html in ((away_players, away_html), (home_players, home_html)):
            cell = _parse_key_player_cell(html)
            if cell is None:
                continue
            target.append({"category": current_category, "rank": rank_text, **cell})

    return away_players, home_players


def _parse_team_record(record_json: dict | None) -> tuple[dict | None, dict | None]:
    """GetTeamRecord 응답(2행 = 원정/홈 팀 성적 비교)을 파싱한다. 열 순서:
    [팀 카드, 시즌 성적, 최근5경기, 평균자책점, 타율, 평균득점, 평균실점]."""
    if not record_json:
        return None, None
    rows = record_json.get("rows", [])
    if len(rows) < 2:
        return None, None

    def parse(row: dict) -> dict:
        cells = [c.get("Text") for c in row.get("row", [])]
        name_m = _TEAM_NAME_RE.search(cells[0] or "")
        return {
            "team": name_m.group(1) if name_m else None,
            "seasonRecord": cells[1],
            "recentForm": cells[2],
            "era": _to_float(cells[3]),
            "avg": _to_float(cells[4]),
            "avgRunsScored": _to_float(cells[5]),
            "avgRunsAllowed": _to_float(cells[6]),
        }

    return parse(rows[0]), parse(rows[1])


_PITCHER_STAT_KEYS = ("era", "war", "games", "avgInnings", "qs", "whip")


def _parse_pitcher_record(record_json: dict | None) -> tuple[dict | None, dict | None]:
    """GetPitcherRecordAnalysis 응답(2행 = 원정/홈 선발투수)을 파싱한다. 열 순서:
    [투수 카드, 평균자책점, WAR, 경기, 선발평균이닝, QS, WHIP](headers로 실측 확인)."""
    if not record_json:
        return None, None
    rows = record_json.get("rows", [])
    if len(rows) < 2:
        return None, None

    def parse(row: dict) -> dict:
        cells = [c.get("Text") for c in row.get("row", [])]
        html = cells[0] or ""
        name_m = _NAME_RE.search(html)
        style_m = _STYLE_RE.search(html)
        record_m = _RECORD_RE.search(html)
        record = None
        if record_m:
            record = _BR_RE.sub(" ", record_m.group(1))
            record = _TAG_RE.sub("", record)
            record = re.sub(r"\s+", " ", record).strip()

        stats = dict(zip(_PITCHER_STAT_KEYS, cells[1:], strict=False))
        return {
            "player": name_m.group(1).strip() if name_m else None,
            "style": style_m.group(1).strip() if style_m else None,
            "record": record,
            "era": _to_float(stats.get("era")),
            "war": _to_float(stats.get("war")),
            "games": _to_int(stats.get("games")),
            "avgInnings": _to_float(stats.get("avgInnings")),
            "qs": _to_int(stats.get("qs")),
            "whip": _to_float(stats.get("whip")),
        }

    return parse(rows[0]), parse(rows[1])


def _parse_pitch_kinds(pitch_json: dict | None) -> tuple[list[dict], list[dict]]:
    """GetPitKindAnalysis 응답(투수당 3행: [이름, "&nbsp;", 구종1..4], [구사비율
    라벨, 비율1..4], [평균구속 라벨, 구속1..4])을 투수별 구종 리스트로 바꾼다."""
    if not pitch_json:
        return [], []
    rows = pitch_json.get("rows", [])
    pitchers: list[list[dict]] = []
    for i in range(0, len(rows) - 2, 3):
        name_row = [c.get("Text") for c in rows[i].get("row", [])]
        pct_row = [c.get("Text") for c in rows[i + 1].get("row", [])]
        speed_row = [c.get("Text") for c in rows[i + 2].get("row", [])]
        pitch_types = name_row[2:]
        pcts = pct_row[1:]
        speeds = speed_row[1:]
        pitches = [
            {"type": t, "usageRate": p, "avgSpeed": s}
            for t, p, s in zip(pitch_types, pcts, speeds, strict=False)
        ]
        pitchers.append(pitches)

    if len(pitchers) < 2:
        return [], []
    return pitchers[0], pitchers[1]


def scrape_pregame_preview(
    game_date: str, away_team: str, home_team: str, game_number: int = 1
) -> dict:
    from playwright.sync_api import sync_playwright

    game_id = build_game_id(game_date, away_team, home_team, game_number)
    yyyymmdd = game_date.replace("-", "")

    lineup_json: list | None = None
    key_player_json: dict | None = None
    team_record_json: dict | None = None
    pitcher_record_json: dict | None = None
    pitch_kind_json: dict | None = None

    with sync_playwright() as p:
        browser = p.chromium.launch(headless=True)
        page = browser.new_page()

        def handle_response(response):
            nonlocal lineup_json, key_player_json, team_record_json, pitcher_record_json, pitch_kind_json
            url = response.url
            try:
                if "GetLineUpAnalysis" in url:
                    lineup_json = response.json()
                elif "GetTeamKeyPlayer" in url:
                    key_player_json = response.json()
                elif "GetTeamRecord" in url:
                    team_record_json = response.json()
                elif "GetPitcherRecordAnalysis" in url:
                    pitcher_record_json = response.json()
                elif "GetPitKindAnalysis" in url:
                    pitch_kind_json = response.json()
            except Exception:
                pass

        page.on("response", handle_response)
        page.goto(f"{GAME_CENTER_URL}?gameDate={yyyymmdd}&gameId={game_id}&section=PREVIEW")
        page.wait_for_timeout(2000)
        # URL 쿼리(section=PREVIEW)만으로는 서브탭 자체가 렌더링되지 않는다 - "프리뷰"
        # 탭을 한 번 더 클릭해야 서브탭(선발투수 전력분석/팀 전력비교/라인업 분석)이
        # 나타난다(실측). 그중 "라인업 분석"/"팀 전력비교"는 기본 탭이 아니라 직접
        # 클릭해야 그 API가 호출된다(기본 탭 "선발투수 전력분석"은 로드만으로 자동 호출).
        page.click("a:has-text('프리뷰')")
        page.wait_for_timeout(1000)
        page.click("text=팀 전력비교")
        page.wait_for_timeout(1500)
        page.click("text=라인업 분석")
        page.wait_for_timeout(1500)
        browser.close()

    away_lineup: list[dict] = []
    home_lineup: list[dict] = []
    if lineup_json:
        # 응답은 5칸 배열: [0]=확정 여부, [1]/[2]=팀 메타, [3]/[4]=팀별 라인업 테이블
        # (이중 인코딩 JSON 문자열). 순서는 게임 메타([1]/[2])와 같은 순서로 대응한다.
        confirmed = bool(lineup_json[0][0].get("LINEUP_CK"))
        team_1 = lineup_json[1][0].get("T_ID")
        table_1 = _parse_lineup_table(lineup_json[3][0])
        table_2 = _parse_lineup_table(lineup_json[4][0])
        from boxscore_service import TEAM_INFO

        away_code = TEAM_INFO[away_team]["kboCode"]
        if team_1 == away_code:
            away_lineup, home_lineup = table_1, table_2
        else:
            away_lineup, home_lineup = table_2, table_1
    else:
        confirmed = False

    away_key_players, home_key_players = _parse_key_players(key_player_json)
    team_record_away, team_record_home = _parse_team_record(team_record_json)
    pitcher_away, pitcher_home = _parse_pitcher_record(pitcher_record_json)
    pitches_away, pitches_home = _parse_pitch_kinds(pitch_kind_json)

    return {
        "gameId": game_id,
        "lineupConfirmed": confirmed,
        "recentLineupAway": away_lineup,
        "recentLineupHome": home_lineup,
        "keyPlayersAway": away_key_players,
        "keyPlayersHome": home_key_players,
        "teamRecordAway": team_record_away,
        "teamRecordHome": team_record_home,
        "starterAway": {"pitcher": pitcher_away, "pitches": pitches_away} if pitcher_away else None,
        "starterHome": {"pitcher": pitcher_home, "pitches": pitches_home} if pitcher_home else None,
    }
