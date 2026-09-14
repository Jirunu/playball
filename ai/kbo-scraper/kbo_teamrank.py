"""
KBO 기록실 '팀 순위'(승/패/게임차/최근10경기/연속/홈-방문 성적)를 수집한다.
"팀 기록"(kbo-team.py, AVG/ERA 등 스탯 집계)과는 완전히 다른 페이지다.

팀명은 테이블에서 그대로 긁어오므로(Selenium 드롭다운에 한글을 넣지 않음) 팀명 인코딩 깨짐
문제가 없다.

/summary의 team_a/b.rank 필드용 - 지금 당장은 현재 시즌 순위만 있으면 되지만, kbo-team.py와
동일한 패턴으로 historical 모드도 넣어뒀다 (이 페이지는 1982년까지 조회 가능).

실행: python kbo_teamrank.py            (2026 시즌만, /summary용으로 지금 필요한 것)
      python kbo_teamrank.py historical (1982-2025 전체, 필요해지면 실행)
"""

import json
import sys
import time
from pathlib import Path

from bs4 import BeautifulSoup
from selenium import webdriver
from selenium.webdriver.common.by import By
from selenium.webdriver.support.ui import Select, WebDriverWait
from selenium.webdriver.support import expected_conditions as EC

if sys.stdout.encoding and sys.stdout.encoding.lower() != "utf-8":
    sys.stdout.reconfigure(encoding="utf-8")


# ============================================
# 설정
# ============================================

BASE_URL = "https://www.koreabaseball.com/Record/TeamRank/TeamRank.aspx"

FIELD_NAMES = [
    "rank", "team", "g", "w", "l", "d", "wpct", "gb", "last10", "streak", "home", "away",
]

CURRENT_SEASON = 2026
HISTORICAL_SEASONS = range(1982, 2026)  # 1982~2025 (KBO 원년부터)

DATASET_DIR = Path(__file__).resolve().parent.parent / "dataset"
DATASET_DIR.mkdir(parents=True, exist_ok=True)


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
# 시즌 선택
# ============================================

def select_season(driver, season):

    selector = "#cphContents_cphContents_cphContents_ddlYear"

    element = WebDriverWait(driver, 10).until(
        EC.presence_of_element_located((By.CSS_SELECTOR, selector))
    )

    Select(element).select_by_value(str(season))

    time.sleep(1)


# ============================================
# 팀 순위 테이블 파싱
# ============================================

def parse_teamrank_table(driver):

    soup = BeautifulSoup(driver.page_source, "html.parser")

    table = soup.select_one("table.tData")

    if table is None:
        raise RuntimeError("팀 순위 테이블을 찾지 못했습니다.")

    rows = []

    for tr in table.select("tbody tr"):

        tds = tr.find_all("td")

        if len(tds) != len(FIELD_NAMES):
            continue

        rows.append({
            field: td.get_text(strip=True)
            for field, td in zip(FIELD_NAMES, tds)
        })

    return rows


# ============================================
# 팀간 승패표 파싱 - 같은 페이지 순위표 아래에 있는 별도 10x10 표(누가 누구한테 몇승 몇패
# 몇무 했는지). 예전엔 "팀 순위" 페이지 자체가 아니라 별도 페이지로 착각해서 안 긁었었는데,
# 실제로는 이 페이지에 순위표와 함께 붙어 있다.
# ============================================

def parse_head_to_head_table(driver):

    soup = BeautifulSoup(driver.page_source, "html.parser")

    tables = soup.select("table.tData")

    if len(tables) < 2:
        raise RuntimeError("팀간 승패표를 찾지 못했습니다.")

    table = tables[1]

    header_cells = [th.get_text(strip=True) for th in table.select("thead th")]
    # header_cells: ["팀명", "삼성(승-패-무)", ..., "합계"]
    opponents = [h.replace("(승-패-무)", "").strip() for h in header_cells[1:-1]]

    rows = []

    for tr in table.select("tbody tr"):

        tds = tr.find_all("td")

        if len(tds) != len(header_cells):
            continue

        team = tds[0].get_text(strip=True)

        record_vs = {}
        for opponent, td in zip(opponents, tds[1:-1]):
            value = td.get_text(strip=True)
            if value == "■":  # 자기 자신
                continue
            record_vs[opponent] = value

        rows.append({
            "team": team,
            "vs": record_vs,
            "total": tds[-1].get_text(strip=True),
        })

    return rows


