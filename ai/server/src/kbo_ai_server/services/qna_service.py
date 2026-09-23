"""
/qna 답변 생성. 우선순위: 내부 RAG(kbo-chatbot) -> (근거 없으면) 웹 검색(Naver 뉴스) ->
(그래도 없으면) 고정 보류 응답.

"근거 불충분" 판정은 LLM이 구조화 출력(JSON)의 sufficient 필드로 표시하게 하고, 실제
사용자에게 보이는 보류 문구는 코드가 고정값으로 덮어쓴다 - 모델마다 다르게 둘러대는 문장을
쓰지 않고 항상 같은 문구로 일관되게 응답하기 위함(요구사항 2/7번).
"""

import json
import logging
import re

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
# S15P21A503-784 - 오프토픽 차단은 "데이터가 없어서"가 아니라 "질문 자체가 범위
# 밖이라서"라 _INSUFFICIENT_RESPONSE와 사유가 다르다. 욕설(validate_question)이
# 이미 별도 문구를 쓰는 것과 같은 이유로 분리한다 - 사용자가 어떻게 다시 물어야
# 하는지 알 수 있게.
_OFFTOPIC_RESPONSE = (
    "저는 KBO 야구 관련 질문에만 답변할 수 있어요. 야구와 관련된 질문을 해주세요."
)

# S15P21A503-889 - "A B 상대전적/맞대결" 형태 질문이 근거를 못 찾으면(예: 등판
# 경기가 적어 타자vs투수 맞대결 데이터가 아예 없는 경우) 일반 _INSUFFICIENT_RESPONSE로
# 뭉뚱그리지 않고 구체적으로 안내한다. **"둘이 한 번도 안 붙었다"고 단정하지
# 않는다** - 크롤링이 놓친 것뿐일 수도 있어서, 확정 주장은 새로운 환각 위험이다.
# "타자 vs 투수"처럼 카테고리를 못박지도 않는다 - 이 정규식은 팀간 상대전적
# 질문("삼성 NC 상대전적")도 똑같이 매칭하므로, 어느 쪽이든 맞는 중립적 문구만 쓴다.
_PLAYER_HEAD_TO_HEAD_RE = re.compile(
    r"^(\S{2,10})\s+(\S{2,10})\s*(?:상대전적|맞대결)\s*(?:이|가)?\s*"
    r"(?:어때|어떻대|어떻게\s*돼|궁금해)?\s*\??$"
)


def _head_to_head_not_found_response(name_a: str, name_b: str) -> str:
    return (
        f"{name_a}와 {name_b}의 상대전적 기록을 찾지 못했습니다. "
        "아직 실제 경기에서 맞붙지 않았거나 자료가 부족한 경우일 수 있습니다."
    )


# S15P21A503-XXX - "김민준"처럼 KBO 데이터에 실제로 존재하는 동명이인을 RAG가 둘 다
# 근거로 끌어오면, LLM이 서로 다른 사람의 사실을 하나로 합쳐서 답해버리는 게 실사용
# 중 확인됐다(예: SSG 투수 김민준의 방어율 + SSG 타자 김민준의 타율 + 그 타자의 KT
# 김민혁 상대 맞대결 기록을 한 사람 얘기처럼 서술). S15P21A503-889가 RAG 검색을
# 개선하면서 근거를 더 잘 찾아오게 된 부작용으로 이 문제가 더 잘 드러났다.
#
# 판정 기준: **같은 이름 + 같은 연도**인데 (팀, 카테고리)가 다른 근거가 섞여
# 있으면 동명이인으로 본다. 연도를 같이 묶는 이유 - 한 시즌 안에서는 한 사람이
# 두 팀 소속일 수 없으니 "같은 해에 팀이 다름"은 동명이인의 확실한 증거이지만,
# "여러 해에 걸쳐 팀이 다름"은 트레이드·FA로 이적한 같은 사람일 수 있어 오탐
# 위험이 크다 - 연도로 묶지 않으면 커리어 내내 여러 팀을 거친 흔한 선수까지
# 동명이인으로 잘못 걸러진다. **같은 팀·다른 카테고리**(투수 겸 타자로 동시에
# 잡히는 경우 - 실제 KBO에서 같은 시즌에 둘 다 유의미한 기록을 남기는 건 사실상
# 불가능하다)도 포함한다. `hit_vs_pit` 청크는 `player`가 "투수A vs 타자B" 형식이라
# 이름 하나가 아니므로 판정에서 제외한다.
def _name_collision(chunks: list[RagChunk]) -> tuple[str, set[tuple[str, str]]] | None:
    identities: dict[tuple[str, object], set[tuple[str, str]]] = {}
    for chunk in chunks:
        player = chunk.metadata.get("player")
        category = chunk.metadata.get("category")
        team = chunk.metadata.get("team")
        year = chunk.metadata.get("year")
        if not player or not category or category == "hit_vs_pit":
            continue
        identities.setdefault((player, year), set()).add((team or "", category))

    for (name, _year), pairs in identities.items():
        teams = {team for team, _ in pairs}
        categories = {category for _, category in pairs}
        if len(teams) >= 2 or {"hitter", "pitcher"} <= categories:
            return name, pairs
    return None


