from kbo_ai_server.guardrails.prediction_filter import contains_banned_prediction_language
from kbo_ai_server.models.qna import QnaRequest, QnaResponse

_EVASIVE_RESPONSE = (
    "저는 승패를 예측하거나 추천하지 않아요. "
    "대신 최근 전적, 순위 같은 사실 정보를 참고해서 직접 판단해 보세요."
)


def answer_question(request: QnaRequest) -> QnaResponse:
    """LLM 연동 전 스텁 구현.

    유도성 질문("누가 이길 것 같아?" 등) 감지는 가드레일 필터를 그대로 재사용해
    지금도 실제로 동작한다. 사실 기반 답변 생성은 LLM이 붙기 전까지 없는 내용을
    지어내지 않기 위해 미구현 상태를 명시적으로 알린다.
    """
    if contains_banned_prediction_language(request.question):
        return QnaResponse(answer=_EVASIVE_RESPONSE, guardrail_triggered=True)

    raise NotImplementedError("LLM 연동 전이라 사실 기반 답변 생성은 아직 구현되지 않았습니다.")
