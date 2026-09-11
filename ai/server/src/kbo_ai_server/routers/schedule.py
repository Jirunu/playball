import re
from datetime import date as date_cls

import httpx
from fastapi import APIRouter, HTTPException

from kbo_ai_server.config import settings
from kbo_ai_server.models.schedule import GameInfo, ScheduleResponse

router = APIRouter()

_STATUS_KO_TO_EN = {"예정": "SCHEDULED", "완료": "FINISHED", "취소": "CANCELLED"}
_TIME_RE = re.compile(r"^\d{2}:\d{2}$")


def _to_starts_at(game_date: str, time_str: str | None) -> str | None:
    """date("YYYY-MM-DD")와 time("HH:MM")을 KST ISO 8601 타임스탬프로 합친다.
    time이 없거나 형식이 어긋나면(취소·미정 등) null로 정직하게 비운다."""
    if not time_str or not _TIME_RE.match(time_str):
        return None
    return f"{game_date}T{time_str}:00+09:00"


@router.get("/api/schedule", response_model=ScheduleResponse)
def get_schedule(date: str | None = None) -> ScheduleResponse:
    """경기 일정 - date(YYYY-MM-DD) 생략 시 오늘(KST) 날짜.

    kbo-scraper의 /schedule/{date}를 감싸면서 BE가 바로 쓸 수 있게 다듬는다:
    한국어 상태값을 BE의 KBO_GAME_STATUSES(SCHEDULED/FINISHED/CANCELLED)로 바꾸고,
    date+time을 KST ISO 타임스탬프로 합친다. BE는 이제 kbo-scraper에 직접 접근할
    수 없어(S15P21A503-485) 이 엔드포인트가 유일한 경로다.
    """
    target_date = date or date_cls.today().isoformat()
    try:
        date_cls.fromisoformat(target_date)
    except ValueError as error:
        raise HTTPException(status_code=400, detail="date는 YYYY-MM-DD 형식이어야 합니다.") from error

    try:
        response = httpx.get(
            f"{settings.kbo_scraper_base_url}/schedule/{target_date}", timeout=30.0
        )
        response.raise_for_status()
    except httpx.HTTPError as error:
        raise HTTPException(
            status_code=502, detail=f"경기 일정 조회 실패: {type(error).__name__}"
        ) from error

    games = [
        GameInfo(
            away_team=g["awayTeam"],
            home_team=g["homeTeam"],
            starts_at=_to_starts_at(g["date"], g.get("time")),
            status=_STATUS_KO_TO_EN.get(g["status"], g["status"]),
            away_score=g["awayScore"],
            home_score=g["homeScore"],
        )
        for g in response.json()["games"]
    ]
    return ScheduleResponse(date=target_date, games=games)
