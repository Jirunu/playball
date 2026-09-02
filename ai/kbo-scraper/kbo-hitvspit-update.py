"""
투수 vs 타자 맞대결 데이터 증분 갱신. 전체 재크롤링(kbo-hitvspit.py, 4~6시간, 최초 1회
백필용)과 달리, 최근 경기에 실제로 붙은 "팀 쌍"만 추려서 그 두 팀의 투수x타자 조합만
재조회한다 - 하루치는 보통 몇 분이면 끝난다.

라인업(누가 실제로 뛰었는지) 단위까지는 안 보고 "이 두 팀이 붙었다"만 쓴다 - 그래도
전체 조합(10만개+)보다는 압도적으로 적고(팀당 투수 35명 x 타자 33명 수준), 라인업 정보를
따로 스크래핑할 필요가 없어 훨씬 단순하고 안전하다.

흐름:
1. schedule_server.py(http://localhost:8020, 미리 떠 있어야 함)에서 최근 완료 경기 목록을
   가져와 어떤 팀 쌍이 붙었는지 확인
2. 각 팀 쌍(A, B)에 대해 (A투수 x B타자) + (B투수 x A타자) 조합만 HitVsPit에서 재조회
3. 기존 ai/dataset/kbo_2026_hitvspit.json의 matchups 리스트에서 pitcherId+hitterId가 같은
   항목을 찾아 덮어쓰고(값이 바뀌었을 수 있음), 없으면 새로 추가한다

실행: python kbo-hitvspit-update.py             (schedule-latest-result 기준 최신 완료일)
      python kbo-hitvspit-update.py 2026-08-30  (특정 날짜 지정)
"""

import json
import sys
import time
from pathlib import Path

import httpx
from bs4 import BeautifulSoup
from selenium import webdriver
from selenium.common.exceptions import NoSuchElementException, StaleElementReferenceException
from selenium.webdriver.common.by import By
from selenium.webdriver.support.ui import Select, WebDriverWait
from selenium.webdriver.support import expected_conditions as EC

if sys.stdout.encoding and sys.stdout.encoding.lower() != "utf-8":
    sys.stdout.reconfigure(encoding="utf-8")


# ============================================
# 설정
# ============================================

SCHEDULE_API = "http://localhost:8020"
BASE_URL = "https://www.koreabaseball.com/Record/Etc/HitVsPit.aspx"

# schedule_server.py가 주는 팀 표시명 -> HitVsPit 드롭다운 value. kbo-hitvspit.py에서 실측
# 검증한 매핑과 동일.
TEAM_NAME_TO_CODE = {
    "KIA": "HT", "LG": "LG", "두산": "OB", "삼성": "SS", "SSG": "SK",
    "KT": "KT", "롯데": "LT", "한화": "HH", "NC": "NC", "키움": "WO",
}

STAT_FIELDS = [
    "avg", "pa", "ab", "h", "2b", "3b", "hr",
    "rbi", "bb", "hbp", "so", "slg", "obp", "ops",
]

PITCHER_TEAM_SEL = "#cphContents_cphContents_cphContents_ddlPitcherTeam"
PITCHER_PLAYER_SEL = "#cphContents_cphContents_cphContents_ddlPitcherPlayer"
HITTER_TEAM_SEL = "#cphContents_cphContents_cphContents_ddlHitterTeam"
HITTER_PLAYER_SEL = "#cphContents_cphContents_cphContents_ddlHitterPlayer"
SEARCH_BTN_SEL = "#cphContents_cphContents_cphContents_btnSearch"
RESULT_TABLE_SEL = "table.tData.tt"

DATASET_DIR = Path(__file__).resolve().parent.parent / "dataset"
OUTPUT_FILE = DATASET_DIR / "kbo_2026_hitvspit.json"


# ============================================
# Selenium 조작 (kbo-hitvspit.py와 동일 로직 재사용)
# ============================================

def create_driver():
    options = webdriver.ChromeOptions()
    options.add_argument("--headless=new")
    options.add_argument("--disable-gpu")
    options.add_argument("--window-size=1920,1080")
    options.add_argument("--no-sandbox")
    options.add_argument("--disable-dev-shm-usage")
    return webdriver.Chrome(options=options)


