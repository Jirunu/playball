import pytest

from kbo_ai_server.guardrails.input_filter import (
    MAX_QUESTION_LENGTH,
    contains_profanity,
    validate_question,
)

# S15P21A503-836 - korcen 교체 후 회귀 확인용. 기존 정규식이 잡던 것들과 신고된
# 구멍(단독 "새끼")이 전부 잡히는지 확인한다.
PROFANE_EXAMPLES = [
    "시발", "병신", "개새끼", "미친새끼", "미친놈", "미친년", "좆", "지랄", "ㅅㅂ", "ㅄ",
    "새끼야", "이 새끼야",
]

# "씨발"(정확히 이 표기)은 korcen이 못 잡는 알려진 빈틈이라 의도적으로 제외했다
# (계획 문서 참고) - 여기 넣으면 테스트가 실패한다.

NON_PROFANE_EXAMPLES = [
    "안녕하세요", "선발투수 누구야", "병살타로 죽었어", "탈삼진은?", "오늘 경기 몇대몇이야",
]

# korcen이 "시 발"(띄어쓰기 우회) 판정 때문에 "~할 시"(when) + "발-"로 시작하는
# 한자어가 만나는 정상 문장까지 욕설로 오판하던 것을 고친 회귀 테스트
# (be/.../profanity.ts, S15P21A503-723에서 먼저 발견된 문제를 그대로 가져옴).
FALSE_POSITIVE_EXAMPLES = [
    "우천 시 발권 취소", "연장 시 발생하는 규칙", "득점 시 발동되는 보너스", "경기 취소 시 발표합니다",
]


@pytest.mark.parametrize("text", PROFANE_EXAMPLES)
def test_detects_profanity(text: str) -> None:
    assert contains_profanity(text) is True


@pytest.mark.parametrize("text", NON_PROFANE_EXAMPLES)
def test_allows_normal_baseball_questions(text: str) -> None:
    assert contains_profanity(text) is False


@pytest.mark.parametrize("text", FALSE_POSITIVE_EXAMPLES)
def test_allows_legitimate_si_bal_phrases(text: str) -> None:
    assert contains_profanity(text) is False


def test_still_detects_spaced_profanity() -> None:
    # 정상 문장 오탐만 고치고, 띄어쓰기로 회피한 진짜 욕설까지 놓치면 안 된다.
    assert contains_profanity("시 발 뭐야") is True


def test_validate_question_rejects_profanity() -> None:
    assert validate_question("새끼야") == "부적절한 표현이 포함된 질문에는 답변할 수 없습니다."


def test_validate_question_rejects_over_length() -> None:
    question = "가" * (MAX_QUESTION_LENGTH + 1)
    assert validate_question(question) == f"질문이 너무 깁니다. {MAX_QUESTION_LENGTH}자 이내로 다시 입력해주세요."


def test_validate_question_allows_normal_question() -> None:
    assert validate_question("선발투수 누구야") is None
