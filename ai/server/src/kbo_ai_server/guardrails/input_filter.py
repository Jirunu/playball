import re

# 완전한 욕설 사전은 아니고, 명백한 케이스만 거른다 - 회피 표기(자모 분리, 특수문자 삽입 등)까지
# 잡으려는 건 아님. 우회가 확인되면 패턴을 추가한다.
MAX_QUESTION_LENGTH = 300

_PROFANITY_PATTERNS = [
    re.compile(pattern)
    for pattern in [
        r"씨\s*발", r"시\s*발", r"병\s*신", r"개\s*새\s*끼", r"좆", r"지\s*랄",
        r"미친\s*(놈|년|새끼)", r"ㅅㅂ", r"ㅄ",
        r"fuck", r"shit", r"bitch",
    ]
]


def contains_profanity(text: str) -> bool:
    return any(pattern.search(text) for pattern in _PROFANITY_PATTERNS)


def validate_question(question: str) -> str | None:
    """문제 없으면 None, 거부해야 하면 사용자에게 보여줄 사유 메시지를 반환한다."""
    if len(question) > MAX_QUESTION_LENGTH:
        return f"질문이 너무 깁니다. {MAX_QUESTION_LENGTH}자 이내로 다시 입력해주세요."
    if contains_profanity(question):
        return "부적절한 표현이 포함된 질문에는 답변할 수 없습니다."
    return None
