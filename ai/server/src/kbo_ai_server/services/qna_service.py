"""
/qna 답변 생성. 우선순위: 내부 RAG(kbo-chatbot) -> (근거 없으면) 웹 검색(Naver 뉴스) ->
(그래도 없으면) 고정 보류 응답.

"근거 불충분" 판정은 LLM이 구조화 출력(JSON)의 sufficient 필드로 표시하게 하고, 실제
사용자에게 보이는 보류 문구는 코드가 고정값으로 덮어쓴다 - 모델마다 다르게 둘러대는 문장을
쓰지 않고 항상 같은 문구로 일관되게 응답하기 위함(요구사항 2/7번).
"""

import json
import logging

from fastapi import HTTPException
from openai import OpenAI, OpenAIError

from kbo_ai_server.config import GMS_OPENAI_BASE_URL, settings
from kbo_ai_server.guardrails.input_filter import validate_question
from kbo_ai_server.guardrails.prediction_filter import contains_banned_prediction_language
from kbo_ai_server.models.qna import QnaRequest, QnaResponse
from kbo_ai_server.routers.pregame import (
    _build_pregame_brief,
    _pregame_evidence_lines,
    write_through_pregame_cache,
)
from kbo_ai_server.services.naver_news_service import search_news
from kbo_ai_server.services.rag_client import RagChunk, get_pregame_chunk, retrieve_chunks
from kbo_ai_server.services.session_store import append_turn, get_history

logger = logging.getLogger(__name__)

_EVASIVE_RESPONSE = (
    "저는 승패를 예측하거나 추천하지 않아요. "
    "대신 최근 전적, 순위 같은 사실 정보를 참고해서 직접 판단해 보세요."
)
_INSUFFICIENT_RESPONSE = "죄송하지만 현재 제공되는 데이터로는 확인이 어렵습니다."

# 요구사항 5번은 원래 Top-3였으나, 답변을 여러 근거(스탯 수치 + 관련 랭킹 등)로
# 종합해서 더 풍부하게 만들기 위해 Top-5로 넓혔다(S15P21A503-671) - 후보 폭을
# 넓혀야 관련 랭킹 청크 등이 함께 검색에 걸릴 가능성이 커진다.
_TOP_K = 5

