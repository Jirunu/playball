from pydantic import BaseModel


class QnaRequest(BaseModel):
    question: str
    # 같은 대화창(탭) 안에서만 유효한 식별자. 프론트가 새로고침 시 새로 발급해서
    # 보내면 그게 곧 "맥락 초기화"다 (services/session_store.py 참고).
    session_id: str
    # 경기 화면에서 물어보는 경우에만 채워짐(선택). 일반 선수/기록 질문은 필요 없음.
    game_id: str | None = None


class QnaResponse(BaseModel):
    answer: str
    guardrail_triggered: bool = False
