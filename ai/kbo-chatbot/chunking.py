"""
데이터셋 레코드 하나(선수 1명 x 1시즌 x 카테고리)를 임베딩용 자연어 문장 청크 하나로 변환한다.
각 build_*_chunks()는 (chunk_id, text, metadata) 튜플 리스트를 반환한다.
"""

import re

from data_loader import (
    load_defense_raw,
    load_history,
    load_hit_vs_pit,
    load_hitter_records,
    load_pitcher_records,
    load_ranking,
    load_runner_raw,
    load_team_head_to_head,
    load_team_rank,
    load_team_stats,
)
from team_mapping import TEAM_CODE_TO_NAME, TEAM_NAME_TO_CODE, TEAMS_IN_SCRAPE_ORDER

# 2000-2001 시즌 등 일부 오래된 레코드는 KBO 사이트의 컬럼 구성이 달라 스탯 필드가 아예
# 없는 경우가 있다 (예: TB/WHIP 누락). 없는 값을 지어내지 않기 위해 명시적으로 "정보없음"으로 표기.
_MISSING = "정보없음"


def _g(r: dict, key: str) -> str:
    return r.get(key, _MISSING)


def _fix_team_iter(raw_teams: dict):
    """팀 키 인코딩이 깨져 있으므로 TEAMS_IN_SCRAPE_ORDER 순서로 다시 대응시켜 순회한다."""
    team_keys = list(raw_teams.keys())
    if len(team_keys) != len(TEAMS_IN_SCRAPE_ORDER):
        raise ValueError(
            f"팀 개수({len(team_keys)})가 예상({len(TEAMS_IN_SCRAPE_ORDER)})과 달라 "
            "TEAMS_IN_SCRAPE_ORDER 순서 대응을 신뢰할 수 없음 - 스크래핑 스크립트의 TEAMS "
            "리스트가 바뀌었는지 확인 필요"
        )
    for team_name, raw_key in zip(TEAMS_IN_SCRAPE_ORDER, team_keys):
        yield team_name, raw_teams[raw_key]["players"]


def _hitter_text(r: dict) -> str:
    return (
        f"{r['year']}시즌 {r['teamName']} 타자 {r['선수명']}: "
        f"타율 {_g(r, 'AVG')}, {_g(r, 'G')}경기 출장, 타석 {_g(r, 'PA')}, 타수 {_g(r, 'AB')}, "
        f"안타 {_g(r, 'H')}개(2루타 {_g(r, '2B')}, 3루타 {_g(r, '3B')}, 홈런 {_g(r, 'HR')}), "
        f"루타 {_g(r, 'TB')}, 타점 {_g(r, 'RBI')}, 득점 {_g(r, 'R')}, "
        f"희생번 {_g(r, 'SAC')}, 희생플라이 {_g(r, 'SF')}."
    )


def build_hitter_chunks() -> list[tuple[str, str, dict]]:
    chunks = []
    for r in load_hitter_records():
        chunk_id = f"hitter-{r['year']}-{r['teamCode']}-{r['playerId']}"
        metadata = {
            "category": "hitter",
            "year": r["year"],
            "team": r["teamName"],
            "teamCode": r["teamCode"],
            "player": r["선수명"],
        }
        chunks.append((chunk_id, _hitter_text(r), metadata))
    return chunks


def _pitcher_text(r: dict) -> str:
    return (
        f"{r['year']}시즌 {r['teamName']} 투수 {r['선수명']}: "
        f"평균자책점 {_g(r, 'ERA')}, {_g(r, 'G')}경기 등판, {_g(r, 'W')}승 {_g(r, 'L')}패 "
        f"{_g(r, 'SV')}세이브 {_g(r, 'HLD')}홀드, 승률 {_g(r, 'WPCT')}, 투구이닝 {_g(r, 'IP')}, "
        f"피안타 {_g(r, 'H')}, 피홈런 {_g(r, 'HR')}, 볼넷 {_g(r, 'BB')}, 사구 {_g(r, 'HBP')}, "
        f"탈삼진 {_g(r, 'SO')}, 실점 {_g(r, 'R')}, 자책점 {_g(r, 'ER')}, WHIP {_g(r, 'WHIP')}."
    )


def build_pitcher_chunks() -> list[tuple[str, str, dict]]:
    chunks = []
    for r in load_pitcher_records():
        chunk_id = f"pitcher-{r['year']}-{r['teamCode']}-{r['playerId']}"
        metadata = {
            "category": "pitcher",
            "year": r["year"],
            "team": r["teamName"],
            "teamCode": r["teamCode"],
            "player": r["선수명"],
        }
        chunks.append((chunk_id, _pitcher_text(r), metadata))
    return chunks