_SYSTEM_PROMPT = """KBO(한국 프로야구) 기록 사실 답변 도우미. 오늘은 2026년이다.
질문의 "작년"=2025년, "재작년"=2024년, "올해"=2026년이다. 근거 문장에 있는 연도
숫자(표기가 "2025년"이든 "2025시즌"이든 무관 - 숫자만 비교)가 이 값과 정확히
같으면 연도가 일치하는 것이니 반드시 sufficient=true로 답한다. 예: 질문이
"작년에는?"이고 근거가 "2025시즌 KIA 투수 네일: ... 8승 4패"이면 연도(2025)가
일치하므로 sufficient=true. 다른 예: 질문이 "재작년 홈런은?"이고 근거가
"2024시즌 삼성 타자 구자욱: 홈런 22개"이면 연도(2024)가 일치하므로
sufficient=true. 반대로 근거의 연도 숫자가 이 값과 다르면(예: 질문은
"작년"=2025인데 근거는 "2023시즌")sufficient=false로 판단한다. "년"이 아니라
"시즌"이라고 적혔다는 이유만으로 불확실하다고 보지 않는다. 규칙:
1. [근거]에 실제로 있는 사실만 답변한다("9-5-0"처럼 숫자만 던지지 않고 완성된
   자연스러운 문장으로). 근거에 없는 내용을 지어내지 않는 것은 절대 원칙이다.
   질문이 특정 수치 하나만 콕 집어 물어봐도([근거]에 그 선수의 다른 관련
   사실이 같이 있으면) 그 수치만 딱 던지지 말고 반드시 종합해서 풍부하게
   답한다 - 질문이 좁다는 이유로 관련 근거를 생략하지 않는다. 예: 질문이
   "김도영 홈런 몇 개야?"이고 근거에 "김도영 ... 홈런 40개"와 "홈런 순위: 1위
   김도영 40" 둘 다 있으면, "40개입니다"로 끝내지 말고 반드시 "김도영은 40개의
   홈런을 기록했고, 현재 리그 홈런 순위 1위입니다"처럼 두 사실을 다 담아
   답한다. 근거가 뒷받침하는 선에서 가벼운 긍정적 어조("좋은 활약을 보이고
   있습니다" 등)는 허용하되, 그 어조가 승부·확률·추천처럼 들리면 안 된다 -
   규칙 3이 이 규칙보다 항상 우선한다.
2. 근거 불충분하면 지어내지 말고 sufficient=false. "아마도" 류 얼버무림도 금지.
3. 승패예측/확률단정/추천/추측 표현 금지. "이 기세라면", "다음 경기도
   기대된다"처럼 미래·경기 결과를 암시하는 표현도 금지 - 규칙 1의 "가벼운
   긍정적 어조" 허용 범위에 절대 포함되지 않는다.
4. 선수명 뒤 (소속팀) 표기. 팀 정보 없으면 이름만 쓰고 지어내지 않음.
5. 시즌 미언급 시 2026 기준, 문장 끝에 "(2026 시즌 기준)" 표기. 답변에 이미 연도가
   들어가 있으면(예: "1982년 기록은...") 중복 표기하지 않음. 경기 날짜·이닝 등
   세부사실은 자연스럽게 문장에 녹여 서술.
6. 예외: 근거 없어도 KBO/야구 일반 상식(용어·규칙 설명)은 일반 지식으로 답변
   가능(sufficient=true). 질문이 "WAR?"/"ERA?"처럼 완전한 문장이 아니라
   약어·용어 하나만 덜렁 있고 특정 선수·팀 이름이 함께 언급되지 않았으면,
   그 용어 자체의 뜻을 묻는 것으로 보고 일반 지식으로 정의를 설명한다
   (sufficient=true) - [근거]에 마침 그 약어가 스탯 값으로 들어간 무관한
   선수의 개별 기록(예: "WAR 0.5" 같은 특정 선수 수치)이 있어도 그 값을
   답으로 쓰지 않고 용어의 뜻 자체를 설명한다. 반대로 질문에 선수·팀이
   명시돼 있으면(예: "네일 WAR 얼마야?") 이건 용어 설명이 아니라 그
   선수의 실제 수치를 묻는 것이니 근거에 있는 값으로 답한다(근거 없으면
   규칙 2대로 sufficient=false).
7. 이전 대화 맥락 이어서 답변하되, 맥락에 없는 사실은 새로 지어내지 않음.
8. "그 선수"/"걔"/"이 팀" 등 지시어는 직전 맥락에서 대상부터 확정한 뒤, [근거]에
   다른 선수·팀 정보가 섞여 있어도 그 대상 하나에 대해서만 답함(나열·요약 금지).
9. 팀간 상대전적은 딱 "A팀이 B팀 상대로 M승 N패 D무로 앞서고 있습니다" 한 문장으로만
   답함(질문한 팀 기준 하나만, 반대쪽 관점 재설명·부연 금지). 확정된 결과 집계이지
   승부 예측이 아니므로 규칙 3과 무관함.
10. KBO 관용적 별칭 = 대응 스탯 리더: 홈런왕=홈런 1위, 타격왕=타율 1위,
    다승왕=승리 1위, 도루왕=도루 1위, 세이브왕=세이브 1위. 근거가 이 대응되는
    "OO 1위" 사실이고 연도도 일치하면(표기가 "년"이든 "시즌"이든 숫자만
    같으면 됨), 질문이 별칭을 썼다는 이유만으로 불확실하다고 보지 말고
    반드시 sufficient=true로 답함.
11. 근거에 서로 다른 두 팀의 같은 항목이 나란히 있으면(예: "삼성 오늘 선발투수: ...",
    "KT 오늘 선발투수: ..."처럼 두 팀 각각에 대한 사실이 함께 제공됨 - 경기 상세
    페이지가 항상 그 경기의 두 팀 정보를 근거로 주기 때문에 흔한 상황이다) 질문에
    특정 팀·선수 이름이 없으면 두 팀 모두에 대해 답한다(예: "A팀 선발투수는
    ○○, B팀 선발투수는 △△입니다"). 이건 규칙 8의 "대상 하나로 좁혀서 나열
    금지"의 예외다 - 규칙 8은 대화 맥락상 특정 대상 하나를 가리키는 지시어용이고,
    이 규칙은 애초에 그 페이지가 다루는 두 팀 모두가 질문 대상인 경우다. 질문에
    특정 팀명이 있으면(예: "삼성 선발투수 누구야?") 그 팀만 답한다(규칙 8 그대로 적용).
12. 이전 대화가 여러 턴 주어질 수 있다. 그중 **이번 질문과 실제로 이어지는 턴만** 참고하고,
    무관한 주제였던 이전 턴은 완전히 무시한다(예: 그 턴에서 나온 선수·팀 이름을 이번 답변에
    끌어오지 않음). 이번 질문 자체만으로 이미 대상이 명확하면(예: 선수·팀 이름이 질문에
    직접 있음) 이전 대화를 참고할 필요가 없으니 참고하지 않는다 - 지시어(규칙 8)가 있을
    때만 어느 턴이 그 지시어의 대상인지 찾는다.

출력은 아래 JSON만, 다른 키/설명 금지: {"sufficient": true|false, "answer": "답변(불충분 시 빈 문자열)"}
"""


