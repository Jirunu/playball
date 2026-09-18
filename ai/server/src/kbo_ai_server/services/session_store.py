"""
/qna의 세션 내 맥락 기억(규칙 4)을 위한 순수 인메모리 저장소.

의도적으로 파일/DB에 쓰지 않는다 - 서버가 재시작되면 전부 사라지고, 세션 간에도 공유되지
않는다. session_id는 프론트엔드가 발급/관리한다: 같은 대화창(탭)에서는 같은 session_id를
계속 보내고, 새 대화창을 열면 새 session_id를 발급해서 보내면 그게 곧 "맥락 초기화"다.

다만 FE가 이 계약대로 동작하는지와 무관하게, 같은 session_id가 오래 방치됐다가 무관한
질문에 재사용되면 낡은 맥락이 섞이는 문제가 실측으로 확인됐다(S15P21A503-616) - 그래서
유휴시간 TTL을 둬서, 마지막 사용으로부터 일정 시간이 지난 세션은 서버가 자체적으로
맥락을 비운다.
"""

import time
from collections import deque

_MAX_TURNS_PER_SESSION = 20
_SESSION_TTL_SECONDS = 30 * 60

_sessions: dict[str, tuple[float, deque[tuple[str, str]]]] = {}


def get_history(session_id: str) -> list[tuple[str, str]]:
    entry = _sessions.get(session_id)
    if entry is None:
        return []
    last_active, history = entry
    if time.time() - last_active > _SESSION_TTL_SECONDS:
        del _sessions[session_id]
        return []
    return list(history)


def append_turn(session_id: str, question: str, answer: str) -> None:
    entry = _sessions.get(session_id)
    if entry is not None and time.time() - entry[0] <= _SESSION_TTL_SECONDS:
        history = entry[1]
    else:
        history = deque(maxlen=_MAX_TURNS_PER_SESSION)
    history.append((question, answer))
    _sessions[session_id] = (time.time(), history)
