"""pgvector 기반 벡터 스토어.

로컬 개발은 ai/docker-compose.yml의 pgvector 컨테이너, 운영 환경은 PGVECTOR_URL이
가리키는 인스턴스에 붙는다. LanceDB 시절엔 로컬 파일(.lancedb/) 하나였는데, GPU 서버가
임베딩하고 EC2가 서빙하는 cross-machine 구조에서는 파일을 공유할 방법이 없었다 — 네트워크로
붙는 Postgres라 그 문제가 사라진다.
"""

import psycopg
from pgvector.psycopg import register_vector
from psycopg.rows import dict_row

from config import settings

TABLE_NAME = "kbo_stats"
VECTOR_DIM = 1024  # KURE-v1 (embeddings.py)

_conn = psycopg.connect(settings.pgvector_url, autocommit=True)
_conn.execute("CREATE EXTENSION IF NOT EXISTS vector")
register_vector(_conn)  # vector 확장이 있어야 벡터 타입 어댑터를 등록할 수 있다

# HNSW(근사 최근접 이웃) 인덱스는 WHERE 필터와 같이 쓰면 필터를 만족하는 행이 많아도
# (실측 21,455개) 근사 탐색 후보에 안 걸리면 극소수(실측 7개)만 반환하는 문제가 있다
# (S15P21A503-544 - "올러 승리 몇 개야?"가 실제 존재하는 2026시즌 기록을 못 찾고
# "확인 어렵다"고 오답한 사례로 재현·확인함). 이 테이블은 3.7만 행 정도로 작아 근사
# 인덱스가 애초에 불필요하므로, 인덱스 스캔을 꺼서 항상 순차 스캔(정확 계산)으로
# 검색하도록 강제한다. 이 규모에서는 성능 손해가 미미하다.
_conn.execute("SET enable_indexscan = off")
_conn.execute("SET enable_bitmapscan = off")


def _ensure_table() -> None:
    _conn.execute(f"""
        CREATE TABLE IF NOT EXISTS {TABLE_NAME} (
            id TEXT PRIMARY KEY,
            text TEXT NOT NULL,
            embedding vector({VECTOR_DIM}) NOT NULL,
            category TEXT,
            year INT,
            team TEXT,
            "teamCode" TEXT,
            player TEXT
        )
    """)
    # 더 이상 근사 검색을 쓰지 않으므로(위 SET, S15P21A503-544) HNSW 인덱스는
    # upsert()마다 갱신 비용만 드는 죽은 인덱스다 - 제거한다.
    _conn.execute(f"DROP INDEX IF EXISTS {TABLE_NAME}_embedding_hnsw")
    # 사전요약(category='pregame') 청크가 며칠 경기 것인지 저장하는 컬럼
    # (S15P21A503-695) - ADD COLUMN IF NOT EXISTS라 이미 존재하는 운영
    # 테이블에도 안전하게 적용된다(별도 수동 마이그레이션 불필요).
    _conn.execute(f"ALTER TABLE {TABLE_NAME} ADD COLUMN IF NOT EXISTS game_date DATE")


_ensure_table()


def count_rows() -> int:
    return _conn.execute(f"SELECT count(*) FROM {TABLE_NAME}").fetchone()[0]


def existing_docs() -> dict[str, str]:
    """id -> text. 색인 시 변경분만 재임베딩하기 위한 diff용."""
    rows = _conn.execute(f"SELECT id, text FROM {TABLE_NAME}").fetchall()
    return dict(rows)


def upsert(rows: list[dict]) -> None:
    """rows: [{"id", "text", "vector", "category", "year", "team", "teamCode", "player"}, ...]"""
    with _conn.cursor() as cur:
        cur.executemany(
            f"""
            INSERT INTO {TABLE_NAME}
                (id, text, embedding, category, year, team, "teamCode", player)
            VALUES
                (%(id)s, %(text)s, %(vector)s, %(category)s, %(year)s, %(team)s, %(teamCode)s, %(player)s)
            ON CONFLICT (id) DO UPDATE SET
                text = EXCLUDED.text,
                embedding = EXCLUDED.embedding,
                category = EXCLUDED.category,
                year = EXCLUDED.year,
                team = EXCLUDED.team,
                "teamCode" = EXCLUDED."teamCode",
                player = EXCLUDED.player
            """,
            rows,
        )


