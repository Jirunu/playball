import json
from types import SimpleNamespace

import pytest

from kbo_ai_server.models.qna import QnaRequest
from kbo_ai_server.services import qna_service
from kbo_ai_server.services.qna_service import (
    _EVASIVE_RESPONSE,
    _INSUFFICIENT_RESPONSE,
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
    request = _sample_request(question="이 씨발 팀 순위가 뭐야")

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


def test_answer_question_folds_prior_question_into_retrieval_query(
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    """"그 선수 소속팀이 어디야?" 같은 후속 질문만 단독으로 임베딩 검색하면 이전에
    얘기하던 선수와 무관한 청크가 나온다(실측 확인된 버그) - 검색 쿼리에는 직전 질문이
    같이 들어가야 한다."""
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
    assert captured_queries[1] == "타율 1위 누구야 그 선수 소속팀이 어디야?"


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