def _defense_text(season: int, team_name: str, r: dict) -> str:
    return (
        f"{season}시즌 {team_name} 수비수 {r['player_name']}({_g(r, 'position')}): "
        f"{_g(r, 'g')}경기 출장({_g(r, 'gs')}경기 선발), 수비이닝 {_g(r, 'ip')}, "
        f"실책 {_g(r, 'e')}개, 병살 {_g(r, 'dp')}개, 수비율 {_g(r, 'fpct')}, "
        f"포일 {_g(r, 'pb')}, 도루허용 {_g(r, 'sb')}, 도루저지 {_g(r, 'cs')}, "
        f"도루저지율 {_g(r, 'cs_pct')}."
    )


def build_defense_chunks() -> list[tuple[str, str, dict]]:
    raw = load_defense_raw()
    season = raw["season"]
    chunks = []
    for team_name, players in _fix_team_iter(raw["teams"]):
        team_code = TEAM_NAME_TO_CODE[team_name]
        for r in players:
            chunk_id = f"defense-{season}-{team_code}-{r['player_id']}-{r['position']}"
            metadata = {
                "category": "defense",
                "year": season,
                "team": team_name,
                "teamCode": team_code,
                "player": r["player_name"],
            }
            chunks.append((chunk_id, _defense_text(season, team_name, r), metadata))
    return chunks


def _runner_text(season: int, team_name: str, r: dict) -> str:
    return (
        f"{season}시즌 {team_name} 주자 {r['player_name']}: "
        f"{_g(r, 'g')}경기 출장, 도루시도 {_g(r, 'sba')}회 중 도루성공 {_g(r, 'sb')}회, "
        f"도루실패 {_g(r, 'cs')}회, 도루성공률 {_g(r, 'sb_pct')}%, "
        f"견제사 {_g(r, 'pko')}, OOB {_g(r, 'oob')}."
    )


def build_runner_chunks() -> list[tuple[str, str, dict]]:
    raw = load_runner_raw()
    season = raw["season"]
    chunks = []
    for team_name, players in _fix_team_iter(raw["teams"]):
        team_code = TEAM_NAME_TO_CODE[team_name]
        for r in players:
            chunk_id = f"runner-{season}-{team_code}-{r['player_id']}"
            metadata = {
                "category": "runner",
                "year": season,
                "team": team_name,
                "teamCode": team_code,
                "player": r["player_name"],
            }
            chunks.append((chunk_id, _runner_text(season, team_name, r), metadata))
    return chunks


def _team_hitter_text(r: dict) -> str:
    return (
        f"{r['year']}시즌 {r['team']} 팀 타자 기록: 타율 {_g(r, 'avg')}, {_g(r, 'g')}경기, "
        f"타석 {_g(r, 'pa')}, 타수 {_g(r, 'ab')}, 안타 {_g(r, 'h')}개(2루타 {_g(r, '2b')}, "
        f"3루타 {_g(r, '3b')}, 홈런 {_g(r, 'hr')}), 루타 {_g(r, 'tb')}, 타점 {_g(r, 'rbi')}, "
        f"득점 {_g(r, 'r')}, 희생번 {_g(r, 'sac')}, 희생플라이 {_g(r, 'sf')}. "
        f"리그 팀타율 순위 {_g(r, 'rank')}위."
    )


def _team_pitcher_text(r: dict) -> str:
    return (
        f"{r['year']}시즌 {r['team']} 팀 투수 기록: 평균자책점 {_g(r, 'era')}, "
        f"{_g(r, 'g')}경기, {_g(r, 'w')}승 {_g(r, 'l')}패 {_g(r, 'sv')}세이브 {_g(r, 'hld')}홀드, "
        f"승률 {_g(r, 'wpct')}, 투구이닝 {_g(r, 'ip')}, 피안타 {_g(r, 'h')}, 피홈런 {_g(r, 'hr')}, "
        f"볼넷 {_g(r, 'bb')}, 사구 {_g(r, 'hbp')}, 탈삼진 {_g(r, 'so')}, 실점 {_g(r, 'r')}, "
        f"자책점 {_g(r, 'er')}, WHIP {_g(r, 'whip')}. 리그 팀평균자책점 순위 {_g(r, 'rank')}위."
    )


