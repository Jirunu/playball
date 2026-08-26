import pytest

from kbo_ai_server.guardrails.prediction_filter import (
    PredictionLanguageDetected,
    assert_no_banned_prediction_language,
    contains_banned_prediction_language,
)

BANNED_EXAMPLES = [
    "LG가 이길 것 같습니다",
    "70% 확률로 이깁니다",
    "B팀을 추천합니다",
    "A팀이 우세합니다",
    "어디에 걸어야 할까요",
]

ALLOWED_EXAMPLES = [
    "A팀은 최근 5경기 3승 2패입니다",
    "B팀 주전 유격수가 부상으로 이탈했습니다",
    "시즌 상대전적 A팀 8승 4패",
]


@pytest.mark.parametrize("text", BANNED_EXAMPLES)
def test_detects_banned_language(text: str) -> None:
    assert contains_banned_prediction_language(text) is True


@pytest.mark.parametrize("text", ALLOWED_EXAMPLES)
def test_allows_factual_language(text: str) -> None:
    assert contains_banned_prediction_language(text) is False


def test_assert_raises_on_banned_language() -> None:
    with pytest.raises(PredictionLanguageDetected):
        assert_no_banned_prediction_language("A팀이 이길 것 같습니다")


def test_assert_passes_on_factual_language() -> None:
    assert_no_banned_prediction_language("A팀은 최근 5경기 3승 2패입니다")
