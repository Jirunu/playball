"""
ai/server/src/kbo_ai_server/guardrails/prediction_filter.py 와 동일한 가드레일.
kbo-chatbot은 아직 독립 프로토타입(별도 설치 패키지 아님)이라 임포트 대신 복제해서 쓴다 -
ai/server로 편입할 때는 원본을 그대로 재사용하도록 정리할 것.
"""

import re

_BANNED_PATTERNS = [
    re.compile(pattern)
    for pattern in [
        r"이길\s*(것|듯|거예요|겁니다|확률)",
        r"질\s*(것|듯|거예요|겁니다)",
        r"승리할\s*(것|듯|거예요|겁니다)",
        r"\d+\s*%\s*(확률|정도)",
        r"확률(이|은|로)?\s*(높|낮|이다|입니다)",
        r"추천(합니다|드립니다|해요|한다)",
        r"(우세|유리)(합니다|해요|하다|하네요|하다고)",
        r"베팅|배팅",
        r"어디\s*에?\s*걸",
        r"아마\s*.{0,15}(것|거예요|겁니다|일\s*듯)",
        r"(추측|짐작)(하건대|건대|컨대|해보면|하자면)",
    ]
]

EVASIVE_RESPONSE = (
    "저는 승패를 예측하거나 추천하지 않아요. "
    "대신 최근 전적, 순위 같은 사실 정보를 참고해서 직접 판단해 보세요."
)


def contains_banned_prediction_language(text: str) -> bool:
    return any(pattern.search(text) for pattern in _BANNED_PATTERNS)
