from fastapi import APIRouter, HTTPException

from kbo_ai_server.models.qna import QnaRequest, QnaResponse
from kbo_ai_server.services.qna_service import answer_question

router = APIRouter(tags=["qna"])


@router.post("/qna", response_model=QnaResponse)
def create_qna_answer(request: QnaRequest) -> QnaResponse:
    try:
        return answer_question(request)
    except NotImplementedError as exc:
        raise HTTPException(status_code=501, detail=str(exc)) from exc
