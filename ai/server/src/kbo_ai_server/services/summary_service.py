import json
import logging

from openai import OpenAI, OpenAIError

from kbo_ai_server.config import GMS_OPENAI_BASE_URL, settings
from kbo_ai_server.guardrails.prediction_filter import (
    PredictionLanguageDetected,
    assert_no_banned_prediction_language,
)
from kbo_ai_server.guardrails.tone_filter import PoliteToneDetected, assert_consistent_tone
from kbo_ai_server.models.summary import SummaryRequest, SummaryResponse, TeamSummary

logger = logging.getLogger(__name__)

_SYSTEM_PROMPT = """당신은 KBO(한국 프로야구) 경기 사전 요약을 돕는 도우미입니다.

사용자 메시지에 JSON으로 주어지는 양 팀의 최근 전적, 순위, 결장 선수, 시즌 상대전적
정보만 근거로 "notable_facts"를 뽑아내세요.

반드시 지킬 규칙:
1. 주어진 데이터에 실제로 있는 사실만 씁니다. 데이터에 없는 내용을 지어내지 않습니다.
2. 승패를 예측하거나("이길 것 같다", "질 것이다"), 확률을 단정하거나("70% 확률로"),
   추천하는("A팀을 추천합니다", "베팅하세요") 표현을 절대 쓰지 않습니다. 사실 서술만 합니다.
3. 한쪽 팀에만 긍정적이거나 부정적인 사실을 몰아서 고르지 않고, 양 팀에 동일한 카테고리로
   균형 있게 다룹니다.
4. 출력은 반드시 다음 JSON 스키마만 따릅니다. 다른 키나 설명 문장을 추가하지 마세요.
   {"notable_facts": ["사실 문장1", "사실 문장2", ...]}
5. notable_facts는 0개 이상 4개 이하로, 각 문장은 간결한 한국어 한 문장으로 씁니다.
6. 모든 문장의 종결어미는 "~했다"/"~였다"/"~이다" 같은 평서형으로 통일합니다.
   "~했습니다"/"~입니다" 같은 격식체(-습니다체)는 절대 쓰지 않습니다.
   예: "한화는 최근 5경기 중 4패를 기록했다" (O) / "한화는 최근 5경기 중 4패를
   기록했습니다" (X)
"""


def _build_client() -> OpenAI:
    return OpenAI(api_key=settings.gms_api_key, base_url=GMS_OPENAI_BASE_URL)


def _prompt_payload(request: SummaryRequest) -> str:
    payload = {
        "team_a": {
            "name": request.team_a.name,
            "recent_form": request.team_a.recent_form,
            "rank": request.team_a.rank,
            "key_absence": request.team_a.key_absence,
        },
        "team_b": {
            "name": request.team_b.name,
            "recent_form": request.team_b.recent_form,
            "rank": request.team_b.rank,
            "key_absence": request.team_b.key_absence,
        },
        "head_to_head": request.head_to_head,
    }
    return json.dumps(payload, ensure_ascii=False)


def _parse_notable_facts(content: str | None) -> list[str] | None:
    if not content:
        return None
    try:
        data = json.loads(content)
    except json.JSONDecodeError:
        return None
    if not isinstance(data, dict):
        return None
    facts = data.get("notable_facts")
    if not isinstance(facts, list) or not all(isinstance(fact, str) for fact in facts):
        return None
    return facts


def _call_gms(client: OpenAI, prompt: str) -> list[str] | None:
    try:
        completion = client.chat.completions.create(
            model=settings.gms_model,
            messages=[
                {"role": "system", "content": _SYSTEM_PROMPT},
                {"role": "user", "content": prompt},
            ],
            response_format={"type": "json_object"},
        )
    except OpenAIError as error:
        logger.warning("GMS notable facts 생성 실패: %s", type(error).__name__)
        return None

    content = completion.choices[0].message.content
    facts = _parse_notable_facts(content)
    if facts is None:
        return None

    try:
        for fact in facts:
            assert_no_banned_prediction_language(fact)
    except PredictionLanguageDetected:
        logger.warning("GMS notable facts에 금지 표현 감지, 폴백 처리")
        return None

    try:
        for fact in facts:
            assert_consistent_tone(fact)
    except PoliteToneDetected:
        logger.warning("GMS notable facts에 말투 불일치(습니다체) 감지, 폴백 처리")
        return None

    return facts


def _generate_notable_facts(request: SummaryRequest, client: OpenAI | None) -> list[str]:
    try:
        active_client = client or _build_client()
    except OpenAIError as error:
        logger.warning("GMS 클라이언트 생성 실패: %s", type(error).__name__)
        return []

    prompt = _prompt_payload(request)
    facts = _call_gms(active_client, prompt)
    if facts is None:
        facts = _call_gms(active_client, prompt)
    return facts if facts is not None else []


def generate_summary(request: SummaryRequest, client: OpenAI | None = None) -> SummaryResponse:
    """입력 정형 데이터를 출력 스키마로 옮기고, notable_facts는 GMS 경유 LLM으로 생성한다.

    notable_facts는 team_a/team_b/head_to_head 입력 데이터만 근거로 생성하며(RAG 없음),
    구조화 출력이 깨지거나 금지 표현이 섞이면 한 번 재시도 후에도 실패 시 빈 리스트로
    폴백한다 — LLM 호출 실패가 전체 요청을 502로 만들지 않도록 하기 위함.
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
    ]
    for text in texts:
        if text:
            assert_no_banned_prediction_language(text)

    response.notable_facts = _generate_notable_facts(request, client)

    return response
