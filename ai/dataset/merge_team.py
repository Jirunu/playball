"""
kbo_team_stats_2000_2025.json (고정) + kbo_2026_team.json (진행 중, kbo-team.py 재실행마다
갱신됨) 을 합쳐 kbo_team_stats_2000_2026.json 을 생성한다. merge_hitter.py/merge_pitcher.py와
동일한 패턴.
"""
import json
import sys
from pathlib import Path

if sys.stdout.encoding and sys.stdout.encoding.lower() != "utf-8":
    sys.stdout.reconfigure(encoding="utf-8")

DATASET_DIR = Path(__file__).resolve().parent

BASE_FILE = DATASET_DIR / "kbo_team_stats_2000_2025.json"
CURRENT_FILE = DATASET_DIR / "kbo_2026_team.json"
OUTPUT_FILE = DATASET_DIR / "kbo_team_stats_2000_2026.json"


def load_json(path):
    with open(path, encoding="utf-8") as f:
        return json.load(f)


def main():
    base = load_json(BASE_FILE)
    current = load_json(CURRENT_FILE)

    merged_categories = {}
    total = 0

    for category, base_cat in base["categories"].items():
        records = list(base_cat["records"])

        current_cat = current["categories"].get(category, {"teams": []})
        for row in current_cat["teams"]:
            row = dict(row)
            row["year"] = current["season"]
            records.append(row)

        merged_categories[category] = {"count": len(records), "records": records}
        total += len(records)

    merged = {
        "seasons": [base["seasons"][0], current["season"]],
        "category": "team_historical",
        "categories": merged_categories,
    }

    with open(OUTPUT_FILE, "w", encoding="utf-8") as f:
        json.dump(merged, f, ensure_ascii=False, indent=2)

    print(f"병합 완료: 카테고리 {len(merged_categories)}개, 총 {total}건")
    for category, cat in merged_categories.items():
        print(f"  {category:8} : {cat['count']}건")
    print(f"저장 위치: {OUTPUT_FILE}")


if __name__ == "__main__":
    main()