# 화면에 보여줄 한글 라벨. 여기 없는 카테고리(팀 기록 등)는 원문 그대로 노출한다 -
# 동명이인 판정 자체(위 _name_collision)는 이 매핑과 무관하게 원문 카테고리로 한다.
_CATEGORY_LABELS = {"hitter": "타자", "pitcher": "투수", "defense": "수비수", "runner": "주루"}


def _name_collision_response(name: str, pairs: set[tuple[str, str]]) -> str:
    labels = sorted(
        f"{team} {_CATEGORY_LABELS.get(category, category)}" if team else _CATEGORY_LABELS.get(category, category)
        for team, category in pairs
    )
    labels_str = ", ".join(labels)
    return (
        f"'{name}'이라는 이름의 선수가 여러 명 있어요({labels_str}). "
        "팀 이름이나 투수/타자 구분을 같이 말씀해 주시면 정확히 답변드릴게요."
    )


# S15P21A503-784 - 규칙 6(b)만으로는 안 지켜져서 evidence 맨 앞에 다시 못박는 문구.
_CONTEXT_TERM_REMINDER = (
    "[참고: 직전 대화에서 특정 선수/팀이 이미 언급됐다면, 이번 질문이 \"WHIP은?\"처럼"
    " 짧은 용어만 있어도 그 선수/팀의 실제 수치를 묻는 후속 질문입니다. 아래 근거에"
    " 그 선수/팀의 해당 수치가 있으면 반드시 그 값으로 답하고, 용어 뜻 설명으로"
    " 답하지 않습니다."
)

