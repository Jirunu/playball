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


def get_pregame_chunk(game_id: str) -> str | None:
    """S15P21A503-696 - game_id로 저장된 사전요약 캐시를 조회한다. 없거나(404)
    실패하면 None으로 폴백한다 - 호출부가 실시간 조회로 넘어간다."""
    try:
        response = httpx.get(
            f"{settings.kbo_chatbot_base_url}/api/index/{game_id}", timeout=10.0
        )
        if response.status_code == 404:
            return None
        response.raise_for_status()
    except httpx.HTTPError as error:
        logger.warning("kbo-chatbot 사전요약 캐시 조회 실패: %s", type(error).__name__)
        return None
    return response.json()["text"]


def index_pregame_chunk(game_id: str, text: str, game_date: str) -> None:
    """S15P21A503-696 - 실시간 조회한 사전요약을 write-through로 저장한다.
    실패해도 예외를 던지지 않는다 - 캐싱은 부가 기능이라 답변 자체를 막으면
    안 된다."""
    try:
        response = httpx.post(
            f"{settings.kbo_chatbot_base_url}/api/index",
            json={"event_id": game_id, "text": text, "game_date": game_date},
            timeout=15.0,
        )
        response.raise_for_status()
    except httpx.HTTPError as error:
        logger.warning("kbo-chatbot 사전요약 캐시 저장 실패: %s", type(error).__name__)
