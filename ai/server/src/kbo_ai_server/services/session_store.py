"""
/qna의 세션 내 맥락 기억(규칙 4)을 위한 순수 인메모리 저장소.

의도적으로 파일/DB에 쓰지 않는다 - 서버가 재시작되면 전부 사라지고, 세션 간에도 공유되지
않는다. session_id는 프론트엔드가 발급/관리한다: 같은 대화창(탭)에서는 같은 session_id를
계속 보내고, 새로고침하면 새 session_id를 새로 만들어서 보내면 그게 곧 "맥락 초기화"다 -
서버는 세션 만료를 따로 처리하지 않는다.
"""

from collections import defaultdict, deque

_MAX_TURNS_PER_SESSION = 6

_sessions: dict[str, deque[tuple[str, str]]] = defaultdict(
    lambda: deque(maxlen=_MAX_TURNS_PER_SESSION)
)


def get_history(session_id: str) -> list[tuple[str, str]]:
    return list(_sessions[session_id])


def append_turn(session_id: str, question: str, answer: str) -> None:
    _sessions[session_id].append((question, answer))
