"""
KBO 기록실 '투수 VS 타자' 맞대결 전적을 투수x타자 전 조합에 대해 조회한다.
조합이 매우 많아(투수 350명 x 타자 310명 = 약 10만 8천 건) 구단 단위로 나눠 병렬 실행하도록
만들어졌다 - 커맨드라인 인자로 투수팀 코드 하나를 받아 그 팀 투수(35명)와 전체 타자(310명)의
조합만 처리한다. 10개 구단을 각각 별도 프로세스로 동시에 띄우면 이론상 ~10배 빨라진다.

실제로 맞대결 기록이 있는 조합만 저장한다 ("기록이 없습니다"인 조합은 버림 - 챗봇이 질문받았을
때 "기록 없음"으로 답하면 되므로 굳이 빈 조합까지 저장할 필요 없음).

중간에 중단돼도 재실행하면 이미 끝난 투수는 건너뛰고 이어서 진행한다 (완료 투수 ID를 출력
파일에 기록해두기 때문).

실행 (구단 하나): python kbo-hitvspit.py HT
전체 병렬 실행: run_hitvspit_parallel.py 참고
"""

import json
import sys
import time
from pathlib import Path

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

BASE_URL = "https://www.koreabaseball.com/Record/Etc/HitVsPit.aspx"

SEASON = 2026

DATASET_DIR = Path(__file__).resolve().parent.parent / "dataset"
DATASET_DIR.mkdir(parents=True, exist_ok=True)

# KBO 10개 구단 코드 (드롭다운 value 속성 그대로 - 한글을 Selenium에 넣지 않아서
# 다른 스크립트들이 겪은 팀명 인코딩 깨짐 문제가 여기선 발생하지 않는다)
TEAM_CODES = ["HT", "LG", "OB", "SS", "SK", "KT", "LT", "HH", "NC", "WO"]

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


# ============================================
# Selenium Driver
# ============================================

def create_driver():
    options = webdriver.ChromeOptions()

    options.add_argument("--headless=new")
    options.add_argument("--disable-gpu")
    options.add_argument("--window-size=1920,1080")
    options.add_argument("--no-sandbox")
    options.add_argument("--disable-dev-shm-usage")

    return webdriver.Chrome(options=options)


# ============================================
# 드롭다운 조작
# ============================================

def retry_on_stale(fn, attempts=5, delay=0.3):
    """
    ASP.NET UpdatePanel이 postback 직후 DOM을 통째로 갈아끼우는 타이밍에 걸리면
    StaleElementReferenceException이 난다. 짧게 재시도하면 대개 해결된다.
    """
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
    """
    팀 선택 후 선수 드롭다운이 AJAX로 다시 채워질 때까지 대기하고 목록을 반환한다.
    ASP.NET UpdatePanel이 postback 도중 DOM을 통째로 갈아끼우기 때문에, "채워졌는지 확인"과
    "실제로 읽기"를 분리하면 그 사이에 또 갈아끼워져서 StaleElementReferenceException이 난다.
    그래서 확인+읽기를 한 시도 안에서 통째로 하고, 실패하면 통째로 재시도한다.
    """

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
    """
    드롭다운이 select_by_value 하는 순간과 실제 렌더링된 옵션 목록 사이에 미묘한 타이밍
    차이가 있어서(비동기 갱신이 한 번 더 이어지는 경우가 있음) "Cannot locate option with
    value" NoSuchElementException이 간헐적으로 난다. 짧게 대기 후 재시도하면 대개 해결된다.
    """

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


# ============================================
# 검색 + 결과 파싱
# ============================================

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

    # 기록 없음: <td colspan="15">기록이 없습니다.</td> 한 칸짜리 행
    if len(tds) == 1 and tds[0].get("colspan"):
        return None

    if len(tds) != len(STAT_FIELDS):
        return None

    return {field: td.get_text(strip=True) for field, td in zip(STAT_FIELDS, tds)}


# ============================================
# 진행 상황 저장/재개
# ============================================

def output_file_for(pitcher_team):
    return DATASET_DIR / f"kbo_{SEASON}_hitvspit_{pitcher_team}.json"


def load_progress(pitcher_team):

    path = output_file_for(pitcher_team)

    if path.exists():
        with open(path, encoding="utf-8") as f:
            return json.load(f)

    return {
        "season": SEASON,
        "category": "hit_vs_pit",
        "pitcherTeam": pitcher_team,
        "note": "실제로 맞대결 기록이 있는 조합만 저장함",
        "completed_pitcher_ids": [],
        "matchups": [],
    }