def _team_defense_text(r: dict) -> str:
    return (
        f"{r['year']}시즌 {r['team']} 팀 수비 기록: {_g(r, 'g')}경기, 실책 {_g(r, 'e')}개, "
        f"포구실책 {_g(r, 'pko')}, 자살 {_g(r, 'po')}, 보살 {_g(r, 'a')}, 병살 {_g(r, 'dp')}개, "
        f"수비율 {_g(r, 'fpct')}, 포일 {_g(r, 'pb')}, 도루허용 {_g(r, 'sb')}, "
        f"도루저지 {_g(r, 'cs')}, 도루저지율 {_g(r, 'cs_pct')}. 리그 수비율 순위 {_g(r, 'rank')}위."
    )


def _team_runner_text(r: dict) -> str:
    return (
        f"{r['year']}시즌 {r['team']} 팀 주루 기록: {_g(r, 'g')}경기, "
        f"도루시도 {_g(r, 'sba')}회 중 도루성공 {_g(r, 'sb')}회, 도루실패 {_g(r, 'cs')}회, "
        f"도루성공률 {_g(r, 'sb_pct')}%, 견제사 {_g(r, 'pko')}, OOB {_g(r, 'oob')}. "
        f"리그 도루 순위 {_g(r, 'rank')}위."
    )


_TEAM_STATS_TEXT_FN = {
    "hitter": _team_hitter_text,
    "pitcher": _team_pitcher_text,
    "defense": _team_defense_text,
    "runner": _team_runner_text,
}


def build_team_stats_chunks() -> list[tuple[str, str, dict]]:
    chunks = []
    categories = load_team_stats()
    for category, text_fn in _TEAM_STATS_TEXT_FN.items():
        for r in categories[category]["records"]:
            team_name = r["team"]
            team_code = TEAM_NAME_TO_CODE.get(team_name)
            chunk_id = f"team-{category}-{r['year']}-{team_code or team_name}"
            metadata = {
                "category": f"team_{category}",
                "year": r["year"],
                "team": team_name,
                "teamCode": team_code or "",
                "player": "",
            }
            chunks.append((chunk_id, text_fn(r), metadata))
    return chunks


def _team_rank_text(r: dict) -> str:
    return (
        f"2026시즌 {r['team']} 팀 순위: {_g(r, 'rank')}위, {_g(r, 'g')}경기 "
        f"{_g(r, 'w')}승 {_g(r, 'l')}패 {_g(r, 'd')}무, 승률 {_g(r, 'wpct')}, "
        f"1위와 게임차 {_g(r, 'gb')}, 최근10경기 {_g(r, 'last10')}, 연속 {_g(r, 'streak')}, "
        f"홈 성적 {_g(r, 'home')}, 원정 성적 {_g(r, 'away')}."
    )


def build_team_rank_chunks() -> list[tuple[str, str, dict]]:
    chunks = []
    for r in load_team_rank():
        team_name = r["team"]
        team_code = TEAM_NAME_TO_CODE.get(team_name)
        chunk_id = f"teamrank-2026-{team_code or team_name}"
        metadata = {
            "category": "team_rank",
            "year": 2026,
            "team": team_name,
            "teamCode": team_code or "",
            "player": "",
        }
        chunks.append((chunk_id, _team_rank_text(r), metadata))
    return chunks


def _team_head_to_head_text(team: str, opponent: str, record: str) -> str:
    return f"2026시즌 {team} vs {opponent} 상대전적(승-패-무 순): {record}."


def build_team_head_to_head_chunks() -> list[tuple[str, str, dict]]:
    """팀당 상대팀 하나씩 별도 청크로 만든다. 원래는 한 팀의 상대팀 9개를 전부
    한 문장에 몰아넣었는데(예: "삼성 9-5-0, KT 3-6-0, ..., 키움 11-4-0"), 이렇게
    조밀한 숫자 목록에서 LLM이 특정 상대팀 항목을 인접한 다른 팀 기록과 섞어버리는
    문제가 실측으로 확인됐다(S15P21A503-670, "KIA vs NC"를 물었는데 근거 없는
    "11승 2패"로 답변 - "11"은 같은 문장의 "키움" 기록에서 옴). 상대팀 하나당
    청크 하나면 이런 혼선 자체가 구조적으로 생길 수 없다."""
    chunks = []
    for r in load_team_head_to_head():
        team_name = r["team"]
        team_code = TEAM_NAME_TO_CODE.get(team_name)
        for opponent, record in r["vs"].items():
            opponent_code = TEAM_NAME_TO_CODE.get(opponent)
            chunk_id = f"teamh2h-2026-{team_code or team_name}-{opponent_code or opponent}"
            metadata = {
                "category": "team_head_to_head",
                "year": 2026,
                "team": team_name,
                "teamCode": team_code or "",
                "player": "",
            }
            text = _team_head_to_head_text(team_name, opponent, record)
            chunks.append((chunk_id, text, metadata))
    return chunks