def retry_on_stale(fn, attempts=5, delay=0.3):
    last_exc = None
    for _ in range(attempts):
        try:
            return fn()
        except StaleElementReferenceException as e:
            last_exc = e
            time.sleep(delay)
    raise last_exc


def select_team(driver, css_selector, team_code):
    def _do():
        element = WebDriverWait(driver, 10).until(
            EC.presence_of_element_located((By.CSS_SELECTOR, css_selector))
        )
        Select(element).select_by_value(team_code)

    retry_on_stale(_do)


def wait_for_player_options(driver, css_selector, min_count=2, timeout=10):
    deadline = time.time() + timeout
    last_exc = None

    while time.time() < deadline:
        try:
            element = driver.find_element(By.CSS_SELECTOR, css_selector)
            options = Select(element).options
            if len(options) >= min_count:
                return [
                    (opt.get_attribute("value"), opt.text.strip())
                    for opt in options
                    if opt.get_attribute("value") != "0"
                ]
        except StaleElementReferenceException as e:
            last_exc = e
        time.sleep(0.2)

    raise last_exc or TimeoutError(f"{css_selector} 선수 목록이 채워지지 않음")


def select_player(driver, css_selector, player_id, attempts=4, delay=0.4):
    def _do():
        element = WebDriverWait(driver, 10).until(
            EC.presence_of_element_located((By.CSS_SELECTOR, css_selector))
        )
        Select(element).select_by_value(player_id)

    last_exc = None
    for _ in range(attempts):
        try:
            retry_on_stale(_do)
            return
        except NoSuchElementException as e:
            last_exc = e
            time.sleep(delay)
    raise last_exc


def search_and_parse(driver):
    def _click():
        table_before = driver.find_element(By.CSS_SELECTOR, RESULT_TABLE_SEL)
        driver.find_element(By.CSS_SELECTOR, SEARCH_BTN_SEL).click()
        return table_before

    table_before = retry_on_stale(_click)

    WebDriverWait(driver, 10).until(EC.staleness_of(table_before))
    WebDriverWait(driver, 10).until(
        EC.presence_of_element_located((By.CSS_SELECTOR, RESULT_TABLE_SEL))
    )

    soup = BeautifulSoup(driver.page_source, "html.parser")
    table = soup.select_one(RESULT_TABLE_SEL)
    if table is None:
        raise RuntimeError("결과 테이블을 찾지 못했습니다.")

    tr = table.select_one("tbody tr")
    tds = tr.find_all("td")

    if len(tds) == 1 and tds[0].get("colspan"):
        return None
    if len(tds) != len(STAT_FIELDS):
        return None

    return {field: td.get_text(strip=True) for field, td in zip(STAT_FIELDS, tds)}


# ============================================
# 오늘 붙은 팀 쌍 조회
# ============================================

def get_matchup_team_pairs(target_date: str | None) -> set[tuple[str, str]]:
    url = f"{SCHEDULE_API}/schedule/{target_date}" if target_date else f"{SCHEDULE_API}/schedule-latest-result"

    try:
        data = httpx.get(url, timeout=30).json()
    except httpx.HTTPError as e:
        raise RuntimeError(
            f"schedule_server.py({SCHEDULE_API})에 연결할 수 없습니다 - 먼저 띄워야 합니다: {e}"
        )

    return {
        (g["awayTeam"], g["homeTeam"])
        for g in data.get("games", [])
        if g["status"] == "완료"
    }


# ============================================
# 기존 데이터 로드/업서트/저장
# ============================================

def load_matchups() -> dict:
    if OUTPUT_FILE.exists():
        with open(OUTPUT_FILE, encoding="utf-8") as f:
            return json.load(f)
    return {
        "season": 2026,
        "category": "hit_vs_pit",
        "note": "실제로 맞대결 기록이 있는 조합만 저장함",
        "count": 0,
        "matchups": [],
    }


def save_matchups(data: dict) -> None:
    data["count"] = len(data["matchups"])
    with open(OUTPUT_FILE, "w", encoding="utf-8") as f:
        json.dump(data, f, ensure_ascii=False, indent=2)


