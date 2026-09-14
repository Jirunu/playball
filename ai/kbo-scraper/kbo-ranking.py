"""
KBO 선수 순위 - 주간/월간/TOP5(시즌 누적) 랭킹(카테고리별 5위까지)을 수집한다.

페이지가 항상 "현재 주/현재 달/현재 시즌" 기준으로 기본 로드되므로 날짜 이동 없이 그대로
긁으면 최신 데이터가 나온다.

실행: python kbo-ranking.py week   (기본값)
      python kbo-ranking.py month
      python kbo-ranking.py top5
"""

import json
import sys
import time
from pathlib import Path

from bs4 import BeautifulSoup
from selenium import webdriver
from selenium.webdriver.common.by import By
from selenium.webdriver.support.ui import WebDriverWait
from selenium.webdriver.support import expected_conditions as EC

if sys.stdout.encoding and sys.stdout.encoding.lower() != "utf-8":
    sys.stdout.reconfigure(encoding="utf-8")


# ============================================
# 설정
# ============================================

URLS = {
    "week": "https://www.koreabaseball.com/Record/Ranking/Week.aspx",
    "month": "https://www.koreabaseball.com/Record/Ranking/Month.aspx",
    "top5": "https://www.koreabaseball.com/Record/Ranking/Top5.aspx",
}

# 화면에 보이는 한글 카테고리명 -> 저장용 필드명
HITTER_CATEGORIES = {
    "타율": "avg", "홈런": "hr", "타점": "rbi", "도루": "sb", "득점": "r",
    "안타": "h", "장타율": "slg", "출루율": "obp", "결승타": "gwh",
    "2루타": "2b", "3루타": "3b", "OPS": "ops",
}
PITCHER_CATEGORIES = {
    "평균자책점": "era", "승리": "w", "세이브": "sv", "홀드": "hld", "경기": "g",
    "이닝": "ip", "탈삼진": "so", "WHIP": "whip", "K/9": "k9", "BB/9": "bb9", "K/BB": "kbb",
}

# TOP5(시즌 누적) 탭은 week/month와 페이지 구조가 완전히 다르다 - 카테고리를 하나씩
# 클릭하는 게 아니라 "펼쳐보기"를 누르면 타자/투수 전체 카테고리가 한 번에 나타난다.
TOP5_HITTER_LABELS = {
    "타율": "avg", "홈런": "hr", "타점": "rbi", "도루": "sb", "득점": "r",
    "안타": "h", "출루율": "obp", "장타율": "slg", "2루타": "2b", "3루타": "3b",
    "루타": "tb", "OPS": "ops", "타수": "ab", "볼넷": "bb", "삼진": "so",
}
TOP5_PITCHER_LABELS = {
    "평균자책점": "era", "승리": "w", "세이브": "sv", "승률": "wpct", "홀드": "hld",
    "탈삼진": "so", "경기": "g", "패배": "l", "이닝": "ip", "볼넷": "bb",
    "WHIP": "whip", "완투": "cg", "완봉": "sho", "QS": "qs", "피안타율": "baa",
}

# TOP5 페이지의 팀명(한글 표기) -> 팀 코드. kbo-hitvspit.py 등에서 실측 검증한 매핑과 동일.
TEAM_NAME_TO_CODE = {
    "KIA": "HT", "LG": "LG", "두산": "OB", "삼성": "SS", "SSG": "SK",
    "KT": "KT", "롯데": "LT", "한화": "HH", "NC": "NC", "키움": "WO",
}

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
# 조작 (투수/타자 토글, 카테고리 탭 - 전부 링크텍스트 클릭)
# ============================================

def click_link_text(driver, text):
    element = WebDriverWait(driver, 10).until(
        EC.element_to_be_clickable((By.LINK_TEXT, text))
    )
    element.click()
    time.sleep(1)


def parse_ranking(driver, category_field):
    soup = BeautifulSoup(driver.page_source, "html.parser")
    el = soup.select_one(".ranking")

    if el is None:
        raise RuntimeError("랭킹 영역을 찾지 못했습니다.")

    rows = []
    lines = [t.strip() for t in el.stripped_strings]

    # innerText 패턴: "1위","선수명","값","2위","선수명","값", ...
    imgs = el.select("img")
    # 팀 배지 이미지(player_XX.png)와 선수 이미지({playerId}.png)가 선수당 2장씩 순서대로 나온다.
    team_codes = []
    player_ids = []
    for img in imgs:
        src = img.get("src", "")
        filename = src.rsplit("/", 1)[-1]
        if filename.startswith("player_"):
            team_codes.append(filename.replace("player_", "").replace(".png", ""))
        elif filename.replace(".png", "").isdigit():
            player_ids.append(filename.replace(".png", ""))

    i = 0
    idx = 0
    while i < len(lines):
        rank_text = lines[i]
        if not rank_text.endswith("위"):
            i += 1
            continue
        rank = rank_text.replace("위", "")
        player_name = lines[i + 1] if i + 1 < len(lines) else None
        value = lines[i + 2] if i + 2 < len(lines) else None

        rows.append({
            "rank": rank,
            "player": player_name,
            "playerId": player_ids[idx] if idx < len(player_ids) else None,
            "teamCode": team_codes[idx] if idx < len(team_codes) else None,
            "value": value,
            "category": category_field,
        })
        idx += 1
        i += 3

    return rows