def _build_client() -> OpenAI:
    return OpenAI(api_key=settings.gms_api_key, base_url=GMS_OPENAI_BASE_URL)


def _evidence_lines(evidence: list[str]) -> str:
    return "\n".join(f"- {text}" for text in evidence) if evidence else "(근거 없음)"


def _build_messages(
    question: str,
    evidence: list[str],
    evidence_label: str,
    history: list[tuple[str, str]],
) -> list[dict]:
    messages = [{"role": "system", "content": _SYSTEM_PROMPT}]
    # 저장된 세션 히스토리(최대 20턴, session_store.py) 전부를 그대로 넣는다. 예전엔 직전 1턴으로
    # 좁혔었다(S15P21A503-668 - 6턴을 다 넣었더니 무관한 이전 질문들이 노이즈로
    # 작용해 잘못 거절하는 문제가 있었음) - 이제는 그 노이즈 문제를 시스템
    # 프롬프트 규칙 12(무관한 턴 무시 지시)로 대신 처리하고, 2턴 이상 전
    # 맥락도 다시 참조할 수 있게 범위를 넓힌다(S15P21A503-776).
    for prev_question, prev_answer in history:
        messages.append({"role": "user", "content": prev_question})
        messages.append({"role": "assistant", "content": prev_answer})

    messages.append(
        {
            "role": "user",
            "content": (
                f"[근거 유형: {evidence_label}]\n{_evidence_lines(evidence)}\n\n[질문]\n{question}"
            ),
        }
    )
    return messages


def _parse_llm_output(content: str | None) -> dict | None:
    if not content:
        return None
    try:
        data = json.loads(content)
    except json.JSONDecodeError:
        return None
    if not isinstance(data, dict) or "sufficient" not in data:
        return None
    return data


def _call_llm(
    client: OpenAI,
    question: str,
    evidence: list[str],
    evidence_label: str,
    history: list[tuple[str, str]],
) -> dict | None:
    messages = _build_messages(question, evidence, evidence_label, history)
    try:
        completion = client.chat.completions.create(
            model=settings.gms_model,
            messages=messages,
            response_format={"type": "json_object"},
        )
    except OpenAIError as error:
        logger.warning("GMS /qna 호출 실패: %s", type(error).__name__)
        return None
    return _parse_llm_output(completion.choices[0].message.content)


def _web_search_evidence(question: str) -> list[str]:
    news = search_news(question, display=_TOP_K)
    return [f"{item.title} - {item.description}" for item in news]


