"""질문을 임베딩해 pgvector에서 유사 청크를 검색한다."""

import re

import vector_store
from embeddings import embed_batch

# "역대 2017년 타자 타율 1위: 김현수(LG) - ... 타율 0.362" 처럼 역대 기록 청크 문구가
# "2026시즌 TOP5 타자 타율 순위"와 임베딩상 거의 구분이 안 될 만큼 비슷한데, 역대 기록
# 쪽이 1,000개 넘게 있어서(현재 시즌 청크는 소수) 그냥 두면 "이번 시즌 지금 타율 1등"
# 같은 질문에서 진짜 정답이 top-k 밖으로 밀려난다. 질문에 역대/통산 표현이 없으면 그
# 카테고리를 검색 대상에서 아예 빼서 현재 시즌 청크가 밀리지 않게 한다.
_HISTORY_KEYWORDS = ("역대", "통산", "역사상")

# hitter/pitcher 카테고리는 연도별(2000~2026) 기록 문장 구조가 거의 동일해서(선수명·팀·
# 통계 항목이 같고 숫자만 다름) 임베딩 거리가 서로 붙어있다(실측 0.27~0.30). 질문에
# 연도가 없으면 2026시즌 기록이 top-k 밖으로 밀릴 수 있어(실측: k=3 기준 6위로 밀림),
# 질문에 4자리 연도가 없으면 year=2026으로 좁혀서 최신 시즌을 우선한다. 다른 카테고리는
# chunking.py에서 이미 year=2026으로 고정 생성되므로 이 조건을 추가해도 영향이 없다.
_YEAR_PATTERN = re.compile(r"(19|20)\d{2}")


def where_for_question(question: str) -> str | None:
    if any(kw in question for kw in _HISTORY_KEYWORDS):
        return None
    conditions = ["category NOT LIKE 'history%'"]
    if not _YEAR_PATTERN.search(question):
        conditions.append("year = 2026")
    return " AND ".join(conditions)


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