def upsert_pregame_chunk(event_id: str, text: str, vector: list[float], game_date: str) -> None:
    """경기 하나의 사전요약 전체를 청크 하나로 upsert한다(S15P21A503-695). id는
    event_id 기준이라 같은 경기를 다시 보내면 덮어쓰고, 다른 경기는 별도 행으로
    쌓인다. category/year/team 등 다른 카테고리가 쓰는 필터 컬럼은 이 청크와
    무관해 NULL로 둔다 - 조회는 유사도 검색이 아니라 event_id 직접 매칭으로
    하기 때문."""
    chunk_id = f"pregame-{event_id}"
    with _conn.cursor() as cur:
        cur.execute(
            f"""
            INSERT INTO {TABLE_NAME} (id, text, embedding, category, game_date)
            VALUES (%(id)s, %(text)s, %(vector)s, 'pregame', %(game_date)s)
            ON CONFLICT (id) DO UPDATE SET
                text = EXCLUDED.text,
                embedding = EXCLUDED.embedding,
                game_date = EXCLUDED.game_date
            """,
            {"id": chunk_id, "text": text, "vector": vector, "game_date": game_date},
        )


def get_pregame_chunk(event_id: str) -> str | None:
    """event_id 하나로 사전요약 청크를 단건 조회한다(S15P21A503-696) -
    qna_service가 질문마다 부르는 경로라 목록 전체를 긁는 list_pregame_chunks()
    보다 이 함수를 쓴다."""
    row = _conn.execute(
        f"SELECT text FROM {TABLE_NAME} WHERE id = %s", (f"pregame-{event_id}",)
    ).fetchone()
    return row[0] if row else None


def list_pregame_chunks() -> list[dict]:
    """저장된 사전요약 청크 목록(S15P21A503-695) - 로컬 테스트 도구에서 눈으로
    확인하는 용도."""
    rows = _conn.execute(
        f"SELECT id, game_date, text FROM {TABLE_NAME} WHERE category = 'pregame' ORDER BY id"
    ).fetchall()
    return [
        {"id": r[0], "game_date": r[1].isoformat() if r[1] else None, "text": r[2]}
        for r in rows
    ]


def cleanup_stale_pregame_chunks() -> list[str]:
    """오늘 날짜가 아닌 사전요약 청크를 지운다(S15P21A503-695). 별도 배치 없이
    새 청크를 upsert할 때마다 같이 호출해서 자연스럽게 정리한다."""
    with _conn.cursor() as cur:
        cur.execute(
            f"DELETE FROM {TABLE_NAME} WHERE category = 'pregame' AND game_date < CURRENT_DATE "
            "RETURNING id"
        )
        return [row[0] for row in cur.fetchall()]


def search(query_vector: list[float], k: int, where: str | None) -> list[dict]:
    """where는 where_for_question()이 만든 고정 문자열만 받는다는 전제로 f-string에
    그대로 꽂는다 — 사용자 입력을 직접 where에 넣으면 SQL 인젝션이 되므로 절대 연결하지 말 것.

    where 안의 리터럴 `%`(예: LIKE 'history%')는 %%로 이스케이프한다 — psycopg가 파라미터
    바인딩을 위해 쿼리 문자열의 `%`를 자체적으로 파싱하기 때문에, 이스케이프 없이 그대로
    두면 "only '%s', '%b', '%t' are allowed as placeholders" 에러가 난다.
    """
    where_sql = where.replace("%", "%%") if where else None
    # %(qv)s::vector — <=> 연산자가 여러 타입에 오버로드돼 있어 캐스트 없이는 Postgres가
    # 파라미터 타입을 double precision[]로 잘못 추론한다 (INSERT의 컬럼 매핑과 달리, 여기는
    # 타입을 추론할 대상 컬럼이 없어서 명시적 캐스트가 필요함).
    sql = f"""
        SELECT id, text, category, year, team, "teamCode", player,
               embedding <=> %(qv)s::vector AS distance
        FROM {TABLE_NAME}
        {"WHERE " + where_sql if where_sql else ""}
        ORDER BY embedding <=> %(qv)s::vector
        LIMIT %(k)s
    """
    with _conn.cursor(row_factory=dict_row) as cur:
        cur.execute(sql, {"qv": query_vector, "k": k})
        return cur.fetchall()
