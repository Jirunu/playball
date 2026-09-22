"""
KBO 경기 일정/결과를 실시간으로 조회하는 가벼운 FastAPI 서버.
기존 Kotlin/Spring Boot kbo-scraper 앱의 "경기 일정" 기능을 대체하는 Python 버전
(개발용 통합 대시보드의 "일정" 탭에서 사용). 박스스코어/AI 복기는 스코프에서 뺐음 -
필요해지면 별도로 추가.

KBO 사이트(Schedule/Schedule.aspx)를 매 요청마다 긁는 대신, (연,월) 단위로 캐싱해서
같은 달 안의 여러 날짜 조회는 재사용한다.

실행: python schedule_server.py (http://localhost:8020)
"""

import re
import sys
import threading
import time
from datetime import datetime, timedelta
from zoneinfo import ZoneInfo

if sys.stdout.encoding and sys.stdout.encoding.lower() != "utf-8":
    sys.stdout.reconfigure(encoding="utf-8")

from bs4 import BeautifulSoup
from fastapi import FastAPI, HTTPException
from fastapi.middleware.cors import CORSMiddleware
from selenium import webdriver
from selenium.webdriver.common.by import By
from selenium.webdriver.support.ui import Select, WebDriverWait
from selenium.webdriver.support import expected_conditions as EC

BASE_URL = "https://www.koreabaseball.com/Schedule/Schedule.aspx"
CACHE_TTL_SECONDS = 120

# 컨테이너 시스템 타임존이 뭐든(EC2 호스트는 KST여도 컨테이너는 TZ 환경변수가
# 없어 UTC로 도는 경우가 흔함) 항상 한국 날짜 기준으로 "오늘"을 계산하기 위해
# 명시적으로 KST를 지정한다(ai/server의 S15P21A503-560과 동일한 이유).
_KST = ZoneInfo("Asia/Seoul")

# 팀 순위는 경기 결과에 따라 하루 한 번 정도만 바뀌므로 일정 캐시(120초)보다 훨씬 길게 잡는다.
TEAMRANK_SEASON = 2026
TEAMRANK_CACHE_TTL_SECONDS = 6 * 60 * 60

app = FastAPI(title="kbo-schedule (dev)")
app.add_middleware(
    CORSMiddleware,
    allow_origins=["*"],
    allow_methods=["*"],
    allow_headers=["*"],
)

_driver_lock = threading.Lock()
_driver = None

_cache: dict[tuple[int, int], tuple[float, list[dict]]] = {}
_teamrank_cache: tuple[float, dict] | None = None


def _get_driver():
    global _driver
    if _driver is None:
        options = webdriver.ChromeOptions()
        options.add_argument("--headless=new")
        options.add_argument("--disable-gpu")
        options.add_argument("--window-size=1920,1080")
        options.add_argument("--no-sandbox")
        options.add_argument("--disable-dev-shm-usage")
        _driver = webdriver.Chrome(options=options)
    return _driver


def _select(driver, element_id, value):
    element = WebDriverWait(driver, 10).until(
        EC.presence_of_element_located((By.ID, element_id))
    )
    Select(element).select_by_value(value)
    time.sleep(1)


def _parse_game_cell(cell) -> dict:
    spans = cell.find_all("span", recursive=False)
    em = cell.find("em")
    away_team = spans[0].get_text(strip=True) if spans else None
    home_team = spans[-1].get_text(strip=True) if spans else None

    away_score = None
    home_score = None
    if em is not None:
        em_spans = em.find_all("span")
        if len(em_spans) == 3:
            away_score = em_spans[0].get_text(strip=True)
            home_score = em_spans[2].get_text(strip=True)

    return {
        "awayTeam": away_team,
        "homeTeam": home_team,
        "awayScore": int(away_score) if away_score and away_score.isdigit() else None,
        "homeScore": int(home_score) if home_score and home_score.isdigit() else None,
    }


def _scrape_month(year: int, month: int) -> list[dict]:
    driver = _get_driver()

    with _driver_lock:
        driver.get(BASE_URL)
        _select(driver, "ddlYear", str(year))
        _select(driver, "ddlMonth", f"{month:02d}")

        soup = BeautifulSoup(driver.page_source, "html.parser")
        table = soup.select_one("table")
        if table is None:
            raise RuntimeError("일정 테이블을 찾지 못했습니다.")

        games = []
        current_date = None

        for tr in table.select("tbody tr"):
            tds = tr.find_all("td")

            if len(tds) == 9:
                date_text = tds[0].get_text(strip=True)
                m = re.match(r"(\d{2})\.(\d{2})", date_text)
                if m:
                    current_date = f"{year}-{m.group(1)}-{m.group(2)}"
                offset = 1
            elif len(tds) == 8:
                offset = 0
            else:
                continue

            if current_date is None:
                continue

            game_time = tds[offset].get_text(strip=True)
            game = _parse_game_cell(tds[offset + 1])
            stadium = tds[offset + 6].get_text(strip=True)
            note = tds[offset + 7].get_text(strip=True)

            if not game["awayTeam"] or not game["homeTeam"]:
                continue

            if "취소" in note:
                status = "취소"
            elif game["awayScore"] is not None:
                status = "완료"
            else:
                status = "예정"

            games.append({
                "date": current_date,
                "time": game_time,
                "awayTeam": game["awayTeam"],
                "homeTeam": game["homeTeam"],
                "awayScore": game["awayScore"],
                "homeScore": game["homeScore"],
                "stadium": stadium,
                "status": status,
                "note": note if note != "-" else None,
            })

        return games


