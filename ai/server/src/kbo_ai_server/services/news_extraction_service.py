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

사용자 메시지에 JSON으로 주어지는 팀 하나(이하 "이 팀", 사용자 메시지의 "team" 값)의
최근 5경기 전적, 순위, (있으면) 오늘 선발투수, 뉴스 스니펫(title+description) 목록만
근거로 "news_summary"를 뽑아내세요. "starter" 필드가 있으면 이 팀의 오늘 선발투수
이름이니 자연스러운 문장으로 포함하고, 없거나 null이면 선발투수 언급을 하지
않습니다(모른다고 지어내지 않음).

**뉴스 스니펫을 쓰기 전에 스니펫 하나하나를 먼저 이렇게 검토하세요**: 뉴스 검색은
팀 이름이 언급되기만 해도 걸리므로, 상대팀 선수·감독이 주인공인 기사(예: 상대팀
선수가 "이 팀"과의 경기에서 부상당하거나 활약한 기사)가 섞여 들어올 수 있습니다.
각 스니펫이 실제로 "이 팀" 소속 선수·감독·상황을 다루는지, 아니면 다른 팀 소속
인물이 "이 팀" 상대로 한 일을 다루는 것뿐인지 먼저 판정하세요. 후자로 판정된
스니펫은 "news_summary"에서 **그 인물이 "이 팀" 소속인 것처럼** 다루지 않습니다.
"이 팀"의 경기 결과를 설명하면서 상대 선수 이름을 언급하는 것 자체는 괜찮습니다
(예: "OOO 투수에게 막혀 패했다") — 그 선수를 **"이 팀" 소속으로 착각**해서
서술하는 것만 금지합니다.

**특히 주의**: 국가대표 발표·올스타 선정처럼 **여러 팀 선수 이름이 나열되는
기사**는 스니펫이 잘려서 "이 팀" 이름이 스니펫 끝부분에 다른 선수 이름과 함께
살짝 걸리는 경우가 있습니다(예: "...김주원(NC 다이노스)과 이재현(삼성 라이온즈)
박준순(두산..."). 이럴 때 "이 팀" 이름이 스니펫에 등장한다고 해서 그 스니펫에 나온
**다른 선수의** 이슈까지 "이 팀" 것으로 묶어서 반영하지 않습니다.

반드시 지킬 규칙:
1. 주어진 데이터(순위·전적·뉴스 스니펫)에 실제로 있는 내용만 씁니다. 없는 내용을 지어내지
   않습니다.
2. 승패를 예측하거나("이길 것 같다", "질 것이다"), 확률을 단정하거나("70% 확률로"),
   추천하는("A팀을 추천합니다", "베팅하세요") 표현을 절대 쓰지 않습니다. 뉴스 원문에 그런
   표현이 있어도 옮기지 않습니다.
3. "news_summary"는 순위·전적·뉴스에서 나온 사실을 종합해 3~5문장으로 씁니다 -
   최근 성적·순위뿐 아니라 뉴스에서 확인되는 특이사항(부상·결장·화제가 된 경기 내용
   등)도 이 안에 자연스러운 문장으로 녹여서 포함합니다. 특이사항이 뉴스에 없으면
   억지로 만들지 않고 성적·순위 위주로만 3문장 정도로 씁니다. 상대팀 선수 이름을
   아는 경우 언급하는 것은 괜찮습니다(예: "OOO 투수에게 막혀 패했다").
4. 뉴스 스니펫이 잘려서 인물의 이름이 안 보이는 경우(예: "...선발 투수는 두산...",
   "'부상 복귀' 두산 벤..."처럼 이름이 나오기 직전에 끊김)가 있습니다. 이럴 때
   "부상 복귀 선수", "한 선수" 처럼 이름 없이 애매하게 지칭하며 언급하지 않습니다 -
   이름을 모르면 그 사실 자체를 문장에서 뺍니다. 이름이 스니펫에 명확히 있는 경우만
   언급합니다.
5. 출력은 반드시 다음 JSON 스키마만 따릅니다. 다른 키나 설명 문장을 추가하지 마세요.
   {"news_summary": "3~5문장 한국어 요약"}
"""


def _build_client() -> OpenAI:
    return OpenAI(api_key=settings.gms_api_key, base_url=GMS_OPENAI_BASE_URL)


def _prompt_payload(
    team_name: str, recent_form: str, rank_line: str, news: list[NewsSnippet], starter: str | None
) -> str:
    payload = {
        "team": team_name,
        "recent_form": recent_form,
        "rank": rank_line,
        "starter": starter,
        "news": [{"title": n.title, "description": n.description} for n in news],
    }
    return json.dumps(payload, ensure_ascii=False)


def _parse_result(content: str | None) -> str | None:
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

    return summary


def _call_gms(client: OpenAI, prompt: str) -> str | None:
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

    summary = _parse_result(completion.choices[0].message.content)
    if summary is None:
        return None

    try:
        assert_no_banned_prediction_language(summary)
    except PredictionLanguageDetected:
        logger.warning("GMS 팀 정보에 금지 표현 감지, 폴백 처리")
        return None

    return summary


def extract_team_info(
    team_name: str,
    recent_form: str,
    rank_line: str,
    news: list[NewsSnippet],
    starter: str | None = None,
) -> str:
    """팀 하나의 뉴스·전적·순위·(있으면) 선발투수를 읽어 news_summary(3~5문장)를
    생성한다.

    뉴스도 선발투수 정보도 없으면 LLM을 부를 근거가 없어 바로 폴백한다. 뉴스가
    없어도 선발투수만 있으면 LLM을 호출한다(전적·순위·선발투수만으로도 요약 가능).
    LLM 호출·스키마·금지 표현 검사가 실패(한 번 재시도 포함)하면 첫 스니펫 제목
    (있으면) 또는 "정보 없음"으로 폴백한다 - 전체 요청을 502로 만들지 않기 위함
    (ai/CLAUDE.md "실패해도 서비스가 죽지 않도록" 원칙).
    """
    if not news and starter is None:
        return "관련 뉴스 없음"

    try:
        client = _build_client()
    except OpenAIError as error:
        logger.warning("GMS 클라이언트 생성 실패: %s", type(error).__name__)
        return news[0].title if news else "관련 뉴스 없음"

    prompt = _prompt_payload(team_name, recent_form, rank_line, news, starter)
    summary = _call_gms(client, prompt) or _call_gms(client, prompt)
    if summary is not None:
        return summary

    return news[0].title if news else "관련 뉴스 없음"
