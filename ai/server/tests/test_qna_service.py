import pytest

from kbo_ai_server.models.qna import QnaRequest
from kbo_ai_server.models.summary import TeamInput
from kbo_ai_server.services.qna_service import _EVASIVE_RESPONSE, answer_question


def _sample_request(**overrides: object) -> QnaRequest:
    defaults = {
        "game_id": "20260825-LG-HANWHA-1",
        "question": "최근 상대전적이 어떻게 돼?",
        "team_a": TeamInput(name="LG 트윈스", recent_form="3승 2패", rank=2, key_absence=None),
        "team_b": TeamInput(
            name="한화 이글스",
            recent_form="1승 4패",
            rank=7,
            key_absence="주전 유격수(발목 부상)",
        ),
        "head_to_head": "시즌 상대전적 LG 8승 4패",
    }
    defaults.update(overrides)
    return QnaRequest(**defaults)


def test_answer_question_returns_evasive_response_for_prediction_question() -> None:
    request = _sample_request(question="누가 이길 것 같아?")

    response = answer_question(request)

    assert response.guardrail_triggered is True
    assert response.answer == _EVASIVE_RESPONSE


def test_answer_question_returns_evasive_response_for_betting_question() -> None:
    request = _sample_request(question="어디에 걸어야 해?")

    response = answer_question(request)

    assert response.guardrail_triggered is True


def test_answer_question_raises_not_implemented_for_factual_question() -> None:
    request = _sample_request(question="최근 상대전적이 어떻게 돼?")

    with pytest.raises(NotImplementedError):
        answer_question(request)
