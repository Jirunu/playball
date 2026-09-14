import re

# 사전 요약(/summary)·사후 복기(/recap) 생성 문장은 "~했다"체로 통일한다. GMS가
# "~습니다"체와 "~했다"체를 문장마다 섞어 쓰는 경우가 실측으로 확인되어, 격식체
# 어미가 하나라도 섞이면 재생성 대상으로 감지한다.
#
# 완성형 한글에서는 자모 ㅂ이 음절에 이미 합쳐져 있어(예: "입니다"의 ㅂ은 "입"
# 음절의 받침) 독립된 "ㅂ니다" 문자열로는 매칭되지 않는다. "습니다"(과거형, 실제
# 관찰된 케이스)와 "입니다"(계사, 예: "타율은 0.300입니다")만 명시적으로 잡는다 -
# "갑니다"/"옵니다" 같은 동사 활용형은 이 도메인(경기/기록 서술)에 나올 가능성이
# 낮아 범위에서 뺀다.
_POLITE_ENDING_PATTERN = re.compile(r"(습니다|입니다)")


class PoliteToneDetected(ValueError):
    """생성된 텍스트에 "~습니다"체 어미가 섞였을 때 발생 - "~했다"체로 통일해야 한다."""


def contains_polite_tone(text: str) -> bool:
    return bool(_POLITE_ENDING_PATTERN.search(text))


def assert_consistent_tone(text: str) -> None:
    if contains_polite_tone(text):
        raise PoliteToneDetected(text)
