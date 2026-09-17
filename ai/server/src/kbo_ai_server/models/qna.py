from pydantic import BaseModel


class QnaRequest(BaseModel):
    question: str
    # 같은 대화창(탭) 안에서만 유효한 식별자. 프론트가 새로고침 시 새로 발급해서
    # 보내면 그게 곧 "맥락 초기화"다 (services/session_store.py 참고).
    session_id: str
    # 경기 화면에서 물어보는 경우에만 채워짐(선택). 일반 선수/기록 질문은 필요 없음.
    # S15P21A503-696부터 answer_question()이 이 값으로 그 경기의 사전요약 캐시를
    # 조회해 질문 종류와 무관하게 항상 근거에 포함시킨다.
    game_id: str | None = None
    # game_id 캐시가 없을 때 /api/pregame을 실시간 조회하는 데 쓰는 팀명 두 개
    # (S15P21A503-696). game_id와 함께 오지 않으면 조용히 무시된다.
    team_a: str | None = None
    team_b: str | None = None


class QnaResponse(BaseModel):
    answer: str
    guardrail_triggered: bool = False