# ============================================
# 시즌 하나 수집
# ============================================

def get_season_rank(driver, season):

    driver.get(BASE_URL)

    select_season(driver, season)

    return parse_teamrank_table(driver), parse_head_to_head_table(driver)


# ============================================
# 모드 1: 현재 시즌만 수집
# ============================================

def collect_current_season(season):

    driver = create_driver()

    try:

        print()
        print("=" * 50)
        print(f"[팀순위] {season} 수집 시작")
        print("=" * 50)

        rows, head_to_head = get_season_rank(driver, season)

        print(f"[팀순위] 수집 완료: {len(rows)}팀")
        print(f"[팀간승패표] 수집 완료: {len(head_to_head)}팀")

    finally:

        driver.quit()

    return {
        "season": season,
        "category": "team_rank",
        "count": len(rows),
        "teams": rows,
        "head_to_head": head_to_head,
    }


# ============================================
# 모드 2: 1982-2025 전체 수집
# ============================================

def collect_historical(seasons):

    driver = create_driver()

    records = []
    head_to_head_records = []

    try:

        for season in seasons:

            print()
            print("=" * 50)
            print(f"[팀순위-historical] {season}시즌 수집 시작")
            print("=" * 50)

            try:

                rows, head_to_head = get_season_rank(driver, season)

                for row in rows:
                    row["year"] = season
                for row in head_to_head:
                    row["year"] = season

                records.extend(rows)
                head_to_head_records.extend(head_to_head)

                print(f"[팀순위] {season}시즌 수집 완료: {len(rows)}팀")

            except Exception as e:

                print(f"❌ [팀순위] {season}시즌 수집 실패")
                print(f"   오류: {e}")

    finally:

        driver.quit()

    return {
        "seasons": [seasons[0], seasons[-1]],
        "category": "team_rank_historical",
        "count": len(records),
        "records": records,
        "head_to_head_records": head_to_head_records,
    }


# ============================================
# JSON 저장
# ============================================

def save_json(data, filename):

    with open(filename, "w", encoding="utf-8") as f:
        json.dump(data, f, ensure_ascii=False, indent=2)


# ============================================
# 실행
# ============================================

if __name__ == "__main__":

    mode = sys.argv[1] if len(sys.argv) > 1 else None

    if mode == "historical":

        seasons = list(HISTORICAL_SEASONS)
        output_file = str(DATASET_DIR / "kbo_teamrank_stats_1982_2025.json")

        print()
        print("=" * 60)
        print(f"KBO {seasons[0]}-{seasons[-1]} 팀 순위 전체 수집")
        print("=" * 60)

        data = collect_historical(seasons)

        save_json(data, output_file)

        print()
        print("=" * 60)
        print(f"전체 수집 완료: {data['count']}건")
        print(f"JSON 파일: {output_file}")
        print("=" * 60)

    else:

        season = CURRENT_SEASON
        output_file = str(DATASET_DIR / f"kbo_{season}_teamrank.json")

        print()
        print("=" * 60)
        print(f"KBO {season} 시즌 팀 순위 수집")
        print("=" * 60)

        data = collect_current_season(season)

        save_json(data, output_file)

        print()
        print("=" * 60)
        print("전체 수집 완료")
        print("=" * 60)

        for row in data["teams"]:
            print(f"{row['rank']:>2} {row['team']:6} {row['w']}승 {row['l']}패 {row['d']}무  승률 {row['wpct']}")

        print()
        print(f"JSON 파일: {output_file}")