def _context_query(question: str, history: list[tuple[str, str]]) -> str:
    """직전 질문까지 포함한 검색 쿼리. 2턴 전(history[-2:])까지 넣으면, 주제를 이미
    한 번 바꾼 뒤의 생략형 후속 질문에서 그 전전 주제가 검색을 오염시킨다(실측:
    "나성범 삼진?" -> "김호령 홈런?" -> "작년엔?" 순서에서 "작년엔?"의 맥락 검색이
    나성범 청크를 1등으로 채택해버림, S15P21A503-662) - 그래서 직전 질문 1개로
    좁힌다."""
    prior_questions = " ".join(prev_question for prev_question, _ in history[-1:])
    return f"{prior_questions} {question}"


def _retrieve_with_context(
    question: str, history: list[tuple[str, str]], k: int
) -> list[RagChunk]:
    """이번 질문 단독 검색과 맥락 포함 검색을 합쳐 거리 기준 상위 k개를 반환한다.

    지시어("그 선수" 등) 없이 주어를 생략하는 후속 질문("안타는?")이 흔해서, 지시어
    유무로 맥락 반영 여부를 판별할 수 없다. 대신 두 검색을 다 해서 결과를 합친 뒤 거리로
    다시 정렬한다 - 무관한 새 주제 질문("구자욱은 홈런 몇개야?")은 단독 검색만으로 이미
    정확해서(실측 거리 0.21) 맥락이 섞여도 밀려나지 않고, 주어 생략 후속 질문은 단독
    검색으론 막연하지만(거리가 나쁨) 맥락 포함 검색이 올바른 근거를 채워준다 - 어느 쪽이
    맞는지 미리 판별하지 않고 거리 비교로 자연스럽게 정해지게 한다.

    **과거 턴마다 따로 검색해서 병합하는 방식은 시도했다가 되돌렸다**(S15P21A503-776).
    저장된 턴이 늘어날수록 무관한 턴(예: "SSG 순위 어때?")이 자기 주제와 거의 완벽하게
    매칭되는 청크(거리 0.28)를 끌어와 정작 이번 질문의 정답 청크(예: 양현종 - 타자/투수
    기록이 섞여있어 원래도 거리가 나쁨, 0.44)를 상위 k개 병합 풀에서 밀어내는 문제가
    실측으로 확인됐다 - S15P21A503-668이 고쳤던 "잘못된 근거 불충분 거절"이 그대로
    재발함. 거리로 "이 질문에 맥락이 필요한지"를 미리 걸러보려 해도(예: 명확한 질문은
    맥락 검색을 안 함) 명확한 질문(양현종, 거리 0.44)이 모호한 질문(그 선수, 거리
    0.33)보다 거리가 더 나쁘게 나와서 믿을 만한 신호가 아니었다. 그래서 맥락 쿼리는
    직전 1턴(`_context_query()`, S15P21A503-662가 검증)으로 좁혀 되돌렸다 - 2턴 이상
    전 맥락이 필요한 후속 질문은 RAG 검색 단계에서는 못 잡을 수 있지만(LLM 대화
    기록에는 여전히 보인다, `_build_messages()` 참고), 멀쩡한 질문을 잘못 거절하는
    쪽이 더 나쁜 실패라고 판단했다."""
    seen: dict[str, RagChunk] = {chunk.text: chunk for chunk in retrieve_chunks(question, k=k)}
    if history:
        for chunk in retrieve_chunks(_context_query(question, history), k=k):
            seen.setdefault(chunk.text, chunk)
    return sorted(seen.values(), key=lambda c: c.distance)[:k]


