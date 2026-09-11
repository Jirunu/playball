import httpx
from fastapi import APIRouter, HTTPException

from kbo_ai_server.config import settings
from kbo_ai_server.models.recap import RecapRequest, RecapResponse

router = APIRouter()

_FAILURE_PREFIXES = (
    "GMS_API_KEY가 설정되지 않아",
    "요약 생성에 실패했습니다",
    "요약 생성 실패:",
)


def _is_failure_summary(summary: str) -> bool:
    return any(summary.startswith(prefix) for prefix in _FAILURE_PREFIXES)


@router.post("/api/recap", response_model=RecapResponse)
def create_recap(request: RecapRequest) -> RecapResponse:
    """경기 결과 요약 - kbo-scraper의 박스스코어 조회 + 복기 생성 2단계를 한 번의
    호출로 묶는다. kbo-scraper의 generate_recap()은 실패해도(서비스가 안 죽도록)
    안내 문구를 200으로 반환하는데, 그걸 그대로 넘기면 BE가 ai_contents에 영구
    저장해버린다 - 알려진 실패 문구는 여기서 502로 바꿔서 BE가 저장하지 않게 한다."""
    try:
        box_score_res = httpx.get(
            f"{settings.kbo_scraper_base_url}/boxscore",
            params={
                "game_date": request.game_date,
                "away_team": request.away_team,
                "home_team": request.home_team,
                "away_score": request.away_score,
                "home_score": request.home_score,
            },
            timeout=30.0,
        )
        box_score_res.raise_for_status()

        recap_res = httpx.post(
            f"{settings.kbo_scraper_base_url}/recap",
            json=box_score_res.json(),
            timeout=30.0,
        )
        recap_res.raise_for_status()
    except httpx.HTTPError as error:
        raise HTTPException(
            status_code=502, detail=f"경기 결과 요약 생성 실패: {type(error).__name__}"
        ) from error

    summary = recap_res.json()["summary"]
    if _is_failure_summary(summary):
        raise HTTPException(status_code=502, detail=summary)

    return RecapResponse(summary=summary)
