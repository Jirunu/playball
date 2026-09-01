"""질문을 임베딩해 LanceDB에서 유사 청크를 검색한다."""

from embeddings import embed_batch
from vector_store import get_table

_METADATA_FIELDS = ["category", "year", "team", "teamCode", "player"]

# "역대 2017년 타자 타율 1위: 김현수(LG) - ... 타율 0.362" 처럼 역대 기록 청크 문구가
# "2026시즌 TOP5 타자 타율 순위"와 임베딩상 거의 구분이 안 될 만큼 비슷한데, 역대 기록
# 쪽이 1,000개 넘게 있어서(현재 시즌 청크는 소수) 그냥 두면 "이번 시즌 지금 타율 1등"
# 같은 질문에서 진짜 정답이 top-k 밖으로 밀려난다. 질문에 역대/통산 표현이 없으면 그
# 카테고리를 검색 대상에서 아예 빼서 현재 시즌 청크가 밀리지 않게 한다.
_HISTORY_KEYWORDS = ("역대", "통산", "역사상")


def where_for_question(question: str) -> str | None:
    if any(kw in question for kw in _HISTORY_KEYWORDS):
        return None
    return "category NOT LIKE 'history%'"


def retrieve(question: str, k: int = 5, where: str | None = None) -> list[dict]:
    """where는 LanceDB의 SQL 술어 문자열 (예: "category = 'hitter' AND year = 2025")."""
    table = get_table()
    if table is None:
        return []

    query_vec = embed_batch([question])[0]
    search = table.search(query_vec).limit(k)
    if where:
        search = search.where(where)

    return [
        {
            "text": row["text"],
            "distance": row["_distance"],
            "metadata": {field: row[field] for field in _METADATA_FIELDS},
        }
        for row in search.to_list()
    ]
