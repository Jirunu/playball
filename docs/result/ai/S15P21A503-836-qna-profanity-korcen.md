# S15P21A503-836 — 챗봇 욕설 필터를 korcen 라이브러리로 전면 교체 (결과)

- **티켓**: [S15P21A503-836](https://ssafy.atlassian.net/browse/S15P21A503-836)
- **브랜치**: `bugfix/S15P21A503-836-qna-profanity-korcen`
- **계획 문서**: [plan/ai/S15P21A503-836-qna-profanity-korcen.md](../../plan/ai/S15P21A503-836-qna-profanity-korcen.md)
- **결과**: `input_filter.py`의 손으로 짠 정규식 10여 개(`_PROFANITY_PATTERNS`)를
  오픈소스 한국어 욕설 필터 `korcen`으로 교체했다. 저장소 소스에 욕설 단어가
  남지 않는다(운영 코드 기준 — 회귀 테스트에는 의도적으로 남김, 아래 참고).

## 구조 — 무엇이 바뀌었는지

```
ai/server/
  ├─ pyproject.toml                               dependencies에 korcen 추가
  ├─ uv.lock                                       korcen·better_profanity 반영
  ├─ src/kbo_ai_server/guardrails/input_filter.py  _PROFANITY_PATTERNS 삭제,
  │                                                 contains_profanity()가
  │                                                 korcen.check() 호출로 교체
  └─ tests/
      ├─ test_input_filter.py (신규)                회귀 확인용 pytest
      └─ test_qna_service.py                        기존 테스트 1개 수정(아래 참고)
```

## 그다음 코드 — 왜 이렇게 했는가

**단어 하나씩 개별 커밋으로 패치하지 않기로** 했다 — 이번 세션에서 "새끼야"가
안 걸리는 구멍을 발견했고, 좁게 패치(단독 "새끼" 패턴 하나 추가)하려다 사용자가
"이런 식으로 하나씩 하지 말라"고 되돌렸다. 대신 오픈소스 라이브러리로 필터링
로직 자체를 교체해 한 번에 포괄적으로 잡기로 했다.

**korcen을 선택한 이유**: PyPI/GitHub로 실존·라이선스(MIT)·유지보수 상태(마지막
push 2026-05-27, 죽은 프로젝트는 아님)를 확인했고, 순수 키워드 매칭 방식이라
메모리·속도 부담이 이전 정규식과 사실상 동일하다(자체 신경망 모델을 쓰지
않음 — `ai/CLAUDE.md`의 "GPU 자체 서빙 안 함" 원칙과도 배치되지 않음).

**소스에 욕설을 안 남기는 방향으로 확정**: 사용자가 "저장소 소스에 욕설 내용을
남기고 싶지 않다"고 명시적으로 요구했다. `korcen.set_custom_filter_paths()`로
빈틈을 메우는 안도 검토했으나, 그 커스텀 파일 자체에 욕설 단어를 다시 적어야
해서 목적과 배치돼 기각했다(사용자 확인) — 대신 빈틈을 그대로 감수하기로 했다.

**실측으로 확인된 빈틈**: `korcen.check("씨발")`(정확히 이 표기)만 `False`다.
흔한 대체 표기 `"시발"`/`"ㅆㅂ"`은 잡히므로 완전히 뚫리는 건 아니라고 판단.
영어 욕설(fuck/shit/bitch)도 기본적으로 안 잡히는데(`better_profanity`가
설치는 됐지만 — korcen의 `requires_dist`에 필수로 딸려옴 — 실제로 영어 케이스가
안 잡히는 걸 재확인함), 한국어 챗봇이라 이번 범위에서는 그대로 뒀다.

**회귀 테스트에는 욕설을 그대로 적기로 함**: "운영 코드에 안 남기는 것"과
"회귀 테스트에 실제 입력을 쓰는 것"은 다른 문제라고 판단 — 검증 자료는 실제
입력이 있어야 의미가 있다(사용자 확인).

## 검증 결과

1. `uv sync` — `korcen`(+ 필수 의존성 `better_profanity`, `colorama`) 정상 설치 확인.
2. **신규 회귀 테스트**(`tests/test_input_filter.py`, 20 케이스) — 전부 통과:
   - 기존 커버 케이스(시발·병신·개새끼·미친새끼·미친놈·미친년·좆·지랄·ㅅㅂ·ㅄ) → 전부 잡힘(회귀 없음)
   - 신고된 구멍(새끼야·이 새끼야) → 잡힘(해결)
   - 정상 야구 질문(병살타로 죽었어·탈삼진은?·선발투수 누구야 등) → 전부 통과(오탐 없음)
   - `validate_question()`의 길이 제한·정상 질문 통과도 함께 확인
3. **기존 테스트 스위트 전체 재실행**(`uv run pytest`) — 113개 통과, 1개는
   이 변경과 무관한 기존 이슈로 제외(아래 "아직 안 끝난 것" 참고).
4. **기존 테스트 1개 수정**: `test_qna_service.py::test_answer_question_rejects_profanity`가
   정확히 `"씨발"`로 욕설 차단을 검증하고 있었는데, 이게 이번에 확인된 korcen의
   알려진 빈틈이라 실패했다. 테스트 취지(욕설 질문은 LLM 호출 전에 차단된다)는
   그대로 두고 예시 단어만 `"시발"`로 바꿔서 다시 통과시켰다.
5. `ruff check`로 변경 파일 린트 — 통과.

## 아직 안 끝난 것 / 남은 위험

- **`"씨발"`(정확히 이 표기)은 여전히 못 잡는다** — 의도적으로 감수하기로 한
  빈틈(위 "왜 이렇게 했는가" 참고). 실제 운영에서 이게 문제로 반복 관측되면
  별도 티켓으로 재검토가 필요하다.
- **`test_summary_router.py::test_summary_endpoint_returns_expected_schema`가
  이 변경과 무관하게 실패한다** — `git stash`로 확인한 결과 이 티켓의 변경
  이전(develop 원본)에서도 동일하게 실패함. 원인은 그 테스트가 OpenAI 클라이언트를
  모킹하지 않고 실제 `/summary` 엔드포인트를 호출해서, 로컬에 유효한
  `GMS_API_KEY`가 있으면 진짜 LLM 응답을 받아 고정된 기대값(`notable_facts: []`)과
  어긋나는 구조적 문제다. 이 티켓 범위 밖이라 건드리지 않았고, 별도 이슈로 보고한다.
- `korcen` 패키지 자체 코드에서 `SyntaxWarning: invalid escape sequence '\_'`가
  임포트 시 출력된다 — 우리 코드가 아니라 라이브러리 내부 문제이고 동작에는
  영향 없음(전부 정상 통과). 라이브러리가 업데이트되면 자연히 없어질 것으로 보임.
