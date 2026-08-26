import pytest

from kbo_ai_server.guardrails.prediction_filter import PredictionLanguageDetected
from kbo_ai_server.models.summary import SummaryRequest, TeamInput
from kbo_ai_server.services.summary_service import generate_summary


def _sample_request(**overrides: object) -> SummaryRequest:
    defaults = {
        "game_id": "20260825-LG-HANWHA-1",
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
    return SummaryRequest(**defaults)


def test_generate_summary_carries_over_input_facts() -> None:
    response = generate_summary(_sample_request())

    assert response.team_a.recent_form == "3승 2패"
    assert response.team_a.rank == 2
    assert response.team_a.key_absence is None
    assert response.team_b.recent_form == "1승 4패"
    assert response.team_b.rank == 7
    assert response.team_b.key_absence == "주전 유격수(발목 부상)"
    assert response.head_to_head == "시즌 상대전적 LG 8승 4패"


def test_generate_summary_leaves_notable_facts_empty_without_llm() -> None:
    response = generate_summary(_sample_request())

    assert response.notable_facts == []


def test_generate_summary_rejects_banned_language_in_input() -> None:
    request = _sample_request(head_to_head="LG가 이길 것 같습니다")

    with pytest.raises(PredictionLanguageDetected):
        generate_summary(request)
