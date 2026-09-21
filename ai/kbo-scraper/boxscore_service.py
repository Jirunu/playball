"""
경기 박스스코어(결승타/홈런/3루타/2루타/실책/병살타, 팀·이닝 구분) + AI 복기 요약.
기존 Kotlin BoxScoreScraper.kt / RecapService.kt를 Python(Playwright)으로 포팅한 것.
자세한 배경은 ai/kbo-scraper/docs/box-score-data-source.md 참고.

KBO의 GetScoreBoardScroll/GetBoxScoreScroll은 비공식 내부(ASMX) API라 curl로 직접 부르면
401이 난다 - 실제 브라우저로 렌더링하면서 페이지 자신이 호출하는 네트워크 응답을 가로채야
한다. Selenium이 아니라 Playwright를 쓰는 이유(Kotlin 쪽과 동일 - 네트워크 인터셉트 API가
훨씬 깔끔함).
"""

import json
import os
import re
import threading
from concurrent.futures import ThreadPoolExecutor
from pathlib import Path

from dotenv import dotenv_values
from openai import OpenAI

GAME_CENTER_URL = "https://www.koreabaseball.com/Schedule/GameCenter/Main.aspx"

_browser_lock = threading.Lock()
_browser = None
_playwright = None

# Playwright sync API는 자신을 시작(sync_playwright().start())한 OS 스레드에만 묶여 있다.
# FastAPI의 sync 라우트는 요청마다 anyio 스레드풀의 아무 워커에서나 실행되는데, 그 풀은
# 유휴 워커를 주기적으로 정리한다 - 브라우저를 최초로 띄운 스레드가 정리되고 나면 이후
# 어느 스레드에서 호출하든 "cannot switch to a different thread"로 깨진다(S15P21A503-770,
# 실측 재현). Playwright를 쓰는 모든 호출(scrape_box_score/scrape_pregame_preview)을 이
# 전용 단일 스레드로 고정해서, 브라우저가 항상 자신을 시작한 스레드에서만 쓰이도록 한다 -
# 이 스레드는 anyio 풀 소속이 아니라 프로세스 생존 기간 내내 유지된다.
scrape_executor = ThreadPoolExecutor(max_workers=1, thread_name_prefix="playwright-scraper")


def _get_browser():
    """Playwright 브라우저를 프로세스 전역에서 한 번만 띄워 재사용한다
    (schedule_server.py의 Selenium _get_driver()와 같은 패턴, S15P21A503-611) -
    브라우저 프로세스 기동이 무거운 작업이라 요청마다 새로 띄우면 낭비다.
    호출부는 반드시 scrape_executor를 통해서만 이 함수(및 이 함수가 반환한 브라우저)를
    써야 한다 - 위 scrape_executor 주석 참고."""
    global _browser, _playwright
    if _browser is None:
        with _browser_lock:
            if _browser is None:
                from playwright.sync_api import sync_playwright

                _playwright = sync_playwright().start()
                _browser = _playwright.chromium.launch(headless=True)
    return _browser

