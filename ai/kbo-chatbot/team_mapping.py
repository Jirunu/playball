"""
ai/dataset의 원본 스크래핑 파일(kbo_2026_defense.json, kbo_2026_runner.json)은
팀 키 인코딩이 깨져 있어 신뢰할 수 없다 (ai/kbo-scraper/kbo-hitter.py 등과 동일한 버그).
정상적인 소스 코드 리터럴인 이 순서(TEAMS_IN_SCRAPE_ORDER, kbo-hitter.py의 TEAMS와 동일)로
다시 대응시킨다. TEAM_NAME_TO_CODE는 ai/dataset/merge_hitter.py에서 실측 검증한 값이다.
"""

TEAMS_IN_SCRAPE_ORDER = ["KIA", "LG", "두산", "삼성", "SSG", "KT", "롯데", "한화", "NC", "키움"]

TEAM_NAME_TO_CODE = {
    "KIA": "HT",
    "LG": "LG",
    "두산": "OB",
    "삼성": "SS",
    "SSG": "SK",
    "KT": "KT",
    "롯데": "LT",
    "한화": "HH",
    "NC": "NC",
    "키움": "WO",
}

TEAM_CODE_TO_NAME = {code: name for name, code in TEAM_NAME_TO_CODE.items()}
