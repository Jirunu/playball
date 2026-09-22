# S15P21A503-886 — QnA 짧은 후속 질문 확장이 사람 이름까지 합쳐 답변이 중복되는 문제 수정 (결과)

- **티켓**: [S15P21A503-886](https://ssafy.atlassian.net/browse/S15P21A503-886)
- **브랜치**: `bugfix/S15P21A503-886-qna-short-followup-name-merge`
- **계획 문서**: [plan/ai/S15P21A503-886-qna-short-followup-name-merge.md](../../plan/ai/S15P21A503-886-qna-short-followup-name-merge.md)
- **결과**: `_expand_short_followup()`이 "탈삼진은?" 같은 스탯 용어뿐 아니라
  "안치홍은?"/"페덱은?" 같은 사람 이름에도 무차별 매칭되던 것을,
  `_TERM_WHITELIST`(기존 자원, S15P21A503-784)로 게이팅해서 스탯 용어일 때만
  직전 질문과 합치도록 좁혔다. 참고로 이 오탐 가능성은 S15P21A503-784 결과
  문서의 "아직 안 끝난 것" 마지막 항목에서 이미 예견됐던 것이다.

## 구조 — 무엇이 바뀌었는지

```
ai/server/src/kbo_ai_server/services/qna_service.py
  ├─ _SHORT_FOLLOWUP_RE     매칭 대상에 캡처 그룹 추가(용어 부분만 뽑아내기 위함)
  └─ _expand_short_followup()
       └─ 매칭 성공 → _PARTICLE_SUFFIX_RE로 조사 제거 → _TERM_WHITELIST에 있을 때만
          직전 질문과 합침(화이트리스트 밖이면 원래 질문 그대로 반환)
```

`_TERM_WHITELIST`/`_PARTICLE_SUFFIX_RE`는 `_is_offtopic_bare_term_question()`이
이미 같은 방식(정규식 매칭 → 조사 제거 → 화이트리스트 확인)으로 쓰고 있던
기존 자원을 그대로 재사용했다 - 새 목록이나 새 정규식을 만들지 않았다.

## 그다음 코드 — 왜 이렇게 했는가

원인은 "짧은 단어 + 조사 + `?`" 형태면 그게 스탯 용어든 사람 이름이든 구분 없이
매칭시키는 `_SHORT_FOLLOWUP_RE`였다. 매칭되면 무조건 직전 질문을 이어붙여서
LLM에 넘기는데, "페덱은?"처럼 이미 주어가 명확한 질문에도 이어붙이면 LLM이 받는
`[질문]`이 "클레빈저 요즘 잘해? 페덱은?"처럼 두 질문이 합쳐진 문자열이 된다.
LLM은 이를 "질문이 두 개"로 해석해 직전 선수(클레빈저) 답변을 다시 쓰고 새
선수(페덱) 답변을 이어붙였다 - 실사용 중 세 번(안치홍/페덱/원태인) 연속으로
같은 패턴이 재현됨.

화이트리스트 게이팅은 이미 검증된 패턴(`_is_offtopic_bare_term_question`)을
그대로 재사용하는 것이라 새로운 위험을 들이지 않는다. 합치기 메커니즘 자체는
남겼다 - 없애면 S15P21A503-784가 고쳤던 "탈삼진은?" 거절 문제(주어 없는 스탯
질문을 LLM이 "선수 이름이 없다"며 거절하던 것)가 재발한다.

## 검증 결과

- `uv run pytest -q tests/test_qna_service.py` - **13 passed** (신규 회귀 테스트
  1개 포함).
- `uv run pytest -q`(전체 스위트) - **119 passed, 1 known-failing**
  (`test_summary_router.py::test_summary_endpoint_returns_expected_schema`,
  이번 변경과 무관 - `git stash`로 이번 변경을 뺀 상태에서도 동일하게 실패하는
  것을 확인해 기존 실패임을 검증함).
- `uv run ruff check .` - **All checks passed!**
- 신규 테스트
  `test_answer_question_does_not_merge_short_followup_with_player_name`:
  "클레빈저 요즘 잘해?" → "페덱은?" 시퀀스에서 LLM에 실제로 전달된 `[질문]`이
  "페덱은?" 단독인지(직전 질문 미포함) 캡처해서 확인.
- 기존 테스트
  `test_answer_question_uses_context_when_question_omits_subject`("김도영 홈런
  몇개야?" → "안타는?")가 "안타"는 `_TERM_WHITELIST`에 있는 스탯 용어라 계속
  합쳐지는 케이스를 그대로 커버하고 있어, 이번 변경으로 S15P21A503-784가 고친
  케이스가 깨지지 않았음을 함께 확인.

## 아직 안 끝난 것 / 남은 위험

- **실제 `/qna` 엔드포인트로 라이브 재현 검증은 못 했다** - EC2 dev 서버가
  아닌 로컬 유닛 테스트(가짜 LLM 응답)로만 검증했다. 사용자가 실사용 중
  발견한 버그라, 배포 후 같은 시퀀스("클레빈저 요즘 잘해?" → "페덱은?")로
  실제 응답을 한 번 더 확인하는 것을 권장한다.
- `_SHORT_FOLLOWUP_RE`가 화이트리스트에 없는 스탯 용어(예: 사이클링히트,
  매직넘버)를 여전히 "사람 이름"처럼 취급해 합치지 않을 수 있다 - 이건
  S15P21A503-784의 알려진 한계(화이트리스트 불완전)가 이 경로에도 그대로
  적용되는 것이라, 별도 이슈로 다루지 않고 기존 한계로 남겨둔다.
