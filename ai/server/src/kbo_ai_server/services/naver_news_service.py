import html
import logging
import re

import httpx
from pydantic import BaseModel

from kbo_ai_server.config import settings

logger = logging.getLogger(__name__)

_NAVER_NEWS_URL = "https://naverapihub.apigw.ntruss.com/search/v1/news"
_TAG_RE = re.compile(r"<[^>]+>")


class NewsItem(BaseModel):
    title: str
    description: str
    link: str
    pub_date: str


def _clean_text(text: str) -> str:
    """Naver 응답의 <b> 태그와 HTML 엔티티를 제거한다."""
    return html.unescape(_TAG_RE.sub("", text)).strip()


def search_news(query: str, display: int = 5) -> list[NewsItem]:
    """NAVER API HUB 뉴스 검색 API 호출."""

    if (
        not settings.naver_news_client_id
        or not settings.naver_news_client_secret
    ):
        logger.warning(
            "NAVER_NEWS_CLIENT_ID/SECRET이 설정되지 않아 "
            "뉴스 검색을 건너뜁니다."
        )
        return []

    try:
        response = httpx.get(
            _NAVER_NEWS_URL,
            headers={
                "X-NCP-APIGW-API-KEY-ID":
                    settings.naver_news_client_id,
                "X-NCP-APIGW-API-KEY":
                    settings.naver_news_client_secret,
            },
            params={
                "query": query,
                "display": display,
                "start": 1,
                "sort": "date",
                "format": "json",
            },
            timeout=5.0,
        )

        response.raise_for_status()

    except httpx.HTTPError as error:
        logger.warning(
            "네이버 뉴스 검색 실패 (query=%s): %s",
            query,
            type(error).__name__,
        )
        return []

    items = response.json().get("items", [])

    return [
        NewsItem(
            title=_clean_text(item.get("title", "")),
            description=_clean_text(item.get("description", "")),
            link=item.get("link", ""),
            pub_date=item.get("pubDate", ""),
        )
        for item in items
    ]