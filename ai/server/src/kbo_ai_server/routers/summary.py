from fastapi import APIRouter, HTTPException

from kbo_ai_server.guardrails.prediction_filter import PredictionLanguageDetected
from kbo_ai_server.models.summary import SummaryRequest, SummaryResponse
from kbo_ai_server.services.summary_service import generate_summary

router = APIRouter(tags=["summary"])


@router.post("/summary", response_model=SummaryResponse)
def create_summary(request: SummaryRequest) -> SummaryResponse:
    try:
        return generate_summary(request)
    except PredictionLanguageDetected as exc:
        raise HTTPException(
            status_code=502,
            detail="요약 생성 결과가 가드레일을 통과하지 못했습니다.",
        ) from exc