# S15P21A503-784 - "OO가 뭐야?" 형태에서 일반 지식으로 뜻을 설명해도 되는 용어
# 목록(규칙 6과 동일). 프롬프트 지시만으로는(4번 시도 - 시스템 프롬프트 문구 변경
# 2회 + evidence 맨 앞에 못박기 1회) LLM이 이 목록 밖 용어(RAG/백엔드 등)도 계속
# 답변해버리는 게 실측으로 확인돼서, 아예 코드에서 LLM 호출 전에 걸러낸다
# (_is_offtopic_bare_term_question 참고). S15P21A503-796 - 처음 29개에서 세이버
# 메트릭스·경기 상황·타순·포지션까지 대폭 확장(낫아웃/매직넘버류 오탐 거절 방지).
# 영문 약어는 전부 소문자로 넣는다 - _is_offtopic_bare_term_question()이
# `term.lower()`로 비교하기 때문(대문자로 넣으면 절대 안 걸림).
_TERM_WHITELIST = {
    # 타격
    "타율", "avg", "ba",
    "출루율", "obp",
    "장타율", "slg",
    "ops", "ops+",
    "타석", "pa",
    "타수", "ab",
    "안타", "h",
    "단타",
    "2루타", "2b",
    "3루타", "3b",
    "홈런", "hr",
    "타점", "rbi",
    "득점", "r",
    "장타",
    "희생타",
    "희생번트",
    "희생플라이", "희플", "sf",
    "번트",
    "병살타", "gdp",
    "삼진", "탈삼진", "so", "k",
    "볼넷", "bb",
    "사구", "몸에 맞는 공", "몸맞공", "데드볼", "hbp",
    "고의사구", "자동고의사구",
    "득점권",
    "출루",
    "babip",
    "iso",
    "woba",
    "wrc+",
    "만루홈런",
    "그랜드슬램",


    # 투구
    "방어율", "평균자책점", "era",
    "whip",
    "fip",
    "xfip",
    "era+",
    "war",
    "이닝", "ip",
    "투구수",
    "피안타",
    "피홈런",
    "실점",
    "자책점",
    "폭투", "wp",
    "보크", "bk",
    "승", "w",
    "승리",
    "패", "l",
    "패배",
    "세이브", "sv",
    "홀드", "hld",
    "퀄리티스타트", "퀄스", "qs",
    "완투", "cg",
    "완봉", "sho",
    "노히트노런",
    "퍼펙트게임",
    "선발",
    "선발투수",
    "불펜",
    "중간계투",
    "마무리",
    "마무리투수",
    "k/9",
    "bb/9",
    "k/bb",

    # 주루
    "도루", "sb",
    "도루성공",
    "도루실패", "cs",
    "견제",
    "견제사",
    "주루사",
    "주자",
    "포일",

    # 수비
    "실책", "e",
    "수비율", "fpct",
    "보살", "a",
    "자살", "po",
    "병살",
    "병살플레이",
    "더블플레이", "dp",
    "포구",
    "송구",
    "인필드플라이",
    "인필드플라이아웃",

    # 경기 진행 / 상황
    "스트라이크",
    "볼",
    "파울",
    "낫아웃",
    "스윙",
    "루킹",
    "끝내기",
    "역전",
    "동점",
    "연장",
    "연승",
    "연패",
    "게임차",
    "승차",
    "위닝시리즈",
    "스윕",
    "루징시리즈",
    "홈경기",
    "원정경기",
    "서스펜디드",
    "콜드게임",

    # 주자 / 아웃카운트
    "만루",
    "무사",
    "1사",
    "2사",
    "무사만루",
    "1사만루",
    "2사만루",

    # 타순
    "타순",
    "1번타자",
    "2번타자",
    "3번타자",
    "4번타자",
    "5번타자",
    "6번타자",
    "7번타자",
    "8번타자",
    "9번타자",
    "테이블세터",
    "클린업",

    # 포지션
    "투수",
    "포수",
    "1루수",
    "2루수",
    "3루수",
    "유격수",
    "좌익수",
    "중견수",
    "우익수",
    "내야수",
    "외야수",
    "지명타자",
    "dh",
}

# "<용어>가/이/는/은 뭐야/뭐임/뭐예요/무엇이야?" 형태만 좁게 잡는다 - 오탐(정상
# 질문을 이 패턴으로 잘못 잡는 것)을 피하려고 일부러 좁게 만들었다. 이 패턴에
# 안 걸리는 다른 형태의 무관 질문(예: "RAG 설명해줘")은 기존처럼 RAG/LLM
# 파이프라인을 그대로 타고, 근거가 없으면 규칙 2대로 자연스럽게 거절된다.
#
# 용어 캡처 그룹이 `[가-힣]`을 포함해서, 뒤에 오는 조사(이/가/은/는)까지 욕심껏
# 먹어버린 채로도 전체 정규식은 매칭에 성공한다(정규식은 "의미상 올바른 분리"가
# 아니라 "매칭 성공 여부"만 본다) - 그래서 `_PARTICLE_SUFFIX_RE`로 캡처된 용어
# 끝의 조사를 한 번 더 떼어낸다(실측 확인: 이걸 안 하면 group(1)이 "WAR가"가
# 돼서 화이트리스트의 "war"와 안 맞아 정상 야구 용어까지 오탐 거절됨).
_BARE_TERM_QUESTION_RE = re.compile(
    r"^([A-Za-z가-힣0-9]{1,12})\s*(?:이란|란)?\s*(?:이|가|은|는)?\s*"
    r"(?:뭐(?:야|예요|임|니|죠)?|무엇(?:이야|인가요|이에요)?)\s*\??$"
)
_PARTICLE_SUFFIX_RE = re.compile(r"(이란|란|이|가|은|는)$")


