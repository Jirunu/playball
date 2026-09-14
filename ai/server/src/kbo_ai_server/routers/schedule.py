import re
from datetime import date as date_cls
from datetime import datetime
from zoneinfo import ZoneInfo

import httpx
from fastapi import APIRouter, HTTPException

from kbo_ai_server.config import settings
from kbo_ai_server.models.schedule import GameInfo, ScheduleResponse

router = APIRouter()

_STATUS_KO_TO_EN = {"예정": "SCHEDULED", "완료": "FINISHED", "취소": "CANCELLED"}
_TIME_RE = re.compile(r"^\d{2}:\d{2}$")
# 컨테이너 시스템 타임존이 뭐든(EC2 호스트는 KST여도 컨테이너는 TZ 환경변수가 없어
# UTC로 도는 경우가 흔함) 항상 한국 날짜 기준으로 "오늘"을 계산하기 위해 명시적으로
# KST를 지정한다(S15P21A503-560, ruff DTZ011).
_KST = ZoneInfo("Asia/Seoul")

# kbo-scraper가 주는 구장 축약명(로컬 실측: 잠실·고척·수원·창원·대전·대구·사직·광주·문학)
# -> 정식명. 표에 없는 키는 축약명을 그대로 내보낸다(null이 아님, S15P21A503-550) -
# 구장 개명·신설(예: 대전 -> 한화생명 볼파크처럼 이름 자체가 바뀌는 경우 포함)이
# 생겨도 화면이 조용히 비거나 에러 나지 않게 하기 위함. 제2구장(울산·포항·청주 등)은
# 실제 출력값을 실측하지 못해 표에 넣지 않았다 - 이 폴백 덕분에 안전하게 축약명
# 그대로 나간다.
_STADIUM_ABBR_TO_FULL = {
    "잠실": "잠실야구장",
    "고척": "고척스카이돔",
    "수원": "수원KT위즈파크",
    "창원": "창원NC파크",
    "대전": "한화생명 볼파크",
    "대구": "대구삼성라이온즈파크",
    "사직": "사직야구장",
    "광주": "광주-기아 챔피언스필드",
    "문학": "인천SSG랜더스필드",
}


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
    target_date = date or datetime.now(_KST).date().isoformat()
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
            stadium=_STADIUM_ABBR_TO_FULL.get(g["stadium"], g["stadium"]),
        )
        for g in response.json()["games"]
    ]
    return ScheduleResponse(date=target_date, games=games)
