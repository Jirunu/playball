# S15P21A503-835 — 챗봇 질문 길이 제한 300자 → 30자로 조정 (결과)

- **티켓**: [S15P21A503-835](https://ssafy.atlassian.net/browse/S15P21A503-835)
- **브랜치**: `chore/S15P21A503-835-qna-question-length-limit`
- **계획 문서**: [plan/ai/S15P21A503-835-qna-question-length-limit.md](../../plan/ai/S15P21A503-835-qna-question-length-limit.md)
- **결과**: `ai/server/src/kbo_ai_server/guardrails/input_filter.py`의
  `MAX_QUESTION_LENGTH`를 `300` → `30`으로 변경했다. 값 하나만 바뀐다 — 이 값을
  참조하는 거부 문구("질문이 너무 깁니다. {N}자 이내로...")도 자동으로 30자로 바뀐다.

## 구조 — 무엇이 바뀌었는지

```
ai/server/src/kbo_ai_server/guardrails/input_filter.py
  └─ MAX_QUESTION_LENGTH = 300  →  30
```

## 그다음 코드 — 왜 이렇게 했는가

BE/FE의 1000자 상한(`ai-question.request.dto.ts`, `QUESTION_MAX_LENGTH`)은 AI의
값과 동기화 대상이 아니다 — BE 주석에 이미 "사양이 아니라 남용 방어"로 명시돼 있고,
300~1000자 구간(이제는 30~1000자 구간)을 AI 가드레일이 처리하는 구조라 30으로
낮춰도 BE/FE는 건드릴 필요가 없다(1000보다 여전히 작음).

30자 기준이면 일부 자연스러운 복합 질문("오늘 KIA랑 NC 상대전적이랑 최근 5경기
전적 같이 알려줄 수 있어?", 40자대)도 가드레일에 걸릴 수 있다는 트레이드오프를
구현 전에 사용자에게 실제 예시로 공유하고 진행을 확정받았다.

## 검증 결과

1. `validate_question()`을 직접 호출해 경계값 확인: 30자는 `None`(통과), 31자는
   `"질문이 너무 깁니다. 30자 이내로 다시 입력해주세요."`(거부) — 정확히 갈림.
2. **로컬에 떠 있던 `ai/server` 프로세스로 `/qna`를 호출해봤지만 아직 300자 기준
   문구가 나왔다** — 이 프로세스가 코드 수정 전에 기동됐고 `uvicorn.run(..., reload=...)`에
   `reload`가 꺼져 있어 파일 변경이 자동 반영되지 않는다(kbo-scraper 대시보드 때와
   동일한 원인). 프로세스를 재시작해야 실제 HTTP 응답에도 반영된다 — 사용자가
   쓰고 있을 가능성이 있어 이번 세션에서 직접 재시작하지 않았다.
3. `ai/server`는 `tests/` pytest 하니스가 있지만, 이 티켓은 상수값 변경 하나라
   기존 테스트 스위트를 새로 도는 대신 위 1·2로 검증했다. `pnpm lint`/`pnpm typecheck`는
   `ai/`(Python)를 커버하지 않는 범위라 이 티켓에서는 실행 대상이 아니다.

## 아직 안 끝난 것 / 남은 위험

- **로컬(또는 배포) `ai/server` 프로세스 재시작이 필요하다** — 재시작 전까지는
  기존 300자 기준으로 계속 동작한다.
- 30자 기준으로 실제 정상 질문이 얼마나 자주 걸리는지는 운영 중 관찰이 필요하다
  (구현 전 사용자에게 이미 트레이드오프를 공유하고 확정받은 사항).
