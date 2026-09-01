"""
kbo_2026_hitvspit_{팀코드}.json 10개(구단별 병렬 크롤링 결과)를 하나로 합쳐
kbo_2026_hitvspit.json 을 생성한다.
"""
import json
import sys
from pathlib import Path

if sys.stdout.encoding and sys.stdout.encoding.lower() != "utf-8":
    sys.stdout.reconfigure(encoding="utf-8")

DATASET_DIR = Path(__file__).resolve().parent
OUTPUT_FILE = DATASET_DIR / "kbo_2026_hitvspit.json"


def main():
    files = sorted(DATASET_DIR.glob("kbo_2026_hitvspit_*.json"))
    all_matchups = []
    per_team = {}

    for f in files:
        with open(f, encoding="utf-8") as fp:
            data = json.load(fp)
        team = data.get("pitcherTeam")
        matchups = data.get("matchups", [])
        per_team[team] = len(matchups)
        all_matchups.extend(matchups)

    merged = {
        "season": 2026,
        "category": "hit_vs_pit",
        "note": "실제로 맞대결 기록이 있는 조합만 저장함",
        "count": len(all_matchups),
        "matchups": all_matchups,
    }

    with open(OUTPUT_FILE, "w", encoding="utf-8") as f:
        json.dump(merged, f, ensure_ascii=False, indent=2)

    for team, count in per_team.items():
        print(f"  {team:4} : {count}건")
    print(f"병합 완료: 총 {len(all_matchups)}건")
    print(f"저장 위치: {OUTPUT_FILE}")


if __name__ == "__main__":
    main()
