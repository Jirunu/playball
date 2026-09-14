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