def _is_offtopic_bare_term_question(question: str) -> bool:
    """"RAG가 뭐야?"처럼 용어 하나만 묻는 질문인데 화이트리스트(야구 용어)에
    없으면 True. 이 경우 LLM을 부르지 않고 바로 보류 응답으로 처리한다."""
    match = _BARE_TERM_QUESTION_RE.match(question.strip())
    if not match:
        return False
    term = _PARTICLE_SUFFIX_RE.sub("", match.group(1))
    return term.lower() not in _TERM_WHITELIST


# S15P21A503-784 - "탈삼진은?"/"WHIP은?"/"도루는?"처럼 주어 없이 용어(+조사)만
# 덜렁 있는 짧은 후속 질문. `_BARE_TERM_QUESTION_RE`와 달리 "뭐야/무엇" 여부는
# 안 본다(용어의 뜻이 아니라 선수/팀의 실제 값을 묻는 쪽이 이 패턴의 주 대상).
_SHORT_FOLLOWUP_RE = re.compile(r"^([A-Za-z가-힣0-9]{1,12})\s*(?:이란|란)?\s*(?:이|가|은|는)?\s*\??$")


def _expand_short_followup(question: str, history: list[tuple[str, str]]) -> str:
    """짧은 후속 질문("탈삼진은?")을 LLM에 보여줄 때는 직전 질문과 합쳐서 보여준다
    (예: "류현진 WHIP 몇이야? 탈삼진은?"). RAG 검색(`_retrieve_with_context`)은
    이미 내부적으로 같은 조합을 시도하고 있어서 근거 자체는 정확히 찾아오는데
    (실측 확인 - 류현진 탈삼진 청크가 거리 0.35로 1위), **LLM이 그 근거를 두고도
    "질문에 선수 이름이 없다"는 이유로 무관하다고 판단해 거절하는 경우가 실측으로
    확인됐다**(비결정적 - 같은 입력을 다시 돌리면 성공하기도 함, 순수 프롬프트
    지시로는 확률을 낮출 순 있어도 없앨 수는 없었음). LLM이 보는 [질문] 자체에
    이미 맥락을 합쳐서 보여주면, "이 질문에 선수 이름이 있는가"를 LLM이 판단할
    필요 자체가 없어져서 더 결정적이다.

    **스탯 용어(`_TERM_WHITELIST`)일 때만 합친다** (S15P21A503-886). 이 정규식은
    "안치홍은?"처럼 사람 이름에도 매칭되는데, 그 경우까지 합치면 [질문]이
    "서건창 요즘 잘 하나? 안치홍은?"처럼 두 질문이 합쳐진 문자열이 되어 LLM이
    둘 다 답하려다 직전 답변을 통째로 반복해버리는 문제가 실측으로 확인됐다.
    사람 이름은 그 자체로 주어가 명확해 애초에 합칠 필요가 없다."""
    if not history:
        return question
    match = _SHORT_FOLLOWUP_RE.match(question)
    if not match:
        return question
    term = _PARTICLE_SUFFIX_RE.sub("", match.group(1))
    if term.lower() not in _TERM_WHITELIST:
        return question
    prev_question = history[-1][0]
    return f"{prev_question} {question}"


# S15P21A503-792 - "다른 선수는?"/"그건?"처럼 구체적인 대상 없이 대명사·일반명사만
# 있는 후속 질문. "김도영은?"처럼 실제 이름이 있으면 매칭 안 됨(오탐 방지, 다른
# 정규식들과 같은 원칙).
_CONTENTLESS_FOLLOWUP_RE = re.compile(
    r"^(?:그(?:건|거는|럼|런데)?|저(?:건|거는)?|다른\s*(?:선수|팀|투수|타자|사람)(?:는|은)?)\s*\??$"
)