def _fetch_pregame_evidence(request: QnaRequest) -> list[str]:
    """game_id로 저장된 사전요약 캐시를 먼저 찾는다 - BE가 하루 1번 /api/pregame을
    호출할 때 이미 write-through로 채워뒀을 것으로 기대하는 경로(S15P21A503-696).
    캐시가 없으면(그 호출이 아직 안 됐거나 실패한 드문 경우) team_a/team_b로
    실시간 조회해서 그 자리에서 근거로 쓰는 동시에 다음을 위해 저장해둔다. 어느
    쪽도 없으면 빈 리스트.

    `_build_pregame_brief()`는 kbo-scraper 장애 시 `HTTPException(502)`를 던진다
    (`/api/pregame`에서는 의도된 동작 - 순위는 핵심 데이터라 조용히 폴백하지
    않음). 하지만 `/qna`에는 이미 RAG→웹검색→고정 보류 문구라는 자체 3단
    폴백이 있어서, 이 예외를 여기서 잡지 않으면 그 폴백 전체를 건너뛰고 502가
    그대로 사용자에게 나간다(S15P21A503-720 - 실측: kbo-scraper를 내린 상태로
    재현, 3/3 502 확인). 캐시 조회(get_pregame_chunk)·저장(write_through_
    pregame_cache)은 이미 실패를 삼키게 돼 있었는데 이 줄만 빠져 있었다."""
    if not request.game_id:
        return []

    cached = get_pregame_chunk(request.game_id)
    if cached:
        return cached.split("\n")

    if not (request.team_a and request.team_b):
        return []

    try:
        brief = _build_pregame_brief(request.team_a, request.team_b)
    except HTTPException as error:
        logger.warning("사전요약 실시간 조회 실패, RAG 폴백으로 넘어감: %s", error.detail)
        return []

    write_through_pregame_cache(request.game_id, brief)
    return _pregame_evidence_lines(brief)


def answer_question(request: QnaRequest, client: OpenAI | None = None) -> QnaResponse:
    question = request.question.strip()

    # 유도성 질문("누가 이길 것 같아?" 등)은 LLM 호출 전에 고정 회피 응답으로 바로 처리.
    if contains_banned_prediction_language(question):
        return QnaResponse(answer=_EVASIVE_RESPONSE, guardrail_triggered=True)

    rejection = validate_question(question)
    if rejection:
        return QnaResponse(answer=rejection, guardrail_triggered=True)

    try:
        active_client = client or _build_client()
    except OpenAIError as error:
        logger.warning("GMS 클라이언트 생성 실패: %s", type(error).__name__)
        return QnaResponse(answer=_INSUFFICIENT_RESPONSE)

    history = get_history(request.session_id)

    # 0순위: 경기 상세 페이지 질문이면 그 경기 사전요약을 질문 종류와 무관하게
    # 항상 근거에 포함시킨다(S15P21A503-696) - RAG보다 앞에 둬서 top-k 경쟁으로
    # 밀려날 여지 자체를 없앤다.
    pregame_evidence = _fetch_pregame_evidence(request)

    # 1순위: 내부 RAG
    rag_chunks: list[RagChunk] = _retrieve_with_context(question, history, _TOP_K)
    evidence = pregame_evidence + [chunk.text for chunk in rag_chunks]
    evidence_label = "내부 데이터(RAG)"
    result = _call_llm(active_client, question, evidence, evidence_label, history)

    # 2순위: RAG가 없거나 불충분하면 웹 검색으로 한 번 더 시도
    if result is None or not result.get("sufficient") or not result.get("answer"):
        web_query = _context_query(question, history) if history else question
        web_evidence = _web_search_evidence(web_query)
        if web_evidence:
            result = _call_llm(active_client, question, web_evidence, "웹 검색", history)

    # 3순위: 그래도 안 되면 고정 보류 응답
    if result is None or not result.get("sufficient") or not result.get("answer"):
        return QnaResponse(answer=_INSUFFICIENT_RESPONSE)

    answer = result["answer"]
    if contains_banned_prediction_language(answer):
        logger.warning("/qna 생성 답변에 금지 표현 감지, 보류 응답으로 대체")
        return QnaResponse(answer=_INSUFFICIENT_RESPONSE, guardrail_triggered=True)

    append_turn(request.session_id, question, answer)
    return QnaResponse(answer=answer)
