import json

from config import DATASET_DIR


def _load_json(filename: str):
    with open(DATASET_DIR / filename, encoding="utf-8") as f:
        return json.load(f)


def load_hitter_records() -> list[dict]:
    return _load_json("kbo_hitter_stats_2000_2026.json")["data"]


def load_pitcher_records() -> list[dict]:
    return _load_json("kbo_pitcher_stats_2000_2026.json")["data"]


def load_defense_raw() -> dict:
    return _load_json("kbo_2026_defense.json")


def load_runner_raw() -> dict:
    return _load_json("kbo_2026_runner.json")


def load_team_stats() -> dict:
    return _load_json("kbo_team_stats_2000_2026.json")["categories"]


def load_team_rank() -> list[dict]:
    return _load_json("kbo_2026_teamrank.json")["teams"]


def load_team_head_to_head() -> list[dict]:
    return _load_json("kbo_2026_teamrank.json")["head_to_head"]


def load_hit_vs_pit() -> list[dict]:
    return _load_json("kbo_2026_hitvspit.json")["matchups"]


def load_ranking(period: str) -> dict:
    return _load_json(f"kbo_2026_ranking_{period}.json")


def load_history() -> dict:
    return _load_json("kbo_history.json")
