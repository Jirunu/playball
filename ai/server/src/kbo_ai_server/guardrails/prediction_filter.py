import re

# ai/CLAUDE.md "절대 원칙 — 대리결정 금지": 승패 예측, 확률 단정, 추천 표현을 생성하지 않는다.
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


class PredictionLanguageDetected(ValueError):
    """생성된 텍스트에 승패 예측/확률/추천 표현이 섞였을 때 발생."""


def contains_banned_prediction_language(text: str) -> bool:
    return any(pattern.search(text) for pattern in _BANNED_PATTERNS)


def assert_no_banned_prediction_language(text: str) -> None:
    if contains_banned_prediction_language(text):
        raise PredictionLanguageDetected(text)
