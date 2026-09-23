import json
from types import SimpleNamespace

import pytest

from kbo_ai_server.models.qna import QnaRequest
from kbo_ai_server.services import qna_service
from kbo_ai_server.services.qna_service import (
    _EVASIVE_RESPONSE,
    _INSUFFICIENT_RESPONSE,
    _name_collision,
    _normalize_casual_performance_query,
    answer_question,
)
from kbo_ai_server.services.rag_client import RagChunk


def _sample_request(**overrides: object) -> QnaRequest:
    defaults = {"question": "최근 상대전적이 어떻게 돼?", "session_id": "test-session"}
    defaults.update(overrides)
    return QnaRequest(**defaults)


class _FakeCompletions:
    """test_summary_service.py의 동일 패턴 - responses는 (message-content 문자열 |
    예외 인스턴스)의 큐."""

    def __init__(self, responses: list[object]) -> None:
        self._responses = list(responses)
        self.calls = 0

    def create(self, **_kwargs: object) -> SimpleNamespace:
        self.calls += 1
        item = self._responses.pop(0)
        if isinstance(item, Exception):
            raise item
        return SimpleNamespace(choices=[SimpleNamespace(message=SimpleNamespace(content=item))])


class _FakeClient:
    def __init__(self, responses: list[object]) -> None:
        self.chat = SimpleNamespace(completions=_FakeCompletions(responses))


def _sufficient(answer: str) -> str:
    return json.dumps({"sufficient": True, "answer": answer})


def _insufficient() -> str:
    return json.dumps({"sufficient": False, "answer": ""})


def test_answer_question_returns_evasive_response_for_prediction_question() -> None:
    request = _sample_request(question="누가 이길 것 같아?")

    response = answer_question(request, client=_FakeClient([]))

    assert response.guardrail_triggered is True
    assert response.answer == _EVASIVE_RESPONSE


def test_answer_question_rejects_overly_long_question() -> None:
    request = _sample_request(question="야" * 400)

    response = answer_question(request, client=_FakeClient([]))

    assert response.guardrail_triggered is True
    assert "너무 깁니다" in response.answer


def test_answer_question_rejects_profanity() -> None:
    # S15P21A503-836 - "씨발"(정확히 이 표기)은 korcen 교체 후 알려진 빈틈이라
    # 여기 쓰면 안 된다(계획 문서 참고). 같은 뜻의 "시발"은 잡힌다.
    request = _sample_request(question="이 시발 팀 순위가 뭐야")

    response = answer_question(request, client=_FakeClient([]))

    assert response.guardrail_triggered is True
    assert "부적절한 표현" in response.answer


def test_answer_question_uses_rag_evidence_when_available(monkeypatch: pytest.MonkeyPatch) -> None:
    monkeypatch.setattr(
        qna_service,
        "retrieve_chunks",
        lambda question, k: [RagChunk(text="2026시즌 타율 1위: 레이예스(롯데) 0.362", distance=0.1, metadata={})],
    )
    fake_client = _FakeClient([_sufficient("레이예스(롯데) 선수의 타율이 0.362로 1위입니다 (2026 시즌 기준).")])

    response = answer_question(_sample_request(question="타율 1위 누구야"), client=fake_client)

    assert response.answer == "레이예스(롯데) 선수의 타율이 0.362로 1위입니다 (2026 시즌 기준)."
    assert response.guardrail_triggered is False
    assert fake_client.chat.completions.calls == 1


def test_answer_question_falls_back_to_web_search_when_rag_empty(monkeypatch: pytest.MonkeyPatch) -> None:
    monkeypatch.setattr(qna_service, "retrieve_chunks", lambda question, k: [])
    monkeypatch.setattr(
        qna_service,
        "_web_search_evidence",
        lambda question: ["김도영 8월 20일 광주-기아전 5회초 시즌 24호 홈런 - 기사 요약"],
    )
    fake_client = _FakeClient([_sufficient("김도영(KIA) 선수의 마지막 홈런은 8월 20일에 나왔습니다.")])

    response = answer_question(_sample_request(question="김도영 마지막 홈런 언제야"), client=fake_client)

    assert response.answer == "김도영(KIA) 선수의 마지막 홈런은 8월 20일에 나왔습니다."
    assert fake_client.chat.completions.calls == 1


