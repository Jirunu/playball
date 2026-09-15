# S15P21A503-626 — /qna의 순위 질문이 기간 미명시 시 주간·월간 랭킹과 섞이는 문제 수정 (계획서)

| 항목 | 내용 |
|---|---|
| 티켓 | [S15P21A503-626](https://ssafy.atlassian.net/browse/S15P21A503-626) |
| 제목 | [AI] /qna의 순위 질문이 기간 미명시 시 주간·월간 랭킹과 섞여 잘못 거절되는 문제 수정 |
| 브랜치 | `bugfix/S15P21A503-626-qna-ranking-period-default` |
| 담당 | 박진우 |
| 상위 에픽 | 없음 (독립 Task) |
| 완료 기준 | 질문에 기간(주간/이번 주, 월간/이번 달) 키워드가 없으면 `ranking_top5`(시즌 누적)만 기본으로 검색하고 `ranking_week`/`ranking_month`는 후보에서 제외한다. 기간 키워드가 있으면 기존처럼 전부 검색 대상이다. |

## 왜 이 작업이 필요한가

EC2 실측 중 재현: "홈런 3,4등은 누구야?"를 물으면 "확인이 어렵습니다"로
잘못 거절된다.

`docker exec`로 실제 RAG 검색을 까본 결과, 근거 top-2가 다음과 같았다:

1. (거리 0.39) "2026시즌 **월간** 타자 홈런 순위: 1위 힐리어드 4, 1위 오스틴
   4, 1위 블레인 4, 1위 강백호 4, 1위 고승민 4." - 5명이 동률 1위라 3/4등
   자체가 없다.
2. (거리 0.43) "2026시즌 **시즌 누적(TOP5)** 타자 홈런 순위: 1위 김도영 40,
   2위 오스틴 39, 3위 힐리어드 34, 4위 강백호 31..." - 실제 정답이 여기
   있는데 거리가 더 멀어서 뒤로 밀림.

질문("홈런 3,4등은 누구야?")에 기간(이번 주/이번 달/시즌 전체) 명시가 없어서,
주간·월간·시즌누적 랭킹 청크가 전부 검색 후보가 되고, 서로 다른(심지어
모순되는) 근거가 함께 딸려가면서 LLM이 어느 쪽 답이 맞는지 판단 못 하고
거절한 것으로 보인다. 사용자 확인: 기간 미명시 시 기본은 **시즌 누적**이어야
한다.

## 현재 상태

`ai/kbo-chatbot/retriever.py`의 `where_for_question()`이 기간에 대한
개념이 전혀 없다 - 기본 분기(`year is None`)가 `"category NOT LIKE
'history%' AND year = 2026"`만 반환해서, `ranking_top5`/`ranking_week`/
`ranking_month` 카테고리가 전부 동등하게 검색 후보에 포함된다.

## 무엇을 할 것인가

1. `retriever.py`에 기간 키워드 상수를 추가한다:
   ```python
   _WEEKLY_KEYWORDS = ("주간", "이번 주", "이번주")
   _MONTHLY_KEYWORDS = ("월간", "이번 달", "이번달")
   ```
2. 기본 분기(`year is None`)에서, 질문에 위 키워드가 하나도 없으면
   `ranking_week`/`ranking_month`를 후보에서 제외하는 조건을 덧붙인다:
   ```python
   if year is None:
       where = "category NOT LIKE 'history%' AND year = 2026"
       if not any(kw in question for kw in _WEEKLY_KEYWORDS + _MONTHLY_KEYWORDS):
           where += " AND category NOT IN ('ranking_week', 'ranking_month')"
       return where
   ```
3. 기간 키워드가 있으면 기존 그대로(제외 없이) 전부 검색 대상 - 이번
   변경은 "기본값"만 바꾸는 것이지, "주간 홈런 순위 알려줘" 같은 명시적
   질문의 동작은 바꾸지 않는다.
4. `year`가 특정된(작년/재작년/명시적 숫자) 분기는 건드리지 않는다 -
   랭킹 데이터는 어차피 항상 `year: 2026`(현재 시즌 전용, 과거 주간/월간
   스냅샷은 안 남김)이라 상대 연도 질문과는 애초에 안 걸린다.

## 검증

1. `ai/kbo-chatbot`은 별도 테스트 스위트가 없다(확인함) - EC2 실측으로
   검증한다.
2. EC2에서 `docker exec ... retriever.py`로 직접 재현 확인:
   - "홈런 3,4등은 누구야?" → `where`에 `ranking_week`/`ranking_month`
     제외 조건이 포함되는지, 그리고 top-3 근거에 `ranking_top5` 청크가
     정확히 포함되는지 확인.
   - "이번 주 홈런 1위는?" 같은 기간 명시 질문은 기존처럼
     `ranking_week`가 후보에 포함되는지 확인(회귀 없음).
3. 실제 `/qna` 호출로 "홈런 3,4등은 누구야?"가 정상 답변되는지 최종 확인
   (사용자가 EC2에서 직접 진행).
4. 관련 있으면 `uv run pytest -q`(ai/server)도 회귀 없는지 확인 - 이번
   변경은 `ai/kbo-chatbot` 전용이라 `ai/server` 테스트에는 영향 없을 것으로
   예상.

## 하지 않을 것

- 랭킹 카테고리 외 다른 카테고리(하이터/피처 등)의 검색 로직은 건드리지
  않는다.
- "이번 주"/"이번 달" 키워드 목록을 모든 가능한 변형까지 전부 다루지
  않는다 - 실제 관찰된 표현 위주로 한정한다.

## 열린 질문

없음.
