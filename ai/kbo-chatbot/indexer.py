"""
ai/dataset의 데이터 파일들(선수/팀 통산 기록, 투수vs타자 등)을 청크화해서 LanceDB에
색인한다. 이미 저장된 청크와 텍스트가 동일하면 재임베딩을 건너뛰고 변경/신규분만 갱신한다.
변경분을 10등분해서 진행률(10% 단위)을 출력한다 - 중간에 죽어도 그때까지 upsert된 청크는
남아있다 (재실행하면 이미 반영된 건 다시 건드리지 않음).

실행 순서: (1) kbo-*.py 등 스크래핑 -> (2) ai/dataset/merge_*.py -> (3) 이 스크립트
"""

import sys

if sys.stdout.encoding and sys.stdout.encoding.lower() != "utf-8":
    sys.stdout.reconfigure(encoding="utf-8")

from chunking import build_all_chunks
from embeddings import embed_batch
from vector_store import create_table, get_table

_NUM_SLICES = 10


def _to_rows(items: list[tuple[str, str, dict]], vectors: list[list[float]]) -> list[dict]:
    return [
        {"id": chunk_id, "text": text, "vector": vector, **metadata}
        for (chunk_id, text, metadata), vector in zip(items, vectors)
    ]


def _slices(items: list, num_slices: int) -> list[list]:
    if not items:
        return []
    size = -(-len(items) // num_slices)  # 올림 나눗셈
    return [items[i : i + size] for i in range(0, len(items), size)]


def _embed_and_upsert(table, items: list[tuple[str, str, dict]]) -> None:
    """items를 슬라이스로 나눠 임베딩 + upsert 하면서 10% 단위로 진행률을 찍는다."""
    total = len(items)
    done = 0
    last_reported = 0

    for batch in _slices(items, _NUM_SLICES):
        vectors = embed_batch([t for _, t, _ in batch])
        rows = _to_rows(batch, vectors)

        (
            table.merge_insert("id")
            .when_matched_update_all()
            .when_not_matched_insert_all()
            .execute(rows)
        )

        done += len(batch)
        pct = done * 100 // total
        milestone = (pct // 10) * 10
        if milestone > last_reported:
            print(f"임베딩 진행률 {milestone}% ({done}/{total}개)")
            last_reported = milestone

    if last_reported < 100:
        print(f"임베딩 진행률 100% ({total}/{total}개)")


def run() -> None:
    chunks = build_all_chunks()
    table = get_table()

    if table is None:
        print(f"신규 테이블 생성: 전체 {len(chunks)}개 임베딩")
        slices = _slices(chunks, _NUM_SLICES)
        first, rest = slices[0], slices[1:]

        vectors = embed_batch([t for _, t, _ in first])
        table = create_table(_to_rows(first, vectors))
        print(f"임베딩 진행률 10% ({len(first)}/{len(chunks)}개)")

        remaining = [item for s in rest for item in s]
        if remaining:
            _embed_and_upsert(table, remaining)

        print(f"색인 완료: {len(chunks)}개")
        return

    existing = table.to_pandas()[["id", "text"]]
    existing_docs = dict(zip(existing["id"], existing["text"]))

    to_upsert = [(i, t, m) for i, t, m in chunks if existing_docs.get(i) != t]
    print(f"전체 청크 {len(chunks)}개 중 변경분 {len(to_upsert)}개")

    if not to_upsert:
        print("갱신할 내용 없음")
        return

    _embed_and_upsert(table, to_upsert)
    print(f"색인 완료: {len(to_upsert)}개 upsert (테이블 전체 {table.count_rows()}개)")


if __name__ == "__main__":
    run()