def _hit_vs_pit_text(r: dict) -> str:
    pitcher_team = TEAM_CODE_TO_NAME.get(r["pitcherTeam"], r["pitcherTeam"])
    hitter_team = TEAM_CODE_TO_NAME.get(r["hitterTeam"], r["hitterTeam"])
    return (
        f"2026시즌 투수 {r['pitcherName']}({pitcher_team}) vs "
        f"타자 {r['hitterName']}({hitter_team}) 맞대결 기록: "
        f"타율 {_g(r, 'avg')}, 타석 {_g(r, 'pa')}, 타수 {_g(r, 'ab')}, "
        f"안타 {_g(r, 'h')}개(2루타 {_g(r, '2b')}, 3루타 {_g(r, '3b')}, 홈런 {_g(r, 'hr')}), "
        f"타점 {_g(r, 'rbi')}, 볼넷 {_g(r, 'bb')}, 사구 {_g(r, 'hbp')}, 삼진 {_g(r, 'so')}, "
        f"장타율 {_g(r, 'slg')}, 출루율 {_g(r, 'obp')}, OPS {_g(r, 'ops')}."
    )


def build_hit_vs_pit_chunks() -> list[tuple[str, str, dict]]:
    chunks = []
    for r in load_hit_vs_pit():
        chunk_id = f"hitvspit-2026-{r['pitcherId']}-{r['hitterId']}"
        metadata = {
            "category": "hit_vs_pit",
            "year": 2026,
            "team": r.get("pitcherTeam", ""),
            "teamCode": r.get("pitcherTeam", ""),
            "player": f"{r['pitcherName']} vs {r['hitterName']}",
        }
        chunks.append((chunk_id, _hit_vs_pit_text(r), metadata))
    return chunks


# kbo-scraper/kbo-ranking.py에서 실측한 화면 카테고리명과 동일 (week/month/top5가 서로
# 부문 구성이 조금씩 다르므로 합집합으로 둔다).
RANKING_HITTER_LABELS = {
    "avg": "타율", "hr": "홈런", "rbi": "타점", "sb": "도루", "r": "득점",
    "h": "안타", "obp": "출루율", "slg": "장타율", "gwh": "결승타",
    "2b": "2루타", "3b": "3루타", "tb": "루타", "ops": "OPS",
    "ab": "타수", "bb": "볼넷", "so": "삼진",
}
RANKING_PITCHER_LABELS = {
    "era": "평균자책점", "w": "승리", "sv": "세이브", "hld": "홀드", "g": "경기",
    "ip": "이닝", "so": "탈삼진", "whip": "WHIP", "k9": "K/9", "bb9": "BB/9", "kbb": "K/BB",
    "wpct": "승률", "l": "패배", "bb": "볼넷", "cg": "완투", "sho": "완봉", "qs": "QS", "baa": "피안타율",
}
RANKING_PERIOD_LABELS = {"week": "주간", "month": "월간", "top5": "시즌 누적(TOP5)"}


def _ranking_category_text(period_label: str, side_label: str, category_label: str, rows: list) -> str:
    lines = ", ".join(
        f"{r['rank']}위 {r['player']}({TEAM_CODE_TO_NAME.get(r['teamCode'], r['teamCode'])}) {r['value']}"
        for r in rows
    )
    return f"2026시즌 {period_label} {side_label} {category_label} 순위: {lines}."


def build_ranking_chunks() -> list[tuple[str, str, dict]]:
    chunks = []
    for period in ("week", "month", "top5"):
        data = load_ranking(period)
        period_label = RANKING_PERIOD_LABELS[period]
        for side, side_label, label_map in [
            ("hitter", "타자", RANKING_HITTER_LABELS),
            ("pitcher", "투수", RANKING_PITCHER_LABELS),
        ]:
            for field, rows in data["categories"].get(side, {}).items():
                if not rows:
                    continue
                category_label = label_map.get(field, field)
                text = _ranking_category_text(period_label, side_label, category_label, rows)
                chunk_id = f"ranking-{period}-{side}-{field}"
                metadata = {
                    "category": f"ranking_{period}",
                    "year": 2026,
                    "team": "",
                    "teamCode": "",
                    "player": "",
                }
                chunks.append((chunk_id, text, metadata))
    return chunks


