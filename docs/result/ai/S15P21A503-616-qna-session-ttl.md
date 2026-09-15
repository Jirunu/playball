# S15P21A503-616 — /qna 세션 히스토리에 유휴시간 TTL 적용 (결과)

- **티켓**: [S15P21A503-616](https://ssafy.atlassian.net/browse/S15P21A503-616)
- **브랜치**: `bugfix/S15P21A503-616-qna-session-ttl`
- **계획 문서**: [plan/ai/S15P21A503-616-qna-session-ttl.md](../../plan/ai/S15P21A503-616-qna-session-ttl.md)
- **결과**: `session_store.py`에 30분 유휴시간 TTL을 추가했다 - 마지막 사용
  이후 30분이 지난 세션은 `get_history()`가 빈 히스토리를 반환하고,
  `append_turn()`도 이어가지 않고 새로 시작한다.

## 구조 — 무엇이 바뀌었는지

```
ai/server/src/kbo_ai_server/services/session_store.py
  ├─ _SESSION_TTL_SECONDS       신규 상수 (30 * 60)
  ├─ _sessions                  dict[str, deque] -> dict[str, tuple[float, deque]]
  │                             (마지막 활동 시각, 히스토리) 튜플로 변경
  ├─ get_history()              TTL 초과 시 빈 리스트 반환 + 만료 엔트리 삭제
  └─ append_turn()               TTL 초과 시 새 히스토리로 시작, 매번 활동 시각 갱신

ai/server/tests/test_session_store.py   (신규 - 이 파일에 대한 테스트가
                                          이전에는 없었음)
```

## 그다음 코드 — 왜 이렇게 했는가

`docs/ai_api_contract.md`는 "새 `sessionId` 발급 = 맥락 초기화"를 FE 책임으로
명시하고 있고, `session_store.py`도 원래 이 전제로 서버 쪽 만료 로직을
의도적으로 안 두고 있었다(모듈 docstring에 그렇게 적혀 있었음). 그런데 EC2
실측 중 테스트용 고정 `session_id`("verify-1")를 여러 무관한 질문에
재사용하다가 낡은 대화 맥락이 새 질문에 섞이는 문제가 재현됐고, FE가 실제로
대화창마다 새 `sessionId`를 발급하는지는 이번 조사로 확인되지 않았다(`fe/`
코드에 `sessionId` 참조 자체가 없음). FE 계약 준수 여부와 무관하게 AI 쪽에서
자체적으로 방어할 수 있도록 서버 쪽에 유휴시간 TTL을 추가했다 - 기존
"서버는 만료를 처리하지 않는다"는 설계를 의도적으로 뒤집는 변경이라, 모듈
docstring도 그 이유와 함께 고쳤다.

TTL을 30분으로 정한 이유(사용자 확인): `/qna`는 예측 참여 전 짧게 훑어보는
용도라, 사용자가 화면을 보다 잠깐 자리를 비우는 정도는 봐주면서 반나절/며칠
뒤 재사용되는 명백한 오염은 걸러내는 값으로 판단했다.

`_sessions`의 값을 `deque`에서 `tuple[float, deque]`로 바꾼 이유: TTL
판정에는 "마지막으로 언제 썼는지"가 필요한데, 기존 `deque`만으로는 그 정보를
알 수 없었다(내부 원소에 타임스탬프가 없음) - 그래서 세션 전체의 마지막
활동 시각을 별도로 같이 들고 다니는 방식을 택했다.

`get_history()`가 만료된 엔트리를 즉시 `_sessions`에서 지우는 이유: 다음에
같은 `session_id`로 다시 조회될 때 매번 TTL 비교를 반복하지 않고, 한 번
만료가 확인되면 그 시점에 정리해서 딕셔너리를 깨끗하게 유지하기 위함이다
(단, 다시는 조회되지 않는 세션 키까지 능동적으로 청소하지는 않는다 -
계획서 "하지 않을 것" 참고, 이번 범위 밖).

## 검증 결과

- `test_session_store.py`(신규 5개 테스트, `monkeypatch`로 `time.time()`을
  제어해 실제로 30분을 기다리지 않고 검증):
  - TTL 이내 연속 호출 시 히스토리가 정상 누적됨
  - TTL 초과 후 조회 시 빈 히스토리 반환
  - TTL 초과 후 `append_turn` 호출 시 이전 히스토리를 이어가지 않고 새로 시작
  - 최대 턴 수(6개) 제한이 TTL 도입 후에도 그대로 유지됨
  - 존재하지 않는 세션 조회 시 빈 히스토리 반환
  - `uv run pytest -q tests/test_session_store.py` - **5 passed**
- `uv run pytest -q`(전체 스위트) - **90 passed, 1 known-flaky**
  (`test_summary_router.py::test_summary_endpoint_returns_expected_schema`,
  이번 변경과 무관). 기존 `test_qna_service.py`가 각 테스트마다 고유
  `session_id`를 쓰거나 TTL(30분)보다 훨씬 짧은 시간 안에 끝나서 회귀 없음.
- `uv run ruff check .` - **All checks passed!**

## 아직 안 끝난 것 / 남은 위험

- 완료 기준(TTL 지나면 자동 초기화, TTL 이내 기존 동작 유지)은 충족했다.
- **다시는 조회되지 않는 세션 키의 완전한 메모리 해제는 이번 범위 밖**이다
  (계획서 "하지 않을 것" 참고) - TTL은 "오염 방지"가 목적이지 "메모리 완전
  회수"가 목적이 아니다. 세션당 저장량이 작아 당장 문제는 아니지만, 장기
  운영 시 한 번도 안 지워지는 키가 계속 쌓이는 것 자체는 여전히 남아있다.
- `qna_service.py`의 `_build_messages()`가 히스토리를 LLM 대화 메시지로
  무조건 전부 주입하는 부분은 이번 티켓 범위 밖이다 - TTL로 "낡은" 히스토리
  자체를 없애는 것과는 다른 문제(같은 TTL 이내에서 완전히 무관한 화제로
  전환하는 경우)라 별도로 다뤄야 한다. 지금까지 이게 실제로 틀린 답변을
  유발한 사례는 확인되지 않아 이번엔 손대지 않았다.
- EC2 배포 후 실제 재현 시나리오(오래된 session_id 재사용)로 최종 확인은
  사용자가 직접 진행 예정.
