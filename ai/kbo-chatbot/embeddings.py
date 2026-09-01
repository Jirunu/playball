"""
텍스트 임베딩 (로컬 모델, GMS API 미사용).

ADR: ai/decisions/0002-kbo-chatbot-local-embedding.md
모델: KURE-v1 (nlpai-lab/KURE-v1) - BGE-M3를 한국어로 추가 파인튜닝한 임베딩 모델.
로컬 GPU(있으면)로 서빙하고, 없으면 CPU로 자동 폴백한다.
"""

import torch
from sentence_transformers import SentenceTransformer

_MODEL_NAME = "nlpai-lab/KURE-v1"
_DEVICE = "cuda" if torch.cuda.is_available() else "cpu"
_BATCH_SIZE = 32

_model: SentenceTransformer | None = None


def _get_model() -> SentenceTransformer:
    global _model
    if _model is None:
        _model = SentenceTransformer(_MODEL_NAME, device=_DEVICE)
    return _model


def embed_batch(texts: list[str]) -> list[list[float]]:
    model = _get_model()
    vectors = model.encode(
        texts,
        batch_size=_BATCH_SIZE,
        normalize_embeddings=True,
        show_progress_bar=len(texts) > _BATCH_SIZE,
    )
    return vectors.tolist()
