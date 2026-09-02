import json
import time
from pathlib import Path
from urllib.parse import urljoin

from bs4 import BeautifulSoup
from selenium import webdriver
from selenium.webdriver.common.by import By
from selenium.webdriver.support.ui import Select, WebDriverWait
from selenium.webdriver.support import expected_conditions as EC


# ============================================
# 설정
# ============================================

BASE_URL = (
    "https://www.koreabaseball.com/"
    "Record/Player/PitcherBasic/Basic1.aspx"
)

SEASON = 2026

DATASET_DIR = Path(__file__).resolve().parent.parent / "dataset"
DATASET_DIR.mkdir(parents=True, exist_ok=True)
OUTPUT_FILE = str(DATASET_DIR / f"kbo_{SEASON}_pitcher.json")

# KBO 10개 구단
TEAMS = [
    "KIA",
    "LG",
    "두산",
    "삼성",
    "SSG",
    "KT",
    "롯데",
    "한화",
    "NC",
    "키움",
]


# ============================================
# Selenium Driver
# ============================================

def create_driver():
    options = webdriver.ChromeOptions()

    # 브라우저 화면을 띄우지 않으려면 주석 해제
    options.add_argument("--headless=new")

    options.add_argument("--disable-gpu")
    options.add_argument("--window-size=1920,1080")
    options.add_argument("--no-sandbox")
    options.add_argument("--disable-dev-shm-usage")

    return webdriver.Chrome(options=options)


# ============================================
# 시즌 선택
# ============================================

def select_season(driver, season):

    selector = (
        "#cphContents_cphContents_cphContents_"
        "ddlSeason_ddlSeason"
    )

    element = WebDriverWait(driver, 10).until(
        EC.presence_of_element_located(
            (By.CSS_SELECTOR, selector)
        )
    )

    Select(element).select_by_value(str(season))

    time.sleep(1)


# ============================================
# 팀 선택
# ============================================

def select_team(driver, team):

    selector = (
        "#cphContents_cphContents_cphContents_"
        "ddlTeam_ddlTeam"
    )

    element = WebDriverWait(driver, 10).until(
        EC.presence_of_element_located(
            (By.CSS_SELECTOR, selector)
        )
    )

    Select(element).select_by_visible_text(team)

    time.sleep(1)


# ============================================
# 투수 기록 파싱
# ============================================

def parse_players(driver):

    soup = BeautifulSoup(
        driver.page_source,
        "html.parser"
    )

    table = soup.select_one("table.tData01.tt")

    if table is None:
        raise RuntimeError(
            "투수 기록 테이블을 찾지 못했습니다."
        )

    players = []

    for tr in table.select("tbody tr"):

        tds = tr.find_all("td")

        # 순위 ~ WHIP까지 19개
        if len(tds) != 19:
            continue

        # ----------------------------------------
        # 선수 정보
        # ----------------------------------------

        player_link = tds[1].find("a")

        player_id = None
        player_url = None

        if player_link:

            href = player_link.get("href", "")

            if "playerId=" in href:
                player_id = href.split(
                    "playerId="
                )[1]

            player_url = urljoin(
                "https://www.koreabaseball.com",
                href
            )

        # ----------------------------------------
        # 선수 기록
        # ----------------------------------------

        player = {
            "rank": tds[0].get_text(strip=True),

            "player_id": player_id,

            "player_name": tds[1].get_text(strip=True),

            "team": tds[2].get_text(strip=True),

            "era": tds[3].get_text(strip=True),
            "g": tds[4].get_text(strip=True),
            "w": tds[5].get_text(strip=True),
            "l": tds[6].get_text(strip=True),
            "sv": tds[7].get_text(strip=True),
            "hld": tds[8].get_text(strip=True),
            "wpct": tds[9].get_text(strip=True),
            "ip": tds[10].get_text(strip=True),
            "h": tds[11].get_text(strip=True),
            "hr": tds[12].get_text(strip=True),
            "bb": tds[13].get_text(strip=True),
            "hbp": tds[14].get_text(strip=True),
            "so": tds[15].get_text(strip=True),
            "r": tds[16].get_text(strip=True),
            "er": tds[17].get_text(strip=True),
            "whip": tds[18].get_text(strip=True),

            "player_url": player_url
        }

        players.append(player)

    return players


# ============================================
# 특정 팀 기록 가져오기
# ============================================

def get_team_records(driver, season, team):

    print()
    print("=" * 50)
    print(f"[{team}] 투수 기록 수집 시작")
    print("=" * 50)

    # 페이지 접속

    driver.get(BASE_URL)

    # 시즌 선택
    print(f"[{team}] 시즌 선택: {season}")

    select_season(
        driver,
        season
    )

    # 팀 선택
    print(f"[{team}] 팀 선택")

    select_team(
        driver,
        team
    )

    # 데이터 파싱
    print(f"[{team}] 데이터 파싱 중...")

    players = parse_players(driver)

    print(
        f"[{team}] 수집 완료: "
        f"{len(players)}명"
    )

    return players


# ============================================
# 전체 팀 수집
# ============================================

def get_all_teams_records(season):

    driver = create_driver()

    all_teams = {}

    try:

        for team in TEAMS:

            try:

                players = get_team_records(
                    driver,
                    season,
                    team
                )

                all_teams[team] = {
                    "count": len(players),
                    "players": players
                }

            except Exception as e:

                print()
                print(
                    f"❌ [{team}] 수집 실패"
                )

                print(
                    f"   오류: {e}"
                )

                # 실패한 팀도 JSON에 기록
                all_teams[team] = {
                    "count": 0,
                    "players": [],
                    "error": str(e)
                }

    finally:

        driver.quit()

    return all_teams


# ============================================
# JSON 저장
# ============================================

def save_json(data, filename):

    with open(
        filename,
        "w",
        encoding="utf-8"
    ) as f:

        json.dump(
            data,
            f,
            ensure_ascii=False,
            indent=2
        )


# ============================================
# 실행
# ============================================

if __name__ == "__main__":

    print()
    print("=" * 60)
    print(f"KBO {SEASON} 시즌 전체 구단 투수 기록 수집")
    print("=" * 60)

    teams = get_all_teams_records(
        SEASON
    )

    # ----------------------------------------
    # 최종 JSON 구조
    # ----------------------------------------

    data = {
        "season": SEASON,
        "category": "pitcher_basic",
        "team_count": len(TEAMS),
        "teams": teams
    }

    # ----------------------------------------
    # JSON 저장
    # ----------------------------------------

    save_json(
        data,
        OUTPUT_FILE
    )

    # ----------------------------------------
    # 결과 출력
    # ----------------------------------------

    print()
    print("=" * 60)
    print("전체 수집 완료")
    print("=" * 60)

    for team, team_data in teams.items():

        print(
            f"{team:4} : "
            f"{team_data['count']}명"
        )

    print()
    print(f"JSON 파일: {OUTPUT_FILE}")
