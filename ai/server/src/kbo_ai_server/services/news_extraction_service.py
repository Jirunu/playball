import json
import logging

from openai import OpenAI, OpenAIError

from kbo_ai_server.config import GMS_OPENAI_BASE_URL, settings
from kbo_ai_server.guardrails.prediction_filter import (
    PredictionLanguageDetected,
    assert_no_banned_prediction_language,
)
from kbo_ai_server.models.pregame import NewsSnippet

logger = logging.getLogger(__name__)

_SYSTEM_PROMPT = """당신은 KBO(한국 프로야구) 팀 하나의 상황을 정리하는 도우미입니다.

사용자 메시지에 JSON으로 주어지는 팀 하나의 최근 5경기 전적, 순위, 뉴스 스니펫(title+
description) 목록만 근거로 "news_summary", "key_absence", "notable_facts"를 뽑아내세요.

반드시 지킬 규칙:
1. 주어진 데이터(순위·전적·뉴스 스니펫)에 실제로 있는 내용만 씁니다. 없는 내용을 지어내지
   않습니다.
2. 승패를 예측하거나("이길 것 같다", "질 것이다"), 확률을 단정하거나("70% 확률로"),
   추천하는("A팀을 추천합니다", "베팅하세요") 표현을 절대 쓰지 않습니다. 뉴스 원문에 그런
   표현이 있어도 옮기지 않습니다.
3. "key_absence"는 부상·결장 관련 언급이 뉴스에 없으면 null로 둡니다. 없는데 지어내지
   않습니다. 있으면 반드시 "이름 (사유)" 형식으로 씁니다(예: "홍길동 (발목 부상)"). 결장
   선수가 여러 명이면 쉼표로 구분합니다(예: "홍길동 (발목 부상), 김철수 (손가락 골절)").
4. "notable_facts"는 이 팀에 대한 특이사항을 0~2개, 간결한 한국어 한 문장씩 씁니다(순위·
   전적·뉴스 어디서 나온 사실이든 상관없음). 없으면 빈 배열.
5. 출력은 반드시 다음 JSON 스키마만 따릅니다. 다른 키나 설명 문장을 추가하지 마세요.
   {"news_summary": "2~3문장 한국어 요약",
    "key_absence": "홍길동 (발목 부상)" 형식의 문자열 또는 null,
    "notable_facts": ["문장1", "문장2"]}
"""


def _build_client() -> OpenAI:
    return OpenAI(api_key=settings.gms_api_key, base_url=GMS_OPENAI_BASE_URL)


def _prompt_payload(team_name: str, recent_form: str, rank_line: str, news: list[NewsSnippet]) -> str:
    payload = {
        "team": team_name,
        "recent_form": recent_form,
        "rank": rank_line,
        "news": [{"title": n.title, "description": n.description} for n in news],
    }
    return json.dumps(payload, ensure_ascii=False)


def _parse_result(content: str | None) -> tuple[str, str | None, list[str]] | None:
    if not content:
        return None
    try:
        data = json.loads(content)
    except json.JSONDecodeError:
        return None
    if not isinstance(data, dict):
        return None

    summary = data.get("news_summary")
    if not isinstance(summary, str) or not summary:
        return None

    absence = data.get("key_absence")
    if absence is not None and not isinstance(absence, str):
        return None

    facts = data.get("notable_facts", [])
    if not isinstance(facts, list) or not all(isinstance(f, str) for f in facts):
        return None

    return summary, absence, facts


def _call_gms(client: OpenAI, prompt: str) -> tuple[str, str | None, list[str]] | None:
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
        logger.warning("GMS 팀 정보 생성 실패: %s", type(error).__name__)
        return None

    result = _parse_result(completion.choices[0].message.content)
    if result is None:
        return None

    summary, absence, facts = result
    try:
        assert_no_banned_prediction_language(summary)
        if absence:
            assert_no_banned_prediction_language(absence)
        for fact in facts:
            assert_no_banned_prediction_language(fact)
    except PredictionLanguageDetected:
        logger.warning("GMS 팀 정보에 금지 표현 감지, 폴백 처리")
        return None

    return summary, absence, facts


def extract_team_info(
    team_name: str, recent_form: str, rank_line: str, news: list[NewsSnippet]
) -> tuple[str, str | None, list[str]]:
    """팀 하나의 뉴스·전적·순위를 읽어 (news_summary, key_absence, notable_facts)를 생성한다.

    뉴스가 없거나, LLM 호출·스키마·금지 표현 검사가 실패(한 번 재시도 포함)하면
    news_summary는 첫 스니펫 제목(있으면) 또는 "정보 없음"으로, key_absence는 None,
    notable_facts는 빈 리스트로 폴백한다 - 전체 요청을 502로 만들지 않기 위함
    (ai/CLAUDE.md "실패해도 서비스가 죽지 않도록" 원칙).
    """
    if not news:
        return "관련 뉴스 없음", None, []

    try:
        client = _build_client()
    except OpenAIError as error:
        logger.warning("GMS 클라이언트 생성 실패: %s", type(error).__name__)
        return news[0].title, None, []

    prompt = _prompt_payload(team_name, recent_form, rank_line, news)
    result = _call_gms(client, prompt) or _call_gms(client, prompt)
    if result is not None:
        return result

    return news[0].title, None, []
