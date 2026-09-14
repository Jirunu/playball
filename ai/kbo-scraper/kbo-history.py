"""
KBO 역대 기록 - "기록·순위 > 역대 기록" 탭의 4개 서브탭을 전부 수집한다.

이 데이터는 이미 끝난 과거 시즌 기록(2026 진행중 시즌 관련 수치가 일부 섞여 나와도
참고용일 뿐)이라 한 번만 크롤링하면 된다 - 2026시즌 현재 데이터는 kbo_2026_teamrank.json 등
매일 갱신되는 파일로 따로 관리하므로, 이 스크립트를 다시 돌릴 필요는 없다.

4개 서브탭:
1. 역대 최고기록 10걸 (Top/Hitter.aspx, Top/Pitcher.aspx) - 부문별 역대 개인 시즌 TOP10
2. 역대 구단성적 (Team/Record.aspx) - 연도별 팀 성적표(1982~현재), 전후기제 연도는 별도
3. 역대 타자 (Player/Hitter.aspx) - 연도별 부문 1위 타자
4. 역대 투수 (Player/Pitcher.aspx) - 연도별 부문 1위 투수

실행: python kbo-history.py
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

DATASET_DIR = Path(__file__).resolve().parent.parent / "dataset"
DATASET_DIR.mkdir(parents=True, exist_ok=True)
OUTPUT_FILE = DATASET_DIR / "kbo_history.json"

REORD_GUBUN_ID = "cphContents_cphContents_cphContents_ddlReocrdGubun"
SECTION_ID = "cphContents_cphContents_cphContents_ddlSection"

# 화면 select의 value -> 저장용 필드명 (koreabaseball.com에서 실측)
TOP10_HITTER_CATS = {
    "1": "avg", "2": "h", "3": "hr", "4": "r", "5": "rbi",
    "6": "sb", "7": "slg", "8": "obp", "9": "tb",
}
TOP10_PITCHER_CATS = {
    "10": "w", "11": "era", "12": "wpct", "13": "so",
    "14": "svp", "15": "sv", "16": "hld",
}
LEADER_HITTER_CATS = {
    "13/HRA_RT": "avg", "14/HIT_CN": "h", "15/HR_CN": "hr", "17/RBI_CN": "rbi",
    "16/RUN_CN": "r", "20/SB_CN": "sb", "18/SLG_RT": "slg", "19/OBP_RT": "obp",
}
LEADER_PITCHER_CATS = {
    "22/W_CN": "w", "23/ERA_RT": "era", "25/KK_CN": "so",
    "28/RELIEF_W_CN": "relief_w", "27/SV_CN": "sv",
}

TEAM_RECORD_DECADES = [2020, 2010, 2000, 1990, 1980]  # halfSc=T (정규시즌 연도별)
TEAM_RECORD_FS_START_YEAR = 1980  # halfSc=FS (전후기제 - 1980년대 조회 시 해당 연도만 나옴)


# ============================================
# Selenium 조작
# ============================================

def norm(text: str) -> str:
    """팀명 등에 원본 HTML 상 내부 공백이 불규칙하게 여러 칸 들어있는 경우가 있어 정리한다."""
    return " ".join(text.split())


def create_driver():
    options = webdriver.ChromeOptions()
    options.add_argument("--headless=new")
    options.add_argument("--disable-gpu")
    options.add_argument("--window-size=1920,1080")
    options.add_argument("--no-sandbox")
    options.add_argument("--disable-dev-shm-usage")
    return webdriver.Chrome(options=options)


def select_and_wait(driver, select_id, value):
    """드롭다운을 바꾸고 포스트백이 끝날 때까지 기다린다. 이미 선택된 값이면(기본 로드값)
    change 이벤트가 안 터져서 포스트백도 없으므로 그냥 넘어간다."""
    el = WebDriverWait(driver, 10).until(EC.presence_of_element_located((By.ID, select_id)))
    if Select(el).first_selected_option.get_attribute("value") == value:
        return

    table_before = driver.find_element(By.CSS_SELECTOR, "table.tData")
    Select(el).select_by_value(value)
    WebDriverWait(driver, 10).until(EC.staleness_of(table_before))
    WebDriverWait(driver, 10).until(EC.presence_of_element_located((By.CSS_SELECTOR, "table.tData")))


# ============================================
# 1. 역대 최고기록 10걸
# ============================================

def parse_top10_table(soup):
    table = soup.select_one("table.tData")
    rows = []
    for tr in table.select("tbody tr"):
        tds = [td.get_text(strip=True) for td in tr.find_all("td")]
        if len(tds) != 5:
            continue
        rows.append({"rank": tds[0], "player": norm(tds[1]), "team": norm(tds[2]), "value": tds[3], "year": tds[4]})
    return rows


def collect_top10(driver) -> dict:
    result = {"hitter": {}, "pitcher": {}}
    pages = [
        ("hitter", "https://www.koreabaseball.com/Record/History/Top/Hitter.aspx", TOP10_HITTER_CATS),
        ("pitcher", "https://www.koreabaseball.com/Record/History/Top/Pitcher.aspx", TOP10_PITCHER_CATS),
    ]
    for side, url, cats in pages:
        driver.get(url)
        time.sleep(1)
        for value, field in cats.items():
            select_and_wait(driver, REORD_GUBUN_ID, value)
            soup = BeautifulSoup(driver.page_source, "html.parser")
            rows = parse_top10_table(soup)
            result[side][field] = rows
            print(f"[역대10걸] {side} {field}: {len(rows)}건")
    return result


# ============================================
# 2. 역대 구단성적
# ============================================

def parse_team_record_page(soup) -> list:
    entries = []
    for table in soup.select("table.tData"):
        thead_ths = table.select("thead th")
        if not thead_ths:
            continue
        year_label = thead_ths[0].get_text(strip=True)
        col_labels = [th.get_text(strip=True) for th in thead_ths[1:]]

        for tr in table.select("tbody tr"):
            team_th = tr.find("th")
            tds = tr.find_all("td")
            if team_th is None:
                continue
            team = norm(team_th.get_text(strip=True))
            if team == "합계":
                continue
            stats = {label: td.get_text(strip=True) for label, td in zip(col_labels, tds)}
            entries.append({"year": year_label, "team": team, "stats": stats})
    return entries


def collect_team_record(driver) -> dict:
    result = {"regular": [], "half_season": []}

    for decade in TEAM_RECORD_DECADES:
        url = f"https://www.koreabaseball.com/Record/History/Team/Record.aspx?startYear={decade}&halfSc=T"
        driver.get(url)
        time.sleep(1)
        soup = BeautifulSoup(driver.page_source, "html.parser")
        entries = parse_team_record_page(soup)
        result["regular"].extend(entries)
        print(f"[구단성적] {decade}년대: {len(entries)}건")

    url = f"https://www.koreabaseball.com/Record/History/Team/Record.aspx?startYear={TEAM_RECORD_FS_START_YEAR}&halfSc=FS"
    driver.get(url)
    time.sleep(1)
    soup = BeautifulSoup(driver.page_source, "html.parser")
    entries = parse_team_record_page(soup)
    result["half_season"].extend(entries)
    print(f"[구단성적] 전후기제: {len(entries)}건")

    return result


# ============================================
# 3/4. 역대 타자 / 역대 투수 (연도별 부문 1위)
# ============================================

def parse_leader_table(soup) -> list:
    table = soup.select_one("table.tData")
    thead_ths = [th.get_text(strip=True) for th in table.select("thead th")]
    # 항상 [연도, 선수, 소속, ...나머지 값 컬럼]
    value_labels = thead_ths[3:]

    rows = []
    for tr in table.select("tbody tr"):
        tds = [td.get_text(strip=True) for td in tr.find_all("td")]
        if len(tds) < 3:
            continue
        year, player, team = tds[0], norm(tds[1]), norm(tds[2])
        stats = {label: v for label, v in zip(value_labels, tds[3:])}
        rows.append({"year": year, "player": player, "team": team, "stats": stats})
    return rows


def collect_leaders(driver, url, cats) -> dict:
    result = {}
    driver.get(url)
    time.sleep(1)
    for value, field in cats.items():
        select_and_wait(driver, SECTION_ID, value)
        soup = BeautifulSoup(driver.page_source, "html.parser")
        rows = parse_leader_table(soup)
        result[field] = rows
        print(f"[역대1위] {field}: {len(rows)}건")
    return result


# ============================================
# 실행
# ============================================

def save_json(data, filename):
    with open(filename, "w", encoding="utf-8") as f:
        json.dump(data, f, ensure_ascii=False, indent=2)


def main():
    driver = create_driver()
    try:
        top10 = collect_top10(driver)
        team_record = collect_team_record(driver)
        hitter_leaders = collect_leaders(
            driver, "https://www.koreabaseball.com/Record/History/Player/Hitter.aspx", LEADER_HITTER_CATS
        )
        pitcher_leaders = collect_leaders(
            driver, "https://www.koreabaseball.com/Record/History/Player/Pitcher.aspx", LEADER_PITCHER_CATS
        )
    finally:
        driver.quit()

    data = {
        "note": "1982~현재 KBO 역대 기록. 1회성 수집(과거 데이터라 매일 갱신 불필요).",
        "top10": top10,
        "team_record": team_record,
        "hitter_leaders": hitter_leaders,
        "pitcher_leaders": pitcher_leaders,
    }
    save_json(data, OUTPUT_FILE)
    print(f"수집 완료: {OUTPUT_FILE}")


if __name__ == "__main__":
    main()