# kbo-scraper/kbo-history.py의 필드명과 동일
HISTORY_TOP10_HITTER_LABELS = {
    "avg": "타율", "h": "안타", "hr": "홈런", "r": "득점", "rbi": "타점",
    "sb": "도루", "slg": "장타율", "obp": "출루율", "tb": "루타",
}
HISTORY_TOP10_PITCHER_LABELS = {
    "w": "승리", "era": "평균자책점", "wpct": "승률", "so": "탈삼진",
    "svp": "세이브포인트", "sv": "세이브", "hld": "홀드",
}


def _history_top10_text(side_label: str, category_label: str, rows: list) -> str:
    lines = ", ".join(f"{r['rank']}위 {r['player']}({r['team']}, {r['year']}) {r['value']}" for r in rows)
    return f"KBO 역대 {side_label} {category_label} TOP10: {lines}."


def build_history_top10_chunks() -> list[tuple[str, str, dict]]:
    chunks = []
    data = load_history()["top10"]
    for side, side_label, label_map in [
        ("hitter", "타자", HISTORY_TOP10_HITTER_LABELS),
        ("pitcher", "투수", HISTORY_TOP10_PITCHER_LABELS),
    ]:
        for field, rows in data.get(side, {}).items():
            if not rows:
                continue
            text = _history_top10_text(side_label, label_map.get(field, field), rows)
            chunk_id = f"history-top10-{side}-{field}"
            metadata = {"category": "history_top10", "year": 0, "team": "", "teamCode": "", "player": ""}
            chunks.append((chunk_id, text, metadata))
    return chunks


def _history_team_record_text(mode_label: str, r: dict) -> str:
    stats_str = ", ".join(f"{k} {v}" for k, v in r["stats"].items())
    return f"KBO 역대 구단성적({mode_label}) {r['year']} {r['team']}: {stats_str}."


def build_history_team_record_chunks() -> list[tuple[str, str, dict]]:
    chunks = []
    data = load_history()["team_record"]
    for mode, mode_label in [("regular", "정규시즌"), ("half_season", "전후기제")]:
        for r in data.get(mode, []):
            text = _history_team_record_text(mode_label, r)
            year_key = re.sub(r"[()\s]", "-", r["year"]).strip("-")
            year_num = int(re.match(r"\d+", r["year"]).group())
            team_key = r["team"].replace(" ", "")
            chunk_id = f"history-teamrecord-{mode}-{year_key}-{team_key}"
            metadata = {
                "category": "history_team_record",
                "year": year_num,
                "team": r["team"],
                "teamCode": "",
                "player": "",
            }
            chunks.append((chunk_id, text, metadata))
    return chunks


HISTORY_LEADER_HITTER_LABELS = {
    "avg": "타율", "h": "안타", "hr": "홈런", "rbi": "타점",
    "r": "득점", "sb": "도루", "slg": "장타율", "obp": "출루율",
}
HISTORY_LEADER_PITCHER_LABELS = {
    "w": "승리", "era": "평균자책점", "so": "탈삼진", "relief_w": "구원", "sv": "세이브",
}


def _history_leader_text(side_label: str, category_label: str, r: dict) -> str:
    stats_str = ", ".join(f"{k} {v}" for k, v in r["stats"].items())
    return f"KBO 역대 {r['year']}년 {side_label} {category_label} 1위: {r['player']}({r['team']}) - {stats_str}."


def build_history_leader_chunks() -> list[tuple[str, str, dict]]:
    chunks = []
    data = load_history()
    for side, side_label, section_key, label_map in [
        ("hitter", "타자", "hitter_leaders", HISTORY_LEADER_HITTER_LABELS),
        ("pitcher", "투수", "pitcher_leaders", HISTORY_LEADER_PITCHER_LABELS),
    ]:
        for field, rows in data[section_key].items():
            category_label = label_map.get(field, field)
            for i, r in enumerate(rows):
                text = _history_leader_text(side_label, category_label, r)
                chunk_id = f"history-leader-{side}-{field}-{r['year']}-{i}"
                metadata = {
                    "category": "history_leader",
                    "year": int(r["year"]),
                    "team": r["team"],
                    "teamCode": "",
                    "player": r["player"],
                }
                chunks.append((chunk_id, text, metadata))
    return chunks


def build_all_chunks() -> list[tuple[str, str, dict]]:
    return (
        build_hitter_chunks()
        + build_pitcher_chunks()
        + build_defense_chunks()
        + build_runner_chunks()
        + build_team_stats_chunks()
        + build_team_rank_chunks()
        + build_team_head_to_head_chunks()
        + build_hit_vs_pit_chunks()
        + build_ranking_chunks()
        + build_history_top10_chunks()
        + build_history_team_record_chunks()
        + build_history_leader_chunks()
    )
