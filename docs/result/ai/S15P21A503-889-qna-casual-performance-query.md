# S15P21A503-889 — QnA "OO 잘해?" 캐주얼 질문이 근거를 못 찾는 문제 수정 (결과)

- **티켓**: [S15P21A503-889](https://ssafy.atlassian.net/browse/S15P21A503-889)
- **브랜치**: `bugfix/S15P21A503-889-qna-casual-performance-query`
- **계획 문서**: [plan/ai/S15P21A503-889-qna-casual-performance-query.md](../../plan/ai/S15P21A503-889-qna-casual-performance-query.md)
- **결과**: "전준표 잘해?"류 캐주얼한 총평 질문을 RAG 검색 쿼리에서만 "전준표
  성적 어때"로 정규화해서 근거를 찾도록 고쳤다. "잘해?" 한 형태가 아니라
  "못해?"/"잘 던져?"/"잘 쳐?"/"폼·컨디션·상태 어때?" 등 같은 의도의 여러 표현을
  넓게 커버했다(사용자 요청 - "많은 경우의 수를 따져서 고치도록").
- 같은 세션에서 발견된 [S15P21A503-890](https://ssafy.atlassian.net/browse/S15P21A503-890)
  (상대전적 없음 구체 안내)도 같은 파일·같은 테스트 라운드에서 나와 이 커밋/MR에
  같이 묶었다.

## 구조 — 무엇이 바뀌었는지

```
ai/server/src/kbo_ai_server/services/qna_service.py
  ├─ _CASUAL_PERFORMANCE_RE       (신규) 잘/못+하다/던지다/치다 어미 + 폼/컨디션/상태 어때
  ├─ _normalize_casual_performance_query()  (신규) 매칭되면 "{이름} 성적 어때"로 정규화
  └─ answer_question()
       └─ RAG 검색 쿼리만 정규화된 값 사용(`rag_query`) - llm_question·세션
          히스토리는 원래 질문 그대로
```

## 그다음 코드 — 왜 이렇게 했는가

`contains_banned_prediction_language()`(예측/추천 금지 필터)에는 "잘해?"가 걸리지
않음을 먼저 확인해서 원인 후보에서 제외했다. "전준표 잘해?"는 보류, "전준표 성적
어때?"는 상세 스탯으로 성공하는 대조를 실사용에서 확인했고, 성공한 답변의
문장 구조가 `_pitcher_text()`(kbo-chatbot chunking.py)의 청크 텍스트 형식과
정확히 일치해서 RAG 검색 성공 여부가 갈림길임을 특정했다.

`_expand_short_followup()`과 같은 원칙(검색용 쿼리와 LLM 표시용 질문을 분리)을
재사용했다 - 새 메커니즘을 만들지 않고 기존 패턴을 그대로 따랐다.

정규식은 동사 어간(하다/던지다/치다)마다 종결어미가 다른 한국어 특성 때문에
어간별로 나눠 나열했다("잘해"는 "잘"+"해"이지 "잘"+"하"+"해"가 아닌 불규칙
활용이라 별도 처리). "폼/컨디션/상태 어때?"는 이미 "어때"로 끝나 기존에도 검색이
될 가능성이 있지만(별도 확인 안 함), 같은 목적지("성적 어때")로 보내므로 넣어도
해가 없다.

## 검증 결과

- `uv run pytest -q tests/test_qna_service.py` - **32 passed** (신규 테스트
  15개 포함 - `_normalize_casual_performance_query` 직접 단위 테스트 13개
  파라미터라이즈 + 통합 테스트 1개 + S15P21A503-890 몫 1개).
- `uv run pytest -q`(전체 스위트) - **138 passed, 1 known-failing**
  (`test_summary_router.py`, 무관 - S15P21A503-886/888에서도 동일하게 확인된
  기존 실패).
- `uv run ruff check .` - **All checks passed!**
- 정상 케이스("전준표 성적 어때?", "김도영 홈런 몇개야?", "삼성 NC 상대전적
  어때", "류현진 WHIP 몇이야?")가 정규화 패턴에 안 걸려 원래 문장 그대로
  유지되는 것도 테스트로 확인(오탐 방지).

## 아직 안 끝난 것 / 남은 위험

- **실제 배포 환경에서의 라이브 재현 검증은 못 했다** - 로컬 유닛 테스트
  (가짜 RAG 응답)로만 검증했다. "RAG 검색 거리 문제"라는 원인 추정 자체가
  실제 kbo-chatbot의 임베딩 결과로 직접 확인된 것은 아니라서, 배포 후 실제
  "전준표 잘해?" 재현 테스트가 필요하다.
- 정규식이 다루지 않는 다른 캐주얼 표현(예: "요즘 부진해?", "슬럼프야?")은
  이번 범위 밖이다 - 실사용 중 더 나오면 같은 패턴으로 추가하면 된다.