def _get_month_games(year: int, month: int) -> list[dict]:
    key = (year, month)
    cached = _cache.get(key)
    now = time.time()
    if cached and now - cached[0] < CACHE_TTL_SECONDS:
        return cached[1]

    games = _scrape_month(year, month)
    _cache[key] = (now, games)
    return games


@app.get("/schedule-today")
def get_today_schedule():
    """당일 경기 목록. 월요일 등 휴식일이면 games가 빈 배열로 온다(정상 - 에러 아님)."""
    today_date = datetime.now(_KST).date()
    today = today_date.isoformat()
    games = [g for g in _get_month_games(today_date.year, today_date.month) if g["date"] == today]
    return {"date": today, "count": len(games), "games": games}


@app.get("/schedule-latest-result")
def get_latest_result():
    """직전 경기 결과. 어제부터 거슬러 올라가며 실제 경기(완료)가 있었던 가장 최근 날짜를
    찾는다 - 어제가 월요일(휴식일)이면 자동으로 일요일로 넘어간다."""
    d = datetime.now(_KST).date() - timedelta(days=1)

    for _ in range(14):
        games = [g for g in _get_month_games(d.year, d.month) if g["date"] == d.isoformat()]
        if any(g["status"] == "완료" for g in games):
            return {"date": d.isoformat(), "count": len(games), "games": games}
        d -= timedelta(days=1)

    return {"date": None, "count": 0, "games": []}


@app.get("/boxscore")
def get_boxscore(game_date: str, away_team: str, home_team: str, away_score: int, home_score: int):
    from boxscore_service import scrape_box_score, scrape_executor

    try:
        return scrape_executor.submit(
            scrape_box_score, game_date, away_team, home_team, away_score, home_score
        ).result()
    except Exception as e:
        raise HTTPException(status_code=502, detail=f"박스스코어 조회 실패: {e}")


@app.get("/pregame-preview")
def get_pregame_preview(game_date: str, away_team: str, home_team: str):
    from boxscore_service import scrape_executor
    from pregame_preview_service import scrape_pregame_preview

    try:
        return scrape_executor.submit(scrape_pregame_preview, game_date, away_team, home_team).result()
    except Exception as e:
        raise HTTPException(status_code=502, detail=f"사전 요약 라인업/키플레이어 조회 실패: {e}")


def _get_teamrank() -> dict:
    """팀 순위·상대전적을 TTL 캐시로 조회한다. ai/server의 /api/pregame이 실시간으로
    호출하는 대상 - S15P21A503-429 참고 (예전엔 정적 파일이었으나 배포 이미지에
    포함되지 않아 EC2에서 동작하지 않았다)."""
    global _teamrank_cache
    from kbo_teamrank import collect_current_season

    now = time.time()
    if _teamrank_cache and now - _teamrank_cache[0] < TEAMRANK_CACHE_TTL_SECONDS:
        return _teamrank_cache[1]

    data = collect_current_season(TEAMRANK_SEASON)
    _teamrank_cache = (now, data)
    return data


@app.get("/teamrank")
def get_teamrank():
    try:
        return _get_teamrank()
    except Exception as e:
        raise HTTPException(status_code=502, detail=f"팀 순위 조회 실패: {e}")


@app.post("/recap")
def post_recap(box_score: dict):
    from boxscore_service import generate_recap

    return {"summary": generate_recap(box_score)}


@app.get("/schedule/{target_date}")
def get_schedule(target_date: str):
    """target_date: YYYY-MM-DD"""
    try:
        parsed = datetime.strptime(target_date, "%Y-%m-%d").date()
    except ValueError:
        raise HTTPException(status_code=400, detail="날짜는 YYYY-MM-DD 형식이어야 합니다.")

    games = _get_month_games(parsed.year, parsed.month)
    day_games = [g for g in games if g["date"] == target_date]
    return {"date": target_date, "count": len(day_games), "games": day_games}


@app.get("/schedule")
def get_recent_schedule(days: int = 3):
    """오늘 기준 최근 N일(오늘 포함, 과거 방향) 일정을 한 번에 반환."""
    today = datetime.now(_KST).date()
    result = []
    seen_months = set()

    for i in range(days):
        d = today - timedelta(days=i)
        if (d.year, d.month) not in seen_months:
            seen_months.add((d.year, d.month))
        games = _get_month_games(d.year, d.month)
        result.extend(g for g in games if g["date"] == d.isoformat())

    return {"days": days, "count": len(result), "games": result}


@app.get("/recent-games")
def get_recent_games(team: str, count: int = 5):
    """지정한 팀의 최근 완료 경기를 최대 count개(기본 5개), 날짜 역순으로 반환한다.
    시즌 초반이라 count개가 안 쌓였으면 있는 만큼만 반환한다(에러 아님)."""
    collected: list[dict] = []
    d = datetime.now(_KST).date()

    for _ in range(6):  # 최대 6개월 거슬러 올라감 (시즌 중이면 충분)
        games = _get_month_games(d.year, d.month)
        collected.extend(
            g for g in games
            if g["status"] == "완료" and team in (g["awayTeam"], g["homeTeam"])
        )
        if len(collected) >= count:
            break
        d = d.replace(day=1) - timedelta(days=1)

    collected.sort(key=lambda g: (g["date"], g["time"]), reverse=True)
    top = collected[:count]
    return {"team": team, "count": len(top), "games": top}


from pathlib import Path as _Path

from fastapi.staticfiles import StaticFiles as _StaticFiles

_STATIC_DIR = _Path(__file__).resolve().parent / "static"
if _STATIC_DIR.exists():
    app.mount("/", _StaticFiles(directory=str(_STATIC_DIR), html=True), name="static")


if __name__ == "__main__":
    import uvicorn

    uvicorn.run(app, host="0.0.0.0", port=8020)
