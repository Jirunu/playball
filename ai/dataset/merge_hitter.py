"""
kbo_hitter_stats_2000_2025.json (완료된 과거 시즌, 고정) + kbo_2026_hitter.json (진행 중인
2026 시즌 스크래핑 결과, kbo-hitter-2026.py 재실행마다 갱신됨) 을 하나의 스키마로 합쳐
kbo_hitter_stats_2000_2026.json 을 생성한다.

kbo_2026_hitter.json의 한글 팀 키는 스크래핑 파이프라인의 인코딩 버그로 깨져 있어 신뢰할 수
없으므로, 정상적인 소스 코드 리터럴인 TEAMS_IN_SCRAPE_ORDER(kbo-hitter-2026.py의 TEAMS와
동일한 순서)로 다시 대응시킨다. teamCode 매핑은 kbo_hitter_stats_2000_2025.json의 2024~2025년
teamCode/teamName 실측값으로 검증된 값이다.
"""
import json
import sys
from pathlib import Path

if sys.stdout.encoding and sys.stdout.encoding.lower() != "utf-8":
    sys.stdout.reconfigure(encoding="utf-8")

DATASET_DIR = Path(__file__).resolve().parent

BASE_FILE = DATASET_DIR / "kbo_hitter_stats_2000_2025.json"
CURRENT_FILE = DATASET_DIR / "kbo_2026_hitter.json"
OUTPUT_FILE = DATASET_DIR / "kbo_hitter_stats_2000_2026.json"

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

STAT_FIELDS = ["avg", "g", "pa", "ab", "r", "h", "2b", "3b", "hr", "tb", "rbi", "sac", "sf"]


def load_json(path):
    with open(path, encoding="utf-8") as f:
        return json.load(f)


def normalize_2026(current):
    team_keys = list(current["teams"].keys())
    if len(team_keys) != len(TEAMS_IN_SCRAPE_ORDER):
        raise ValueError(
            f"2026 데이터의 팀 개수({len(team_keys)})가 예상({len(TEAMS_IN_SCRAPE_ORDER)})과 달라 "
            "TEAMS_IN_SCRAPE_ORDER 순서 대응을 신뢰할 수 없음 - kbo-hitter-2026.py의 TEAMS 리스트가 "
            "바뀌었는지 확인 필요"
        )

    records = []
    for team_name, raw_key in zip(TEAMS_IN_SCRAPE_ORDER, team_keys):
        team_code = TEAM_NAME_TO_CODE[team_name]
        for player in current["teams"][raw_key]["players"]:
            record = {
                "순위": player["rank"],
                "playerId": player["player_id"],
                "선수명": player["player_name"],
                "팀명": team_name,
            }
            for field in STAT_FIELDS:
                record[field.upper()] = player[field]
            record["year"] = current["season"]
            record["teamCode"] = team_code
            record["teamName"] = team_name
            records.append(record)
    return records


def main():
    base = load_json(BASE_FILE)
    current = load_json(CURRENT_FILE)

    new_records = normalize_2026(current)
    merged_data = base["data"] + new_records

    merged = {
        "metadata": {
            **base["metadata"],
            "description": "KBO 정규시즌 타자 기록 (2000-2025 고정 + 2026 진행 중, 재스크래핑 시 갱신)",
            "total_records": len(merged_data),
        },
        "data": merged_data,
    }

    with open(OUTPUT_FILE, "w", encoding="utf-8") as f:
        json.dump(merged, f, ensure_ascii=False, indent=2)

    print(f"병합 완료: 2000-2025 {len(base['data'])}건 + 2026 {len(new_records)}건 = {len(merged_data)}건")
    print(f"저장 위치: {OUTPUT_FILE}")


if __name__ == "__main__":
    main()
