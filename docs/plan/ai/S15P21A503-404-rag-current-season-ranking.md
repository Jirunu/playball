# S15P21A503-404 — 연도 미언급 질문의 최신 시즌(2026) RAG 랭킹 수정

- **티켓**: [S15P21A503-404](https://ssafy.atlassian.net/browse/S15P21A503-404)
- **브랜치**: `fix/S15P21A503-404-rag-current-season-ranking`
- **담당**: 박진우 (AI 파트)
- **상위 에픽**: 없음 (기존 RAG 검색의 버그 수정, 특정 유스케이스 슬라이스에 종속되지 않음)
- **완료 기준**: 연도를 밝히지 않은 질문에서 2026시즌 기록이 top-k 검색 결과에 안정적으로 포함된다. 특정 연도를 명시한 질문은 기존대로 그 연도 기록을 찾는다. 기존 RAG 테스트가 통과한다.

## 왜 이 작업이 필요한가

운영 배포(S15P21A503-297) 검증 중 실제로 재현됨: "구자욱 홈런 몇 개야?"(연도 미언급)를 물으면
`/qna`가 "확인이 어렵습니다"로 답한다. 원인을 `k=10`으로 직접 확인한 결과:

```
1위 2025시즌 (distance 0.2739)
2위 2023시즌 (distance 0.2855)
3위 2017시즌 (distance 0.2918)
...
6위 2026시즌 (distance 0.2982)
```

`ai/server`의 `qna_service.py` 시스템 프롬프트 규칙 5번("시즌 미언급 시 2026 기준")에 따라 LLM은
2026시즌 근거가 없으면 정직하게 `sufficient=false`를 반환한다 — LLM 판단은 정상이고, **RAG가
애초에 2026시즌 근거를 top-k(현재 3)에 넣어주지 못하는 것**이 근본 원인이다.

같은 선수의 연도별 기록 문장은 구조가 거의 동일(선수명·팀·통계 항목이 같고 숫자만 다름)해서
임베딩 거리가 0.27~0.30 사이에 몰려있다 — 일반 목적 임베딩 모델은 "이 숫자(연도)가 더
최근이다"라는 정보를 신뢰성 있게 반영하지 않으므로, 질문에 연도가 없으면 어느 연도가 top-k에
들지는 사실상 우연에 가깝다.

## 현재 상태

`ai/kbo-chatbot/retriever.py`:

```python
_HISTORY_KEYWORDS = ("역대", "통산", "역사상")

def where_for_question(question: str) -> str | None:
    if any(kw in question for kw in _HISTORY_KEYWORDS):
        return None
    return "category NOT LIKE 'history%'"
```

이미 "역대 기록 vs 현재 시즌" 축에서 같은 종류의 문제(문장 구조가 비슷해 임베딩만으로 안
갈리는 문제)를 SQL `WHERE` 필터로 해결한 전례가 있다. 이번 문제는 "hitter/pitcher 카테고리
안에서 어느 연도인가" 축이라 같은 필터에 조건을 하나 더 추가하면 된다.

확인된 사실: `hitter`/`pitcher`(2000~2026 스팬) 외의 모든 카테고리(`defense`/`runner`/
`team_*`/`ranking_*`/`hit_vs_pit`)는 `chunking.py`에서 이미 `year=2026`으로 고정 생성된다.
따라서 `year = 2026` 조건을 추가해도 그 카테고리들에는 영향이 없다.

## 무엇을 할 것인가

### `ai/kbo-chatbot/retriever.py`

`where_for_question()`에 연도 감지를 추가해서, 질문에 4자리 연도가 없으면 `year = 2026`
조건을 덧붙인다.

```python
import re

_HISTORY_KEYWORDS = ("역대", "통산", "역사상")
_YEAR_PATTERN = re.compile(r"(19|20)\d{2}")

def where_for_question(question: str) -> str | None:
    if any(kw in question for kw in _HISTORY_KEYWORDS):
        return None
    conditions = ["category NOT LIKE 'history%'"]
    if not _YEAR_PATTERN.search(question):
        conditions.append("year = 2026")
    return " AND ".join(conditions)
```

- `vector_store.search()`가 이미 `where` 문자열을 그대로 SQL에 꽂는 구조이므로(`AND`로 조건
  이어붙이는 것 포함), `retriever.py` 쪽만 수정하면 된다 — `vector_store.py`는 변경 불필요.
- 질문에 연도가 있으면(`"2020년 구자욱 홈런?"`) 필터를 걸지 않아 기존 임베딩 검색이 그대로
  동작한다.

## 검증

1. `ai/kbo-chatbot` 기존 테스트(있으면) 통과 확인.
2. 로컬 pgvector로 직접 확인: `retrieve("구자욱 홈런 몇 개야?", k=3)` → 2026시즌 기록이
   포함되는지.
3. 연도 명시 질문(`"2020년 구자욱 홈런?"`) → 2020시즌 기록을 정상적으로 찾는지(회귀 확인).
4. "역대" 포함 질문(`"역대 홈런 1위는?"`) → 기존대로 `history*` 카테고리가 검색되는지(회귀
   확인, `year` 조건이 아예 안 걸려야 함).
5. (가능하면) EC2 배포 환경에서 실제로 재현했던 시나리오로 재검증.

## 하지 않을 것

- `/qna`의 세션 맥락 오염 문제는 건드리지 않는다 — 별도 티켓(S15P21A503-403)에서 다룬다.
- 임베딩 모델 교체나 청크 텍스트 구조 변경(예: "최신 시즌" 표시 추가) 같은 더 근본적인
  개선은 하지 않는다 — 이번 티켓은 SQL 필터로 즉시 해결 가능한 범위만 다룬다.
- "홈런 20개 넘긴 시즌이 언제야?"처럼 여러 시즌을 교차 검색해야 하는 질문 유형은 이번
  범위 밖이다 — `ai/server` 시스템 프롬프트가 이미 "시즌 미언급 시 2026 기준"을 전제하고
  있어, 이 필터는 그 기존 정책과 일관되게 맞춘 것뿐이다.

## 열린 질문

없음 — 문제 재현·원인·해결 방향이 대화 중 이미 확인·합의됨.
