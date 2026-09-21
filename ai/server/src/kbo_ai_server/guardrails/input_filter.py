from korcen import korcen

# 예전엔 정규식을 손으로 하나씩 추가하는 방식이었으나(단독 "새끼" 같은 구멍이
# 계속 새로 발견됨, S15P21A503-836), 오픈소스 한국어 욕설 필터 korcen으로
# 교체했다 - 욕설 단어 자체가 이 저장소 소스에 남지 않는다(korcen 패키지 내부
# 데이터베이스를 참조할 뿐). 알려진 빈틈: "씨발"(정확히 이 표기)은 korcen이
# 못 잡는다(실측 확인) - 흔한 대체 표기 "시발"/"ㅆㅂ"은 잡히므로 완전히 뚫리는
# 것은 아니라고 판단해 의도적으로 남겨둠(커스텀 예외 목록을 추가하면 그 목록
# 파일에 욕설 단어를 다시 적어야 해서 이 교체의 목적과 배치됨).
MAX_QUESTION_LENGTH = 300


def contains_profanity(text: str) -> bool:
    return korcen.check(text)


def validate_question(question: str) -> str | None:
    """문제 없으면 None, 거부해야 하면 사용자에게 보여줄 사유 메시지를 반환한다."""
    if len(question) > MAX_QUESTION_LENGTH:
        return f"질문이 너무 깁니다. {MAX_QUESTION_LENGTH}자 이내로 다시 입력해주세요."
    if contains_profanity(question):
        return "부적절한 표현이 포함된 질문에는 답변할 수 없습니다."
    return None