def _is_contentless_followup(question: str, history: list[tuple[str, str]]) -> bool:
    """생략형 질문이 연쇄돼서 검색어에 실질 내용(선수/팀 이름)이 없는 후속
    질문이면 True. 이 경우 웹검색 폴백을 아예 시도하지 않는다 - 검색어에 내용이
    없으면 웹검색이 완전히 무관한 기사를 찾아오고 LLM이 그걸 그대로 요약해버리는
    환각이 실측으로 확인됐다(예: "안타가 없어?"(직전, 역시 생략형) -> "다른
    선수는?" 순서에서 전혀 다른 경기의 무관한 선수 얘기로 답변됨)."""
    return bool(history) and bool(_CONTENTLESS_FOLLOWUP_RE.match(question.strip()))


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
6. 예외: 근거 없어도 **실제로 존재하는 KBO/야구 용어**(스탯 약어 - WAR, ERA,
   WHIP, OPS, FIP 등, 한글 스탯 - 타율, 방어율, 병살타 등, 경기 상황 - 낫아웃,
   인필드플라이, 무사만루 등, 포지션 - 유격수, 지명타자 등)는 일반 지식으로 설명
   가능(sufficient=true). **이 범위에 없는 약어·용어는 아무리 그럴듯해 보여도
   답하지 않는다(예: RAG, API, CPU, 백엔드, 프론트엔드 - 야구 용어가 아니므로
   규칙 2대로 무조건 sufficient=false, 야구 용어인 척 재해석 금지)** - 실제
   존재하는 야구 용어인지 확신이 안 서면 없는 것으로 취급한다. 야구 용어라도
   이 예외를 쓰려면 아래 두 조건을 **모두** 만족해야 한다:
   a) 질문이 "WAR?"/"ERA?"처럼 완전한 문장이 아니라 약어·용어 하나만 덜렁 있음.
   b) **직전 대화에 그 용어와 이어질 만한 특정 선수·팀이 없음.** 직전 대화(맥락)에
      이미 특정 선수가 나와 있으면(예: "류현진 탈삼진 몇이야?" 다음에 "WHIP은?")
      이건 용어 설명 요청이 아니라 **그 선수의 실제 수치를 묻는 후속 질문**으로
      본다(규칙 8과 같은 방식) - [근거]에 그 선수의 해당 수치가 있으면 뜻 설명으로
      새지 말고 그 값으로 답한다(근거에 없으면 규칙 2대로 sufficient=false, 뜻
      설명으로 대신 때우지 않는다).
   두 조건을 다 만족해서 뜻을 설명할 때도, [근거]에 마침 그 약어가 스탯 값으로
   들어간 무관한 선수의 개별 기록이 있어도 그 값을 답으로 쓰지 않고 용어의 뜻
   자체를 설명한다. 질문에 선수·팀이 명시돼 있으면(예: "네일 WAR 얼마야?") 이것도
   용어 설명이 아니라 그 선수의 실제 수치를 묻는 것이니 근거에 있는 값으로
   답한다(근거 없으면 규칙 2대로 sufficient=false).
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


# S15P21A503-905 - 네이버 뉴스 검색에 질문을 그대로 넘기면(예: "김민준 잘해?"),
# "김민준"처럼 흔한 이름은 야구와 전혀 무관한 최신 뉴스(e스포츠 등 - sort=date라
# 최신 화제가 더 잘 걸림)까지 근거로 들어와 LLM이 서로 다른 분야의 동명이인
# 사실을 섞어 답하는 게 실사용 중 확인됐다. "KBO"를 붙여 검색 범위를 야구로
# 좁힌다 - RAG(구조화 데이터) 쪽 동명이인 감지(_name_collision)는 그 데이터셋
# 안의 인물만 다루므로, 데이터셋 밖 이름이 걸리는 이 경로는 별도 방어가 필요했다.
def _web_search_evidence(question: str) -> list[str]:
    news = search_news(f"KBO {question}", display=_TOP_K)
    return [f"{item.title} - {item.description}" for item in news]


