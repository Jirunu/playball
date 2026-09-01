"""kbo-chatbot(포트 8010)의 LanceDB 검색을 HTTP로 호출한다.

ai/server가 LanceDB/sentence-transformers 등 임베딩용 무거운 의존성을 직접 들고 있지
않아도 되도록, 검색은 kbo-chatbot에 맡기고 이 서버는 결과(텍스트+메타데이터)만 받아서
가드레일/프롬프트/세션 맥락 처리에 쓴다.
"""

import logging

import httpx
from pydantic import BaseModel

from kbo_ai_server.config import settings

logger = logging.getLogger(__name__)


class RagChunk(BaseModel):
    text: str
    distance: float
    metadata: dict


def retrieve_chunks(question: str, k: int = 3) -> list[RagChunk]:
    """실패(연결 불가, 타임아웃 등)해도 예외를 던지지 않고 빈 리스트로 폴백한다 -
    호출부는 "근거 없음"과 동일하게 취급해 웹 검색 폴백으로 넘어간다."""
    try:
        response = httpx.post(
            f"{settings.kbo_chatbot_base_url}/api/retrieve",
            json={"question": question, "k": k},
            timeout=10.0,
        )
        response.raise_for_status()
    except httpx.HTTPError as error:
        logger.warning("kbo-chatbot RAG 검색 실패: %s", type(error).__name__)
        return []

    return [RagChunk(**chunk) for chunk in response.json().get("chunks", [])]