def test_answer_question_returns_insufficient_when_rag_and_web_both_empty(
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    monkeypatch.setattr(qna_service, "retrieve_chunks", lambda question, k: [])
    monkeypatch.setattr(qna_service, "_web_search_evidence", lambda question: [])
    fake_client = _FakeClient([_insufficient()])

    response = answer_question(_sample_request(question="존재하지 않는 선수 기록 알려줘"), client=fake_client)

    assert response.answer == _INSUFFICIENT_RESPONSE


def test_answer_question_retries_with_web_search_when_rag_insufficient(
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    monkeypatch.setattr(
        qna_service,
        "retrieve_chunks",
        lambda question, k: [RagChunk(text="관련 없는 근거", distance=0.9, metadata={})],
    )
    monkeypatch.setattr(qna_service, "_web_search_evidence", lambda question: ["웹에서 찾은 사실"])
    fake_client = _FakeClient([_insufficient(), _sufficient("웹 검색으로 확인한 답변입니다.")])

    response = answer_question(_sample_request(), client=fake_client)

    assert response.answer == "웹 검색으로 확인한 답변입니다."
    assert fake_client.chat.completions.calls == 2


def test_answer_question_replaces_banned_language_with_insufficient_response(
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    monkeypatch.setattr(
        qna_service,
        "retrieve_chunks",
        lambda question, k: [RagChunk(text="근거", distance=0.1, metadata={})],
    )
    fake_client = _FakeClient([_sufficient("이 팀이 이길 것 같습니다.")])

    response = answer_question(_sample_request(), client=fake_client)

    assert response.answer == _INSUFFICIENT_RESPONSE
    assert response.guardrail_triggered is True


def test_answer_question_searches_standalone_and_context_queries_on_followup(
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    """후속 질문에서는 이번 질문 단독 검색과 직전 질문을 포함한 맥락 검색을 둘 다
    한다 - 지시어 유무를 판별하지 않고 두 검색 결과를 합쳐 거리로 정하기 때문."""
    captured_queries: list[str] = []

    def _fake_retrieve(question: str, k: int) -> list[RagChunk]:
        captured_queries.append(question)
        return [RagChunk(text="근거", distance=0.1, metadata={})]

    monkeypatch.setattr(qna_service, "retrieve_chunks", _fake_retrieve)
    session_id = "followup-session"
    first_client = _FakeClient([_sufficient("레이예스(롯데) 선수가 타율 1위입니다.")])
    answer_question(
        _sample_request(question="타율 1위 누구야", session_id=session_id), client=first_client
    )

    second_client = _FakeClient([_sufficient("레이예스(롯데) 소속팀은 롯데입니다.")])
    answer_question(
        _sample_request(question="그 선수 소속팀이 어디야?", session_id=session_id),
        client=second_client,
    )

    assert captured_queries[0] == "타율 1위 누구야"
    assert captured_queries[1] == "그 선수 소속팀이 어디야?"
    assert captured_queries[2] == "타율 1위 누구야 그 선수 소속팀이 어디야?"


def test_answer_question_ignores_context_when_standalone_query_is_closer(
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    """무관한 새 주제 질문(예: 다른 선수)은 단독 검색 결과가 더 정확하므로(거리가
    더 좋으므로), top-k를 좁혀도(k=1) 그 결과가 밀려나지 않아야 한다."""
    monkeypatch.setattr(qna_service, "_TOP_K", 1)

    def _fake_retrieve(question: str, k: int) -> list[RagChunk]:
        if question == "구자욱은 홈런 몇개야?":
            return [RagChunk(text="2026시즌 구자욱 홈런 14개", distance=0.1, metadata={})]
        return [RagChunk(text="김도영과 섞인 무관한 근거", distance=0.9, metadata={})]

    monkeypatch.setattr(qna_service, "retrieve_chunks", _fake_retrieve)
    session_id = "topic-switch-session"
    first_client = _FakeClient([_sufficient("김도영 선수가 홈런 40개입니다.")])
    answer_question(
        _sample_request(question="김도영 홈런 몇개야?", session_id=session_id), client=first_client
    )

    captured: dict = {}

    class _CapturingCompletions(_FakeCompletions):
        def create(self, **kwargs: object) -> SimpleNamespace:
            captured["messages"] = kwargs["messages"]
            return super().create(**kwargs)

    second_client = _FakeClient([_sufficient("구자욱 선수가 홈런 14개입니다.")])
    second_client.chat.completions = _CapturingCompletions([_sufficient("구자욱 선수가 홈런 14개입니다.")])
    answer_question(
        _sample_request(question="구자욱은 홈런 몇개야?", session_id=session_id), client=second_client
    )

    last_user_message = captured["messages"][-1]["content"]
    assert "2026시즌 구자욱 홈런 14개" in last_user_message
    assert "김도영과 섞인 무관한 근거" not in last_user_message


def test_answer_question_uses_context_when_question_omits_subject(
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    """"안타는?"처럼 지시어 없이 주어를 생략한 후속 질문은 단독 검색이 막연해서
    거리가 나쁘고, top-k를 좁혀도(k=1) 맥락 포함 검색이 찾은 올바른 근거가 채택돼야
    한다."""
    monkeypatch.setattr(qna_service, "_TOP_K", 1)

    def _fake_retrieve(question: str, k: int) -> list[RagChunk]:
        if question == "안타는?":
            return [RagChunk(text="막연하게 잡힌 무관한 근거", distance=0.9, metadata={})]
        return [RagChunk(text="2026시즌 김도영 안타 137개", distance=0.1, metadata={})]

    monkeypatch.setattr(qna_service, "retrieve_chunks", _fake_retrieve)
    session_id = "elliptical-session"
    first_client = _FakeClient([_sufficient("김도영 선수가 홈런 40개입니다.")])
    answer_question(
        _sample_request(question="김도영 홈런 몇개야?", session_id=session_id), client=first_client
    )

    captured: dict = {}

    class _CapturingCompletions(_FakeCompletions):
        def create(self, **kwargs: object) -> SimpleNamespace:
            captured["messages"] = kwargs["messages"]
            return super().create(**kwargs)

    second_client = _FakeClient([_sufficient("김도영 선수가 안타 137개입니다.")])
    second_client.chat.completions = _CapturingCompletions([_sufficient("김도영 선수가 안타 137개입니다.")])
    answer_question(_sample_request(question="안타는?", session_id=session_id), client=second_client)

    last_user_message = captured["messages"][-1]["content"]
    assert "2026시즌 김도영 안타 137개" in last_user_message
    assert "막연하게 잡힌 무관한 근거" not in last_user_message


def test_answer_question_does_not_merge_short_followup_with_player_name(
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    """"페덱은?"처럼 사람 이름만 있는 짧은 후속 질문은 직전 질문("클레빈저
    요즘 잘해?")과 합쳐지면 안 된다 - 합쳐지면 LLM이 두 질문으로 오인해 직전
    답변을 반복해버리는 문제가 실측으로 확인됐다(S15P21A503-886). "탈삼진은?" 같은
    스탯 용어 후속 질문(S15P21A503-784)과 달리, 사람 이름은 그 자체로 주어가
    명확해 합칠 필요가 없다."""
    monkeypatch.setattr(
        qna_service, "retrieve_chunks", lambda question, k: [RagChunk(text="근거", distance=0.1, metadata={})]
    )
    session_id = "player-name-followup-session"
    first_client = _FakeClient([_sufficient("클레빈저(NC)는 평균자책점 3.00입니다.")])
    answer_question(
        _sample_request(question="클레빈저 요즘 잘해?", session_id=session_id), client=first_client
    )

    captured: dict = {}

    class _CapturingCompletions(_FakeCompletions):
        def create(self, **kwargs: object) -> SimpleNamespace:
            captured["messages"] = kwargs["messages"]
            return super().create(**kwargs)

    second_client = _FakeClient([_sufficient("페덱(삼성)은 평균자책점 2.93입니다.")])
    second_client.chat.completions = _CapturingCompletions(
        [_sufficient("페덱(삼성)은 평균자책점 2.93입니다.")]
    )
    answer_question(_sample_request(question="페덱은?", session_id=session_id), client=second_client)

    last_user_message = captured["messages"][-1]["content"]
    assert "[질문]\n페덱은?" in last_user_message
    assert "클레빈저 요즘 잘해?" not in last_user_message


def test_answer_question_remembers_session_context(monkeypatch: pytest.MonkeyPatch) -> None:
    monkeypatch.setattr(
        qna_service,
        "retrieve_chunks",
        lambda question, k: [RagChunk(text="근거", distance=0.1, metadata={})],
    )
    session_id = "context-session"
    first_client = _FakeClient([_sufficient("첫 번째 답변입니다.")])
    answer_question(_sample_request(question="첫 질문", session_id=session_id), client=first_client)

    captured: dict = {}

    class _CapturingCompletions(_FakeCompletions):
        def create(self, **kwargs: object) -> SimpleNamespace:
            captured["messages"] = kwargs["messages"]
            return super().create(**kwargs)

    second_client = _FakeClient([_sufficient("두 번째 답변입니다.")])
    second_client.chat.completions = _CapturingCompletions([_sufficient("두 번째 답변입니다.")])

    answer_question(_sample_request(question="두 번째 질문", session_id=session_id), client=second_client)

    roles_and_content = [(m["role"], m["content"]) for m in captured["messages"]]
    assert ("user", "첫 질문") in roles_and_content
    assert ("assistant", "첫 번째 답변입니다.") in roles_and_content


@pytest.mark.parametrize(
    "question,expected",
    [
        ("전준표 잘해?", "전준표 성적 어때"),
        ("전준표 잘하나?", "전준표 성적 어때"),
        ("전준표 잘함", "전준표 성적 어때"),
        ("전준표 잘하고 있어?", "전준표 성적 어때"),
        ("전준표 잘하고있어?", "전준표 성적 어때"),
        ("전준표 못해?", "전준표 성적 어때"),
        ("아빌라 잘 던져?", "아빌라 성적 어때"),
        ("아빌라 잘 던지나?", "아빌라 성적 어때"),
        ("구자욱 잘 쳐?", "구자욱 성적 어때"),
        ("구자욱 잘 치고 있어?", "구자욱 성적 어때"),
        ("김도영 폼 어때?", "김도영 성적 어때"),
        ("김도영 컨디션 어때?", "김도영 성적 어때"),
        ("김도영 상태 어때?", "김도영 성적 어때"),
    ],
)
def test_normalize_casual_performance_query_matches(question: str, expected: str) -> None:
    assert _normalize_casual_performance_query(question) == expected


@pytest.mark.parametrize(
    "question",
    [
        "전준표 성적 어때?",  # 이미 정상 동작하는 형태 - 손대지 않는다
        "김도영 홈런 몇개야?",
        "삼성 NC 상대전적 어때",
        "류현진 WHIP 몇이야?",
    ],
)
def test_normalize_casual_performance_query_leaves_other_questions_unchanged(question: str) -> None:
    assert _normalize_casual_performance_query(question) == question


def test_answer_question_uses_normalized_query_for_casual_performance_question(
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    """"전준표 잘해?"는 RAG 검색 쿼리만 "전준표 성적 어때"로 정규화되고, LLM에
    보여줄 [질문]과 세션 히스토리는 원래 문장 그대로 유지돼야 한다."""
    captured_queries: list[str] = []

    def _fake_retrieve(question: str, k: int) -> list[RagChunk]:
        captured_queries.append(question)
        return [RagChunk(text="2026시즌 키움 투수 전준표: ...", distance=0.1, metadata={})]

    monkeypatch.setattr(qna_service, "retrieve_chunks", _fake_retrieve)
    fake_client = _FakeClient([_sufficient("전준표(키움)는 ...")])

    answer_question(_sample_request(question="전준표 잘해?"), client=fake_client)

    assert "전준표 성적 어때" in captured_queries
    assert "전준표 잘해?" not in captured_queries


def test_answer_question_returns_specific_message_for_unfound_head_to_head(
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    """"A B 상대전적/맞대결" 질문이 RAG·웹검색 둘 다 근거를 못 찾으면, "둘이 한
    번도 안 붙었다"고 단정하지 않는 중립적인 구체 안내 문구를 반환해야 한다."""
    monkeypatch.setattr(qna_service, "retrieve_chunks", lambda question, k: [])
    monkeypatch.setattr(qna_service, "_web_search_evidence", lambda question: [])
    fake_client = _FakeClient([_insufficient()])

    response = answer_question(
        _sample_request(question="구자욱 클레빈저 상대전적 어때"), client=fake_client
    )

    assert response.answer != _INSUFFICIENT_RESPONSE
    assert "구자욱" in response.answer
    assert "클레빈저" in response.answer
    assert "상대전적" in response.answer
    assert "맞붙지 않았거나" in response.answer


def _chunk(player: str, category: str, team: str, year: int, text: str = "") -> RagChunk:
    return RagChunk(
        text=text or f"{year}시즌 {team} {category} {player}: ...",
        distance=0.1,
        metadata={"player": player, "category": category, "team": team, "year": year},
    )


def test_name_collision_detects_same_year_different_team() -> None:
    chunks = [
        _chunk("김민준", "hitter", "SK", 2018),
        _chunk("김민준", "hitter", "넥센", 2018),
    ]
    result = _name_collision(chunks)
    assert result is not None
    assert result[0] == "김민준"


def test_name_collision_detects_same_team_pitcher_and_hitter() -> None:
    """실사용 중 재현된 실제 사례 - SSG 투수 김민준 + SSG 타자 김민준."""
    chunks = [
        _chunk("김민준", "pitcher", "SSG", 2026),
        _chunk("김민준", "hitter", "SSG", 2026),
    ]
    result = _name_collision(chunks)
    assert result is not None
    name, pairs = result
    assert name == "김민준"
    assert ("SSG", "pitcher") in pairs
    assert ("SSG", "hitter") in pairs


def test_name_collision_ignores_same_player_across_different_years() -> None:
    """트레이드·FA로 여러 해에 걸쳐 팀을 옮긴 같은 선수는 동명이인으로 오판하면
    안 된다 - 연도가 다르면 한 사람의 이적 이력일 수 있다."""
    chunks = [
        _chunk("김도영", "hitter", "KIA", 2023),
        _chunk("김도영", "hitter", "LG", 2025),
    ]
    assert _name_collision(chunks) is None


def test_name_collision_ignores_hit_vs_pit_chunks() -> None:
    chunks = [
        _chunk("전준표", "hit_vs_pit", "키움", 2026, text="2026시즌 투수 전준표(키움) vs 타자 김도영(KIA) 맞대결 기록: ..."),
        _chunk("전준표", "pitcher", "키움", 2026),
    ]
    assert _name_collision(chunks) is None


def test_answer_question_returns_collision_message_instead_of_merging(
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    """동명이인 근거가 섞이면 LLM을 부르지 않고 바로 구분을 요청해야 한다 -
    LLM에게 맡기면 서로 다른 사람의 사실을 하나로 합쳐 서술하는 게 실사용 중
    확인됐다."""
    monkeypatch.setattr(
        qna_service,
        "retrieve_chunks",
        lambda question, k: [
            _chunk("김민준", "pitcher", "SSG", 2026, text="2026시즌 SSG 투수 김민준: 평균자책점 3.47..."),
            _chunk("김민준", "hitter", "SSG", 2026, text="2026시즌 SSG 타자 김민준: 타율 0.100..."),
        ],
    )
    fake_client = _FakeClient([])  # LLM이 호출되면 큐가 비어 즉시 실패해야 함

    response = answer_question(_sample_request(question="김민준 잘하나?"), client=fake_client)

    assert fake_client.chat.completions.calls == 0
    assert "김민준" in response.answer
    assert "여러 명" in response.answer
    assert "SSG 타자" in response.answer
    assert "SSG 투수" in response.answer
    assert response.answer != _INSUFFICIENT_RESPONSE


def test_web_search_evidence_scopes_query_to_kbo(monkeypatch: pytest.MonkeyPatch) -> None:
    """네이버 뉴스 검색은 "KBO"를 붙여서 야구와 무관한 동명이인 뉴스(e스포츠 등)가
    섞이지 않게 범위를 좁혀야 한다."""
    from kbo_ai_server.services.naver_news_service import NewsItem

    captured: dict = {}

    def _fake_search_news(query: str, display: int) -> list[NewsItem]:
        captured["query"] = query
        return [NewsItem(title="제목", description="설명", link="https://example.com", pub_date="")]

    monkeypatch.setattr(qna_service, "search_news", _fake_search_news)

    qna_service._web_search_evidence("김민준 잘해?")

    assert captured["query"] == "KBO 김민준 잘해?"