def upsert_matchup(data: dict, record: dict) -> bool:
    """True면 새로 추가된 것, False면 기존 걸 덮어쓴 것."""
    for i, m in enumerate(data["matchups"]):
        if m["pitcherId"] == record["pitcherId"] and m["hitterId"] == record["hitterId"]:
            data["matchups"][i] = record
            return False
    data["matchups"].append(record)
    return True


# ============================================
# 실행
# ============================================

def run(target_date: str | None) -> None:
    pairs = get_matchup_team_pairs(target_date)

    if not pairs:
        print("갱신할 완료 경기가 없습니다 (휴식일이거나 아직 끝난 경기 없음).")
        return

    print(f"대상 팀 쌍 {len(pairs)}개: {pairs}")

    data = load_matchups()
    driver = create_driver()
    added = 0
    updated = 0

    try:
        driver.get(BASE_URL)

        # 1단계: 그룹(투수팀 x 타자팀)별 투수 목록을 미리 다 받아서 전체 투수 수를 계산해둔다
        # - 그래야 10% 단위 진행률을 정확히 낼 수 있다.
        groups: list[tuple[str, str, list[tuple[str, str]]]] = []

        for away, home in pairs:
            away_code = TEAM_NAME_TO_CODE.get(away)
            home_code = TEAM_NAME_TO_CODE.get(home)

            if not away_code or not home_code:
                print(f"❌ 팀 코드 매핑 실패: {away} vs {home}")
                continue

            for pitcher_team, hitter_team in [(away_code, home_code), (home_code, away_code)]:
                select_team(driver, PITCHER_TEAM_SEL, pitcher_team)
                pitchers = wait_for_player_options(driver, PITCHER_PLAYER_SEL)
                groups.append((pitcher_team, hitter_team, pitchers))

        total_pitchers = sum(len(pitchers) for _, _, pitchers in groups)
        print(f"전체 투수 {total_pitchers}명 처리 예정")

        done_pitchers = 0
        last_reported = 0

        # 2단계: 실제 처리
        for pitcher_team, hitter_team, pitchers in groups:

            for pitcher_id, pitcher_name in pitchers:

                try:
                    select_team(driver, PITCHER_TEAM_SEL, pitcher_team)
                    wait_for_player_options(driver, PITCHER_PLAYER_SEL)
                    select_player(driver, PITCHER_PLAYER_SEL, pitcher_id)

                    select_team(driver, HITTER_TEAM_SEL, hitter_team)
                    hitters = wait_for_player_options(driver, HITTER_PLAYER_SEL)

                    for hitter_id, hitter_name in hitters:
                        try:
                            select_player(driver, HITTER_PLAYER_SEL, hitter_id)
                            record = search_and_parse(driver)
                        except Exception as e:
                            print(f"  ❌ {pitcher_name} vs {hitter_name} 실패: {e}")
                            continue

                        if record is None:
                            continue

                        is_new = upsert_matchup(data, {
                            "pitcherId": pitcher_id,
                            "pitcherName": pitcher_name,
                            "pitcherTeam": pitcher_team,
                            "hitterId": hitter_id,
                            "hitterName": hitter_name,
                            "hitterTeam": hitter_team,
                            **record,
                        })
                        added += is_new
                        updated += not is_new

                except Exception as e:
                    print(f"❌ [{pitcher_team} 투수 {pitcher_name}] 처리 실패: {e}")

                done_pitchers += 1
                pct = done_pitchers * 100 // total_pitchers
                milestone = (pct // 10) * 10
                if milestone > last_reported:
                    print(f"진행률 {milestone}% ({done_pitchers}/{total_pitchers}명 투수 처리)")
                    last_reported = milestone

            save_matchups(data)  # 그룹 끝날 때마다 중간 저장 (중단돼도 그때까지는 반영됨)
            print(f"[{pitcher_team} 투수 x {hitter_team} 타자] 완료")

    finally:
        driver.quit()

    save_matchups(data)
    print(f"갱신 완료: 신규 {added}건, 갱신 {updated}건 (전체 {len(data['matchups'])}건)")


if __name__ == "__main__":
    target = sys.argv[1] if len(sys.argv) > 1 else None
    run(target)