def _context_query(question: str, history: list[tuple[str, str]]) -> str:
    """직전 질문까지 포함한 검색 쿼리. 2턴 전(history[-2:])까지 넣으면, 주제를 이미
    한 번 바꾼 뒤의 생략형 후속 질문에서 그 전전 주제가 검색을 오염시킨다(실측:
    "나성범 삼진?" -> "김호령 홈런?" -> "작년엔?" 순서에서 "작년엔?"의 맥락 검색이
    나성범 청크를 1등으로 채택해버림, S15P21A503-662) - 그래서 직전 질문 1개로
    좁힌다."""
    prior_questions = " ".join(prev_question for prev_question, _ in history[-1:])
    return f"{prior_questions} {question}"


# S15P21A503-889 - "전준표 잘해?"류 캐주얼한 총평 질문은 "전준표 성적 어때?"와
# 달리 RAG 검색에서 근거를 못 찾아오는 게 실측으로 확인됐다(성적 텍스트와
# 어휘적으로 안 가까워서로 추정). 검색 쿼리에만 "성적 어때"를 보태 매칭을 돕는다.
#
# "잘해?" 한 형태만이 아니라 같은 의도의 여러 캐주얼한 총평 표현을 넓게
# 커버한다 - 동사 어간별(하다/던지다/치다)로 종결어미가 달라 하나의 정규식
# 안에서 어간마다 따로 나열한다. "폼/컨디션/상태 어때?"는 이미 "어때"로 끝나서
# 기존에도 검색이 되는 걸로 보이지만(별도 확인 안 됨), 같은 계열이라 넣어도
# 결과가 같은 목적지("성적 어때")라 해가 없다.
_HADA_ENDINGS = r"(?:해|하나|함|하냐|하니|하고\s*있(?:어|나|니)|하는\s*중(?:이야)?|하는\s*편이야)"
_DEONJIDA_ENDINGS = r"(?:던져|던지나|던지고\s*있(?:어|나|니))"
_CHIDA_ENDINGS = r"(?:쳐|치나|치고\s*있(?:어|나|니))"
_CASUAL_PERFORMANCE_RE = re.compile(
    r"^(.{1,12}?)\s*(?:"
    rf"(?:잘|못)\s*(?:{_HADA_ENDINGS}|{_DEONJIDA_ENDINGS}|{_CHIDA_ENDINGS})"
    r"|폼\s*(?:어때|좋아)"
    r"|컨디션\s*어때"
    r"|몸\s*상태\s*어때"
    r"|상태\s*어때"
    r")\s*\??$"
)


