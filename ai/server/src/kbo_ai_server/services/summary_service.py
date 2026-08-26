from kbo_ai_server.guardrails.prediction_filter import assert_no_banned_prediction_language
from kbo_ai_server.models.summary import SummaryRequest, SummaryResponse, TeamSummary


def generate_summary(request: SummaryRequest) -> SummaryResponse:
    """LLM 연동 전 스텁 구현.

    입력받은 정형 데이터를 출력 스키마로 그대로 옮긴다. notable_facts는 LLM이
    원본 데이터에서 뽑아내는 통찰이라, 스텁 단계에서는 없는 내용을 지어내지
    않기 위해 비워둔다. LLM API 키가 준비되면 이 함수 내부만 교체하면 된다.
    """
    response = SummaryResponse(
        team_a=TeamSummary(**request.team_a.model_dump(exclude={"name"})),
        team_b=TeamSummary(**request.team_b.model_dump(exclude={"name"})),
        head_to_head=request.head_to_head,
        notable_facts=[],
    )

    texts = [
        response.head_to_head,
        response.team_a.key_absence,
        response.team_b.key_absence,
        *response.notable_facts,
    ]
    for text in texts:
        if text:
            assert_no_banned_prediction_language(text)

    return response
