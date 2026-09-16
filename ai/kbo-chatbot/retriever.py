"""질문을 임베딩해 pgvector에서 유사 청크를 검색한다."""

import re

import vector_store
from embeddings import embed_batch

# "역대 2017년 타자 타율 1위: 김현수(LG) - ... 타율 0.362" 처럼 역대 기록 청크 문구가
# "2026시즌 TOP5 타자 타율 순위"와 임베딩상 거의 구분이 안 될 만큼 비슷한데, 역대 기록
# 쪽이 1,000개 넘게 있어서(현재 시즌 청크는 소수) 그냥 두면 "이번 시즌 지금 타율 1등"
# 같은 질문에서 진짜 정답이 top-k 밖으로 밀려난다. 질문에 역대/통산 표현도, 특정
# 연도도 없을 때만 그 카테고리를 검색 대상에서 빼서 현재 시즌 청크가 밀리지 않게 한다
# — history_leader는 실제로는 연도별 시즌 1위 기록이라, 질문에 연도가 있으면(예:
# "2023 홈런왕") 그 연도 기록을 찾아야 하므로 제외하지 않는다.
_HISTORY_KEYWORDS = ("역대", "통산", "역사상")

# hitter/pitcher 카테고리는 연도별(2000~2026) 기록 문장 구조가 거의 동일해서(선수명·팀·
# 통계 항목이 같고 숫자만 다름) 임베딩 거리가 서로 붙어있다(실측 0.27~0.30). 질문에
# 연도가 없으면 2026시즌 기록이 top-k 밖으로 밀릴 수 있어(실측: k=3 기준 6위로 밀림),
# 질문에 4자리 연도가 없으면 year=2026으로 좁혀서 최신 시즌을 우선한다. 다른 카테고리는
# chunking.py에서 이미 year=2026으로 고정 생성되므로 이 조건을 추가해도 영향이 없다.
_YEAR_PATTERN = re.compile(r"(19|20)\d{2}")

# "작년"/"재작년"처럼 숫자가 없는 상대 연도 표현은 _YEAR_PATTERN에 안 걸려서 history
# 제외 조건이 그대로 걸린다 - "올해"의 기준 연도(2026)는 위 _YEAR_PATTERN 기본값과
# 동일하게 하드코딩한다("무조건 기준은 2026"). "재작년"이 "작년"의 부분 문자열이라
# 순서를 "재작년"부터 검사한다.
_CURRENT_YEAR = 2026
_RELATIVE_YEAR_OFFSETS = (("재작년", -2), ("작년", -1))


def _resolve_relative_year(question: str) -> int | None:
    for keyword, offset in _RELATIVE_YEAR_OFFSETS:
        if keyword in question:
            return _CURRENT_YEAR + offset
    return None


# 연도가 특정된 "1위/왕" 질문은 history_leader 하나로 카테고리째 좁힌다 - 그냥
# history 제외만 풀면(위 주석) hitter/pitcher 쪽에 그 연도 선수가 수백 명씩 있어서
# 임베딩 거리 경쟁에서 history_leader(스탯당 1개 청크)가 밀려난다(실측: k=20까지도
# 안 걸림). category를 직접 지정하면 그 해의 리더 청크 10여 개만 후보가 되어
# 경쟁 자체가 없어진다.
_LEADER_KEYWORDS = ("1위", "1등", "왕")

# 순위(ranking_*) 질문에 기간 언급이 없으면 기본은 시즌 누적(TOP5)이어야 한다 -
# "주간"/"월간" 랭킹 청크가 같이 후보로 잡히면 서로 다른(때로 모순되는) 근거가
# 섞여 LLM이 판단을 못 하고 거절하는 문제가 실측으로 확인됐다(S15P21A503-626,
# 예: "홈런 3,4등은 누구야?" - 월간은 동률 1위뿐이라 3/4등 자체가 없는데 이게
# 같이 딸려와서 혼란을 줌). 기간이 명시된 질문("주간 홈런 순위")은 그대로 둔다.
_WEEKLY_KEYWORDS = ("주간", "이번 주", "이번주")
_MONTHLY_KEYWORDS = ("월간", "이번 달", "이번달")

# 이 데이터셋에는 타자와 투수 이름이 겹치는 동명이인이 있다(예: "양현종"이 키움
# 타자이자 KIA 투수로 둘 다 존재). 카테고리 제한 없이 검색하면 무관한 쪽 청크가
# 이름만으로 잡혀 진짜 필요한 청크를 밀어낸다(S15P21A503-667 실측: "양현종
# 탈삼진 몇개야?"에서 타자 양현종이 1등, 투수 양현종이 3등으로 밀림). "탈삼진" 등은
# _pitcher_text()에만 있고 _hitter_text()에는 없는 투수 전용 스탯이라, 이 키워드가
# 있으면 category='pitcher'로 직접 좁혀서 동명이인 혼선 자체를 없앤다("홈런"/"안타"
# 처럼 양쪽에 다 있는 항목은 제외 - "피홈런"/"피안타"만 투수 전용이라 구분해서 넣음).
_PITCHER_ONLY_KEYWORDS = (
    "탈삼진", "평균자책점", "자책점", "홀드", "투구이닝", "피안타", "피홈런", "WHIP",
)


def _resolve_year(question: str) -> tuple[int | None, bool]:
    """(연도, 숫자로 명시됐는지)를 반환한다. 숫자 연도가 상대 연도보다 우선한다."""
    match = _YEAR_PATTERN.search(question)
    if match:
        return int(match.group()), True
    return _resolve_relative_year(question), False


def where_for_question(question: str) -> str | None:
    if any(kw in question for kw in _HISTORY_KEYWORDS):
        return None

    # "1위"/"왕" 같은 리더·순위 질문은 정답이 ranking_top5/history_leader
    # 카테고리에 있어서(category='pitcher'가 아님), 이 필터를 적용하면 오히려
    # 그 청크를 밀어낸다 - 그래서 리더 키워드가 있으면 이 필터를 건너뛴다.
    is_pitcher_only = any(kw in question for kw in _PITCHER_ONLY_KEYWORDS) and not any(
        kw in question for kw in _LEADER_KEYWORDS
    )

    year, is_explicit_year = _resolve_year(question)
    if year is None:
        where = "category NOT LIKE 'history%' AND year = 2026"
        if not any(kw in question for kw in _WEEKLY_KEYWORDS + _MONTHLY_KEYWORDS):
            where += " AND category NOT IN ('ranking_week', 'ranking_month')"
        if is_pitcher_only:
            where += " AND category = 'pitcher'"
        return where
    if any(kw in question for kw in _LEADER_KEYWORDS):
        return f"category = 'history_leader' AND year = {year}"
    if is_explicit_year:
        return None
    where = f"year = {year}"
    if is_pitcher_only:
        where += " AND category = 'pitcher'"
    return where


def retrieve(question: str, k: int = 5, where: str | None = None) -> list[dict]:
    """where는 SQL WHERE절 술어 문자열. where_for_question()이 만든 고정 문자열만
    전달된다는 전제 — 사용자 입력을 직접 넣지 말 것 (vector_store.search 참고)."""
    query_vec = embed_batch([question])[0]
    rows = vector_store.search(query_vec, k=k, where=where)

    return [
        {
            "text": row["text"],
            "distance": row["distance"],
            "metadata": {
                "category": row["category"],
                "year": row["year"],
                "team": row["team"],
                "teamCode": row["teamCode"],
                "player": row["player"],
            },
        }
        for row in rows
    ]
