"""로컬 영속 LanceDB 테이블 (ai/kbo-chatbot/.lancedb 에 저장됨, 서버 불필요)."""

import lancedb

from config import VECTOR_DB_DIR

TABLE_NAME = "kbo_stats"

_db = lancedb.connect(str(VECTOR_DB_DIR))


def get_table():
    """테이블이 아직 없으면 None (최초 색인 전)."""
    if TABLE_NAME in _db.table_names():
        return _db.open_table(TABLE_NAME)
    return None


def create_table(rows: list[dict]):
    return _db.create_table(TABLE_NAME, data=rows, mode="overwrite")