def save_progress(pitcher_team, data):

    path = output_file_for(pitcher_team)

    with open(path, "w", encoding="utf-8") as f:
        json.dump(data, f, ensure_ascii=False, indent=2)


# ============================================
# 실행 (구단 하나)
# ============================================

def run(pitcher_team):

    data = load_progress(pitcher_team)
    completed = set(data["completed_pitcher_ids"])

    print()
    print("=" * 60)
    print(f"[{pitcher_team}] KBO {SEASON} 투수 VS 타자 맞대결 전적 수집")
    print(f"[{pitcher_team}] 이미 완료된 투수: {len(completed)}명")
    print("=" * 60)

    driver = create_driver()

    try:
        driver.get(BASE_URL)

        # 타자팀별 타자 목록 미리 전부 확보
        hitters_by_team = {}

        for team_code in TEAM_CODES:
            select_team(driver, HITTER_TEAM_SEL, team_code)
            hitters_by_team[team_code] = wait_for_player_options(driver, HITTER_PLAYER_SEL)
            print(f"[{pitcher_team}] [타자명단] {team_code}: {len(hitters_by_team[team_code])}명")

        # 이 구단의 투수 목록
        select_team(driver, PITCHER_TEAM_SEL, pitcher_team)
        pitchers = wait_for_player_options(driver, PITCHER_PLAYER_SEL)

        print(f"[{pitcher_team}] 투수 {len(pitchers)}명 x 타자 {sum(len(v) for v in hitters_by_team.values())}명")

        for pitcher_id, pitcher_name in pitchers:

            if pitcher_id in completed:
                continue

            print()
            print(f"[{pitcher_team}] {pitcher_name} ({pitcher_id}) 조회 중...")

            try:
                select_team(driver, PITCHER_TEAM_SEL, pitcher_team)
                wait_for_player_options(driver, PITCHER_PLAYER_SEL)
                select_player(driver, PITCHER_PLAYER_SEL, pitcher_id)

                found_count = 0

                for hitter_team in TEAM_CODES:

                    select_team(driver, HITTER_TEAM_SEL, hitter_team)
                    # 미리 캐싱해둔 목록을 재사용하지 않고 이 자리에서 새로 받아온 목록을 그대로
                    # 쓴다 - 나중에 다시 셀렉트할 때 캐싱된 값이 그 시점의 실제 렌더링과 어긋나서
                    # "Cannot locate option with value" 에러가 나는 걸 겪었음
                    hitters = wait_for_player_options(driver, HITTER_PLAYER_SEL)

                    for hitter_id, hitter_name in hitters:

                        try:
                            select_player(driver, HITTER_PLAYER_SEL, hitter_id)
                            record = search_and_parse(driver)
                        except Exception as e:
                            print(f"[{pitcher_team}]   ❌ vs {hitter_name} 실패: {e}")
                            continue

                        if record is None:
                            continue

                        data["matchups"].append({
                            "pitcherId": pitcher_id,
                            "pitcherName": pitcher_name,
                            "pitcherTeam": pitcher_team,
                            "hitterId": hitter_id,
                            "hitterName": hitter_name,
                            "hitterTeam": hitter_team,
                            **record,
                        })
                        found_count += 1

                print(
                    f"[{pitcher_team}]   -> 기록 있는 맞대결 {found_count}건 "
                    f"(누적 {len(data['matchups'])}건)"
                )

                completed.add(pitcher_id)
                data["completed_pitcher_ids"] = sorted(completed)
                save_progress(pitcher_team, data)

            except Exception as e:
                # 이 투수는 완료 처리 안 함 -> 다음 실행 때 재시도됨
                print(f"[{pitcher_team}] ❌ {pitcher_name} 전체 실패, 다음 투수로 넘어감: {e}")
                continue

    finally:
        driver.quit()

    print()
    print("=" * 60)
    print(f"[{pitcher_team}] 수집 완료 - 총 맞대결 기록: {len(data['matchups'])}건")
    print(f"[{pitcher_team}] JSON 파일: {output_file_for(pitcher_team)}")
    print("=" * 60)


if __name__ == "__main__":

    if len(sys.argv) != 2 or sys.argv[1] not in TEAM_CODES:
        print(f"사용법: python kbo-hitvspit.py <구단코드>")
        print(f"구단코드: {', '.join(TEAM_CODES)}")
        sys.exit(1)

    run(sys.argv[1])