# Team.kt와 동일 (팀 짧은 이름 -> 전체 이름/KBO 레거시 코드)
TEAM_INFO = {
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

_PLAYER_NAME_RE = re.compile(r"^[가-힣]+")
_INNING_RE = re.compile(r"(\d+)회")
_ENTRY_SPLIT_RE = re.compile(r"(?<=\))\s+")

_ENV = {**os.environ, **dotenv_values(Path(__file__).resolve().parent.parent / ".env")}

_SYSTEM_PROMPT = """당신은 KBO(한국 프로야구) 경기 결과를 사후에 복기해주는 도우미입니다.

사용자 메시지로 주어지는 JSON은 이미 종료된 경기의 확정된 사실입니다. "events"는 이미 실제 경기
진행 순서(이닝 초→말, 낮은 회차→높은 회차)로 정렬된 이벤트 리스트이며, 각 이벤트는 {"team": 소속팀,
"halfInning": "N회초" 또는 "N회말"(null일 수 있음), "category": 이벤트 종류(결승타/홈런/3루타/2루타/
실책/병살타), "text": KBO 원문} 형태입니다.

반드시 지킬 규칙:
1. 주어진 JSON에 실제로 있는 사실만 근거로 서술합니다. 없는 이닝, 선수의 구체적 플레이, 스코어 변화
   시점 등을 추측하거나 지어내지 않습니다. text 안에 있는 상황 정보(아웃카운트, 주자 상황, 그
   플레이로 난 득점 수 등 - 예: "8회2점"은 그 안타로 2점을 냈다는 뜻)는 빠뜨리지 말고 살려서
   서술하되, text에 없는 상황 정보는 추측하지 않습니다.
2. events는 이미 시간순으로 정렬되어 있습니다. 특정 이벤트(예: 결승타)를 강조하고 싶어도 순서를
   재배열하지 말고 주어진 순서 그대로 서술하세요.
3. 선수 이름을 언급할 때마다 그 이벤트의 team 필드 값을 함께 명시하세요(예: "KIA의 나성범").
   앞 문장의 다른 팀 이름에 기대어 생략하거나, 문장 주어의 팀과 실제 이벤트의 team이 어긋나게
   서술하지 마세요.
4. 한쪽 팀 이벤트만 몰아서 서술하지 말고 실제 데이터 비중대로 양 팀을 균형 있게 다룹니다.
5. 병살타·실책처럼 상대적으로 덜 극적인 이벤트는, 문단이 이미 충분히 풍부하면 생략해도 됩니다 -
   결승타·홈런·득점으로 이어진 안타를 우선합니다.
6. 승패 예측·확률·추천 표현은 쓰지 않습니다.
7. 문어체로 자연스러운 5~8문장의 한 문단을 작성합니다. 항목을 나열하지 말고 이야기하듯 재구성합니다.
8. 마지막 문장은 반드시 최종 스코어와 승리 팀을 명시하며 마무리하세요. 예: "경기는 OO팀이
   8대6으로 승리하며 마무리됐다."
9. 빈 리스트이거나 값이 없는(null) 항목은 언급하지 않습니다.
10. 출력은 요약 문단 텍스트만 반환합니다. 다른 설명이나 JSON을 덧붙이지 않습니다.
11. 모든 문장의 종결어미는 "~했다"/"~였다"/"~이다" 같은 평서형으로 통일합니다.
   "~했습니다"/"~입니다" 같은 격식체(-습니다체)는 절대 쓰지 않습니다.
   예: "두산이 8회 초 역전 홈런으로 승기를 잡았다" (O) / "두산이 8회 초 역전
   홈런으로 승기를 잡았습니다" (X)"""

_VERIFY_SYSTEM_PROMPT = """주어진 "정답표"와 "복기_문단"을 비교해, 문단이 정답표에 있는 선수를
실제와 다른 팀 소속으로 서술한 경우를 찾으세요. 출력은 다음 JSON 스키마만 반환합니다:
{"mismatches": ["선수명1", ...]}. 문제가 없으면 "mismatches": []."""

# 격식체(-습니다체) 혼입 감지 - "~했다"체로 통일하라는 프롬프트 지시를 GMS가 매번
# 지키지는 않아서(실측), 한 번 걸리면 재생성한다(summary_service.py의 tone_filter와
# 같은 정규식 - kbo-scraper는 별도 배포 단위라 import로 공유하지 않는다). 완성형
# 한글에서 자모 단독 "ㅂ니다"는 매칭되지 않으므로(예: "입니다"의 ㅂ은 "입" 음절의
# 받침) "습니다"/"입니다"만 명시적으로 잡는다.
_POLITE_ENDING_PATTERN = re.compile(r"(습니다|입니다)")

# 로스터에서 선수를 못 찾아 team을 정할 근거가 없을 때 쓰는 값. LLM에게 이 값을
# 그대로 보여주면 "확인불가"를 팀 이름 자리의 평범한 단어로 여겨 문장에 그대로
# 인용해버리는 문제가 실측으로 확인돼(2026-09-11 KT vs 롯데), generate_recap()이
# LLM에 보내기 전에 이 값인 이벤트를 아예 제외한다(_known_team_events 참고).
_UNRESOLVED_TEAM = "확인불가"


def build_game_id(game_date: str, away_team: str, home_team: str, game_number: int = 1) -> str:
    """game_date: YYYY-MM-DD. 예: 20260801HHKT0"""
    yyyymmdd = game_date.replace("-", "")
    away_code = TEAM_INFO[away_team]["kboCode"]
    home_code = TEAM_INFO[home_team]["kboCode"]
    return f"{yyyymmdd}{away_code}{home_code}{game_number - 1}"


def _parse_etc_table(box_score_json: dict) -> dict:
    table_etc_raw = box_score_json.get("tableEtc")
    if not table_etc_raw:
        return {}
    table = json.loads(table_etc_raw)
    result = {}
    for row in table.get("rows", []):
        cells = row.get("row", [])
        if len(cells) >= 2:
            label = (cells[0].get("Text") or "").strip()
            value = (cells[1].get("Text") or "").strip()
            if label and value:
                result[label] = value
    return result


def _extract_roster_names(box_score_json: dict, index: int) -> set[str]:
    """arrHitter[index].table1 은 [타순, 포지션, 선수명] 3칸이 반복되는 타순표다."""
    arr_hitter = box_score_json.get("arrHitter")
    if not arr_hitter or len(arr_hitter) <= index:
        return set()
    table1_raw = arr_hitter[index].get("table1")
    if not table1_raw:
        return set()
    table = json.loads(table1_raw)
    cells = [
        (cell.get("Text") or "").strip()
        for row in table.get("rows", [])
        for cell in row.get("row", [])
    ]
    return {cells[i] for i in range(2, len(cells), 3) if i < len(cells) and cells[i]}


def _split_events(
    raw: str | None, away_team: str, home_team: str, away_roster: set[str], home_roster: set[str]
) -> list[dict]:
    if not raw:
        return []

    events = []
    for entry in _ENTRY_SPLIT_RE.split(raw):
        text = entry.strip()
        if not text:
            continue

        name_match = _PLAYER_NAME_RE.match(text)
        name = name_match.group(0) if name_match else None
        inning_match = _INNING_RE.search(text)
        inning = inning_match.group(1) if inning_match else None

        if name and name in away_roster:
            team = away_team
        elif name and name in home_roster:
            team = home_team
        else:
            team = _UNRESOLVED_TEAM

        if inning is None:
            half_inning = None
        elif team == away_team:
            half_inning = f"{inning}회초"
        elif team == home_team:
            half_inning = f"{inning}회말"
        else:
            half_inning = f"{inning}회"

        events.append({"team": team, "halfInning": half_inning, "text": text})

    return events


def scrape_box_score(
    game_date: str,
    away_team: str,
    home_team: str,
    away_score: int | None,
    home_score: int | None,
    game_number: int = 1,
) -> dict:
    game_id = build_game_id(game_date, away_team, home_team, game_number)
    yyyymmdd = game_date.replace("-", "")

    score_board_json: dict | None = None
    box_score_json: dict | None = None

    page = _get_browser().new_page()
    try:

        def handle_response(response):
            nonlocal score_board_json, box_score_json
            url = response.url
            try:
                if "GetScoreBoardScroll" in url:
                    score_board_json = response.json()
                elif "GetBoxScoreScroll" in url:
                    box_score_json = response.json()
            except Exception:
                pass

        page.on("response", handle_response)
        page.goto(f"{GAME_CENTER_URL}?gameDate={yyyymmdd}&gameId={game_id}&section=REVIEW")
        page.wait_for_timeout(3000)
    finally:
        page.close()

    if box_score_json is None:
        raise RuntimeError(f"박스스코어 응답을 받지 못했습니다 (gameId={game_id})")

    etc = _parse_etc_table(box_score_json)
    away_roster = _extract_roster_names(box_score_json, 0)
    home_roster = _extract_roster_names(box_score_json, 1)

    def events(label: str) -> list[dict]:
        return _split_events(etc.get(label), away_team, home_team, away_roster, home_roster)

    stadium = score_board_json.get("S_NM") if score_board_json else None

    return {
        "gameId": game_id,
        "awayTeam": away_team,
        "homeTeam": home_team,
        "awayScore": away_score,
        "homeScore": home_score,
        "stadium": stadium,
        "gameWinningHit": events("결승타"),
        "homeRuns": events("홈런"),
        "triples": events("3루타"),
        "doubles": events("2루타"),
        "errors": events("실책"),
        "doublePlays": events("병살타"),
    }


def _known_team_events(events: list[dict]) -> list[dict]:
    """team을 확정하지 못한 이벤트는 LLM에 보내지 않는다 - team 필드에 그대로
    남아있으면 "확인불가"라는 내부 표시 문자열을 팀 이름으로 착각해 문장에
    그대로 인용해버린다(실측). 이 이벤트가 담고 있던 사실(예: 어느 선수의
    실책)은 복기 문단에서 아예 언급되지 않는다 - 팀을 특정할 수 없는 사실을
    억지로 서술하는 것보다 안전하다."""
    return [event for event in events if event.get("team") != _UNRESOLVED_TEAM]


_EVENT_CATEGORY_LABELS = {
    "gameWinningHit": "결승타",
    "homeRuns": "홈런",
    "triples": "3루타",
    "doubles": "2루타",
    "errors": "실책",
    "doublePlays": "병살타",
}


def _half_inning_sort_key(event: dict) -> tuple[int, int]:
    """halfInning("8회초"/"6회말")을 (이닝, 초=0/말=1) 정렬키로 바꾼다. 이닝을
    특정할 수 없는 이벤트(None)는 맨 뒤로 보낸다 - 시간 정보가 없는 것을 억지로
    앞뒤 어딘가에 끼워 넣지 않는다. 이 시점의 이벤트는 이미 _known_team_events()를
    거쳐 team이 확정돼 있으므로, halfInning은 항상 "N회초"/"N회말"/None 중
    하나다(팀 미상일 때만 나오는 "N회" 형태는 이미 제외됨)."""
    half_inning = event.get("halfInning")
    match = re.match(r"(\d+)회(초|말)", half_inning) if half_inning else None
    if not match:
        return (999, 0)
    return (int(match.group(1)), 0 if match.group(2) == "초" else 1)


def _chronological_events(box_score: dict) -> list[dict]:
    """카테고리별로 나뉜 이벤트를 팀 미상 제외 후 이닝 순서로 병합한다 - LLM이
    이벤트 순서를 스스로 재구성하지 않고 실제 경기 흐름대로만 서술하도록
    강제한다(S15P21A503-825 - 카테고리 순서(결승타→홈런→…)를 그대로 따라가서
    복기 문단의 이닝 언급 순서가 실제 경기 흐름과 어긋나는 문제가 실측됨)."""
    merged = [
        {**event, "category": label}
        for key, label in _EVENT_CATEGORY_LABELS.items()
        for event in _known_team_events(box_score[key])
    ]
    return sorted(merged, key=_half_inning_sort_key)


def _player_team_truth(events: list[dict]) -> dict[str, str]:
    """이벤트 리스트에서 선수명 -> team 정답표를 만든다. 팀 오귀속 검증
    (_team_mismatches)의 근거 자료로 쓴다(S15P21A503-834)."""
    truth: dict[str, str] = {}
    for event in events:
        match = _PLAYER_NAME_RE.match(event["text"])
        if match:
            truth[match.group(0)] = event["team"]
    return truth


def _team_mismatches(client: OpenAI, model: str, recap: str, truth: dict[str, str]) -> list[str]:
    """생성된 복기 문단이 정답표(_player_team_truth)와 다르게 선수를 서술했는지
    LLM으로 재확인한다(S15P21A503-834). 정규식 대신 LLM 판정을 쓴 이유: 대명사·
    생략된 주어 등 자연어 변주가 많아 결정론적 매칭으로는 신뢰도 있게 못 잡는다고
    판단함. 정답표가 비어 있으면(선수명을 하나도 못 뽑은 경우) 호출 자체를 생략한다."""
    if not truth:
        return []
    user_content = json.dumps({"정답표": truth, "복기_문단": recap}, ensure_ascii=False)
    response = client.chat.completions.create(
        model=model,
        messages=[
            {"role": "system", "content": _VERIFY_SYSTEM_PROMPT},
            {"role": "user", "content": user_content},
        ],
        response_format={"type": "json_object"},
    )
    content = response.choices[0].message.content
    if not content:
        return []
    try:
        return json.loads(content).get("mismatches") or []
    except json.JSONDecodeError:
        return []


def generate_recap(box_score: dict) -> str:
    api_key = _ENV.get("GMS_API_KEY")
    base_url = _ENV.get("GMS_BASE_URL", "https://gms.ssafy.io/gmsapi/api.openai.com/v1")
    model = _ENV.get("GMS_MODEL", "gpt-4.1-mini")

    if not api_key:
        return "GMS_API_KEY가 설정되지 않아 요약을 생성할 수 없다."

    client = OpenAI(api_key=api_key, base_url=base_url)

    events = _chronological_events(box_score)
    truth = _player_team_truth(events)
    user_content = json.dumps(
        {
            "awayTeam": box_score["awayTeam"],
            "homeTeam": box_score["homeTeam"],
            "awayScore": box_score["awayScore"],
            "homeScore": box_score["homeScore"],
            "stadium": box_score["stadium"],
            "events": events,
        },
        ensure_ascii=False,
    )

    def _call() -> str | None:
        response = client.chat.completions.create(
            model=model,
            messages=[
                {"role": "system", "content": _SYSTEM_PROMPT},
                {"role": "user", "content": user_content},
            ],
        )
        content = response.choices[0].message.content
        return content.strip() if content else None

    try:
        recap = _call()
        if recap is not None and _POLITE_ENDING_PATTERN.search(recap):
            recap = _call()
        # 팀 오귀속은 프롬프트 지시만으로 안정적으로 안 지켜짐이 실측됨(S15P21A503-834) -
        # 격식체 검증과 같은 패턴으로 1회만 재생성한다(재검증은 안 함 - 같은 문제가
        # 반복될 위험보다 무한 재생성을 피하는 쪽을 우선함, S15P21A503-576과 동일 원칙).
        if recap is not None and _team_mismatches(client, model, recap, truth):
            recap = _call()
        return recap if recap is not None else "요약 생성에 실패했다 (빈 응답)."
    except Exception as e:
        return f"요약 생성 실패: {e}"