def _normalize_casual_performance_query(question: str) -> str:
    """검색 쿼리 전용 정규화. LLM에 보여줄 질문·세션 히스토리는 원래 문장
    그대로 둔다(`_expand_short_followup`과 같은 원칙 - 검색용과 표시용을
    분리한다)."""
    match = _CASUAL_PERFORMANCE_RE.match(question)
    if not match:
        return question
    subject = match.group(1).strip()
    if not subject:
        return question
    return f"{subject} 성적 어때"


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

    # 화이트리스트 밖 용어를 묻는 "OO가 뭐야?" 질문은 LLM을 부르기 전에 바로
    # 보류 응답으로 처리한다(S15P21A503-784) - 프롬프트 지시만으로는 LLM이 이런
    # 질문도 그럴듯하게 답해버리는 게 실측으로 확인됐다.
    if _is_offtopic_bare_term_question(question):
        return QnaResponse(answer=_OFFTOPIC_RESPONSE, guardrail_triggered=True)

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
    # "탈삼진은?"처럼 주어 없는 짧은 후속 질문은 LLM에 보여줄 [질문] 자체를 직전
    # 질문과 합쳐서 명시적으로 만든다(S15P21A503-784, `_expand_short_followup` 참고).
    # RAG 검색(`_retrieve_with_context`)·세션 히스토리 저장(`append_turn`)은 원래
    # 질문(`question`)을 그대로 쓴다 - 검색은 이미 내부적으로 같은 조합을 시도하고,
    # 세션에는 사용자가 실제로 입력한 문장이 남아야 한다.
    llm_question = _expand_short_followup(question, history)

    # 0순위: 경기 상세 페이지 질문이면 그 경기 사전요약을 질문 종류와 무관하게
    # 항상 근거에 포함시킨다(S15P21A503-696) - RAG보다 앞에 둬서 top-k 경쟁으로
    # 밀려날 여지 자체를 없앤다.
    pregame_evidence = _fetch_pregame_evidence(request)

    # 1순위: 내부 RAG. 검색 쿼리만 캐주얼 총평 질문이면 정규화한다(S15P21A503-889) -
    # LLM에 보여줄 질문·세션 히스토리는 원래 문장 그대로 유지(위 주석 참고).
    rag_query = _normalize_casual_performance_query(question)
    rag_chunks: list[RagChunk] = _retrieve_with_context(rag_query, history, _TOP_K)

    # 동명이인 근거가 섞여 있으면 LLM에 넘기지 않고 바로 구분을 요청한다
    # (S15P21A503-XXX, 위 _name_collision 참고) - LLM에게 판단을 맡기면 서로 다른
    # 사람의 사실을 하나로 합쳐 서술하는 게 실사용 중 확인됐다.
    collision = _name_collision(rag_chunks)
    if collision:
        name, labels = collision
        return QnaResponse(answer=_name_collision_response(name, labels))

    evidence = pregame_evidence + [chunk.text for chunk in rag_chunks]
    # 시스템 프롬프트 규칙 6(b)만으로는 LLM이 "짧은 용어 질문 -> 일반 정의"로 새는
    # 걸 안정적으로 안 막는다(실측 - 근거에 류현진 WHIP 값이 정확히 있는데도 "WHIP은?"에
    # 일반 정의로 답해버림, S15P21A503-784). 규칙이 여러 개 섞인 시스템 프롬프트보다,
    # 근거·질문 바로 옆에 놓인 지시를 LLM이 더 잘 따르는 경향이 있어 evidence 맨
    # 앞에 같은 내용을 다시 짧게 못박는다. (화이트리스트 밖 용어 자체는 이미 위에서
    # `_is_offtopic_bare_term_question()`으로 LLM 호출 전에 걸러졌다.)
    if history:
        evidence = [_CONTEXT_TERM_REMINDER, *evidence]
    evidence_label = "내부 데이터(RAG)"
    result = _call_llm(active_client, llm_question, evidence, evidence_label, history)

    # 2순위: RAG가 없거나 불충분하면 웹 검색으로 한 번 더 시도. 단, 내용 없는
    # 생략형 후속질문(S15P21A503-792)이면 웹검색 자체를 시도하지 않는다 - 검색어에
    # 실질 내용이 없으면 무관한 기사가 걸려서 그걸 그대로 요약하는 환각으로 이어진다.
    if (
        (result is None or not result.get("sufficient") or not result.get("answer"))
        and not _is_contentless_followup(question, history)
    ):
        web_query = _context_query(question, history) if history else question
        web_evidence = _web_search_evidence(web_query)
        if web_evidence:
            result = _call_llm(active_client, llm_question, web_evidence, "웹 검색", history)

    # 3순위: 그래도 안 되면 고정 보류 응답. "A B 상대전적/맞대결" 형태면
    # 더 구체적인 문구로 대체한다(S15P21A503-889, 위 _PLAYER_HEAD_TO_HEAD_RE 참고).
    if result is None or not result.get("sufficient") or not result.get("answer"):
        pair = _PLAYER_HEAD_TO_HEAD_RE.match(question)
        if pair:
            return QnaResponse(
                answer=_head_to_head_not_found_response(pair.group(1), pair.group(2))
            )
        return QnaResponse(answer=_INSUFFICIENT_RESPONSE)

    answer = result["answer"]
    if contains_banned_prediction_language(answer):
        logger.warning("/qna 생성 답변에 금지 표현 감지, 보류 응답으로 대체")
        return QnaResponse(answer=_INSUFFICIENT_RESPONSE, guardrail_triggered=True)

    append_turn(request.session_id, question, answer)
    return QnaResponse(answer=answer)