def expand_top5_sections(driver):
    """"타자순위 펼쳐보기"/"투수순위 펼쳐보기" 버튼(a.add)을 눌러 전체 카테고리를 펼친다."""
    links = WebDriverWait(driver, 10).until(
        lambda d: d.find_elements(By.CSS_SELECTOR, "a.add") or None
    )
    for link in links:
        link.click()
        time.sleep(0.3)
    time.sleep(1)


def parse_top5_section(section_el, label_map, side):
    """.record_list 하나(타자 전체 또는 투수 전체)를 파싱한다."""
    import re

    result = {}
    for record in section_el.select(".record"):
        title_el = record.select_one(".title_bar .title")
        if title_el is None:
            continue
        # "승률 TOP5 (10승 이상)" -> "승률"
        label = title_el.get_text(strip=True).split(" TOP5")[0].split(" (")[0].strip()
        field = label_map.get(label)
        if field is None:
            print(f"  ⚠ 매핑 안 된 카테고리 라벨: {label!r} ({side})")
            continue

        rows = []
        for li in record.select(".rankList > li"):
            name_span = li.select_one("span[class*='rank']")
            team_span = li.select_one("span.team")
            value_span = li.select_one("span.rr")
            link = li.select_one("a[href*='playerId=']")
            if not (name_span and team_span and value_span and link):
                continue

            rank_match = re.search(r"rank(\d+)", name_span.get("class", [""])[0] if name_span.get("class") else "")
            id_match = re.search(r"playerId=(\d+)", link.get("href", ""))
            team_name = team_span.get_text(strip=True)

            rows.append({
                "rank": rank_match.group(1) if rank_match else None,
                "player": name_span.get_text(strip=True),
                "playerId": id_match.group(1) if id_match else None,
                "teamCode": TEAM_NAME_TO_CODE.get(team_name, team_name),
                "value": value_span.get_text(strip=True),
                "category": field,
            })

        result[field] = rows
        print(f"[top5] {side} {label}({field}): {len(rows)}명")

    return result


def collect_top5() -> dict:
    driver = create_driver()
    try:
        driver.get(URLS["top5"])
        time.sleep(1)
        expand_top5_sections(driver)

        soup = BeautifulSoup(driver.page_source, "html.parser")
        sections = soup.select(".record_list")
        if len(sections) != 2:
            raise RuntimeError(f"예상과 다른 섹션 개수: {len(sections)}개 (2개 예상)")

        hitter = parse_top5_section(sections[0], TOP5_HITTER_LABELS, "hitter")
        pitcher = parse_top5_section(sections[1], TOP5_PITCHER_LABELS, "pitcher")
    finally:
        driver.quit()

    return {
        "season": 2026,
        "period": "top5",
        "categories": {"hitter": hitter, "pitcher": pitcher},
    }


def get_period_label(driver):
    soup = BeautifulSoup(driver.page_source, "html.parser")
    text = soup.get_text(" ", strip=True)
    # "2026년 8월 25일 ~ 2026년 8월 31일 기준" 또는 "2026년 8월" 형태가 근처에 있음 - 이 함수는
    # 참고용이라 실패해도 치명적이지 않음.
    return None


# ============================================
# 수집
# ============================================

def collect(period: str) -> dict:
    if period == "top5":
        return collect_top5()

    driver = create_driver()
    categories = {"hitter": {}, "pitcher": {}}

    try:
        driver.get(URLS[period])
        time.sleep(1)

        for side, cat_map in [("pitcher", PITCHER_CATEGORIES), ("hitter", HITTER_CATEGORIES)]:

            if side == "hitter":
                click_link_text(driver, "타자")

            for label, field in cat_map.items():
                click_link_text(driver, label)
                rows = parse_ranking(driver, field)
                categories[side][field] = rows
                print(f"[{period}] {side} {label}({field}): {len(rows)}명")

    finally:
        driver.quit()

    return {
        "season": 2026,
        "period": period,
        "categories": categories,
    }


def save_json(data, filename):
    with open(filename, "w", encoding="utf-8") as f:
        json.dump(data, f, ensure_ascii=False, indent=2)


if __name__ == "__main__":
    period = sys.argv[1] if len(sys.argv) > 1 else "week"

    if period not in URLS:
        print(f"사용법: python kbo-ranking.py <week|month|top5>")
        sys.exit(1)

    print(f"=== KBO {period} 랭킹 수집 시작 ===")
    data = collect(period)

    output_file = DATASET_DIR / f"kbo_2026_ranking_{period}.json"
    save_json(data, output_file)

    print(f"수집 완료: {output_file}")
