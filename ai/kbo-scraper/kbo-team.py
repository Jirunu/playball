"""
KBO 기록실 '팀 기록' (타자/투수/수비/주루)을 수집한다.
선수 기록과 달리 팀 단위 집계라 팀 드롭다운 없이 테이블 하나에 10개 구단이 전부 나온다.
팀명은 테이블에서 그대로 긁어오므로(Selenium 드롭다운에 한글을 넣지 않음) 다른 스크립트들에서
겪은 팀명 인코딩 깨짐 문제가 없다.

선수 기록(타자/투수)과 달리 팀 집계 데이터는 HF 데이터셋 같은 기존 2000-2025 소스가 없어서,
이 스크립트가 직접 두 모드로 나눠 수집한다:

- 기본(인자 없음): 현재 시즌(2026)만 수집 -> kbo_2026_team.json (매번 재실행해서 갱신)
- `historical`: 2000~2025 전체를 한 번에 수집 -> kbo_team_stats_2000_2025.json (고정,
  한 번만 실행하면 됨)

이후 merge_team.py로 두 파일을 합쳐 kbo_team_stats_2000_2026.json을 만든다
(merge_hitter.py / merge_pitcher.py와 동일한 패턴).

실행: python kbo-team.py            (2026 시즌만)
      python kbo-team.py historical (2000-2025 전체, 최초 1회)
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

BASE_URLS = {
    "hitter": "https://www.koreabaseball.com/Record/Team/Hitter/Basic1.aspx",
    "pitcher": "https://www.koreabaseball.com/Record/Team/Pitcher/Basic1.aspx",
    "defense": "https://www.koreabaseball.com/Record/Team/Defense/Basic.aspx",
    "runner": "https://www.koreabaseball.com/Record/Team/Runner/Basic.aspx",
}

FIELD_NAMES = {
    "hitter": ["rank", "team", "avg", "g", "pa", "ab", "r", "h", "2b", "3b", "hr", "tb", "rbi", "sac", "sf"],
    "pitcher": ["rank", "team", "era", "g", "w", "l", "sv", "hld", "wpct", "ip", "h", "hr", "bb", "hbp", "so", "r", "er", "whip"],
    "defense": ["rank", "team", "g", "e", "pko", "po", "a", "dp", "fpct", "pb", "sb", "cs", "cs_pct"],
    "runner": ["rank", "team", "g", "sba", "sb", "cs", "sb_pct", "oob", "pko"],
}

CURRENT_SEASON = 2026
HISTORICAL_SEASONS = range(2000, 2026)  # 2000~2025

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
# 팀 기록 테이블 파싱
# ============================================

def parse_team_table(driver, fields):

    soup = BeautifulSoup(
        driver.page_source,
        "html.parser"
    )

    table = soup.select_one("table.tData.tt")

    if table is None:
        raise RuntimeError(
            "팀 기록 테이블을 찾지 못했습니다."
        )

    rows = []

    for tr in table.select("tbody tr"):

        tds = tr.find_all("td")

        if len(tds) != len(fields):
            continue

        rows.append({
            field: td.get_text(strip=True)
            for field, td in zip(fields, tds)
        })

    return rows


# ============================================
# 카테고리별 수집 (시즌 하나)
# ============================================

def get_category_records(driver, season, category, url):

    driver.get(url)

    select_season(driver, season)

    rows = parse_team_table(driver, FIELD_NAMES[category])

    return rows


# ============================================
# 모드 1: 현재 시즌만 수집
# ============================================

def collect_current_season(season):

    driver = create_driver()

    categories = {}

    try:

        for category, url in BASE_URLS.items():

            print()
            print("=" * 50)
            print(f"[팀기록-{category}] {season} 수집 시작")
            print("=" * 50)

            try:

                rows = get_category_records(driver, season, category, url)

                categories[category] = {
                    "count": len(rows),
                    "teams": rows
                }

                print(f"[팀기록-{category}] 수집 완료: {len(rows)}팀")

            except Exception as e:

                print(f"❌ [팀기록-{category}] 수집 실패")
                print(f"   오류: {e}")

                categories[category] = {
                    "count": 0,
                    "teams": [],
                    "error": str(e)
                }

    finally:

        driver.quit()

    return {
        "season": season,
        "category": "team",
        "categories": categories
    }


# ============================================
# 모드 2: 2000-2025 전체 수집 (최초 1회)
# ============================================

def collect_historical(seasons):

    driver = create_driver()

    # category -> [{ year, rank, team, ...stats }, ...]
    categories = {category: [] for category in BASE_URLS}

    try:

        for season in seasons:

            print()
            print("=" * 50)
            print(f"[팀기록-historical] {season}시즌 수집 시작")
            print("=" * 50)

            for category, url in BASE_URLS.items():

                try:

                    rows = get_category_records(driver, season, category, url)

                    for row in rows:
                        row["year"] = season

                    categories[category].extend(rows)

                    print(f"[팀기록-{category}] {season}시즌 수집 완료: {len(rows)}팀")

                except Exception as e:

                    print(f"❌ [팀기록-{category}] {season}시즌 수집 실패")
                    print(f"   오류: {e}")

    finally:

        driver.quit()

    return {
        "seasons": [seasons[0], seasons[-1]],
        "category": "team_historical",
        "categories": {
            category: {"count": len(rows), "records": rows}
            for category, rows in categories.items()
        }
    }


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

    mode = sys.argv[1] if len(sys.argv) > 1 else None

    if mode == "historical":

        seasons = list(HISTORICAL_SEASONS)
        output_file = str(DATASET_DIR / "kbo_team_stats_2000_2025.json")

        print()
        print("=" * 60)
        print(f"KBO {seasons[0]}-{seasons[-1]} 팀 기록 전체 수집 (타자/투수/수비/주루)")
        print("=" * 60)

        data = collect_historical(seasons)

        save_json(data, output_file)

        print()
        print("=" * 60)
        print("전체 수집 완료")
        print("=" * 60)

        for category, cat_data in data["categories"].items():
            print(f"{category:8} : {cat_data['count']}건")

        print()
        print(f"JSON 파일: {output_file}")

    else:

        season = CURRENT_SEASON
        output_file = str(DATASET_DIR / f"kbo_{season}_team.json")

        print()
        print("=" * 60)
        print(f"KBO {season} 시즌 팀 기록 수집 (타자/투수/수비/주루)")
        print("=" * 60)

        data = collect_current_season(season)

        save_json(data, output_file)

        print()
        print("=" * 60)
        print("전체 수집 완료")
        print("=" * 60)

        for category, cat_data in data["categories"].items():
            print(f"{category:8} : {cat_data['count']}팀")

        print()
        print(f"JSON 파일: {output_file}")
