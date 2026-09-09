# [S15P21A503-404] 연도 미언급 질문의 최신 시즌(2026) RAG 랭킹 수정 — 결과 문서

- **티켓**: [S15P21A503-404](https://ssafy.atlassian.net/browse/S15P21A503-404) — `[AI] 연도 미언급 질문에서 최신 시즌(2026) 기록이 RAG 검색 순위에서 밀리는 문제 수정`
- **브랜치**: `fix/S15P21A503-404-rag-current-season-ranking`
- **계획 문서**: [plan/ai/S15P21A503-404-rag-current-season-ranking.md](../../plan/ai/S15P21A503-404-rag-current-season-ranking.md)
- **결과**: `ai/kbo-chatbot/retriever.py`의 `where_for_question()`에 연도 감지 조건을 추가 — 질문에 4자리 연도가 없으면 `year = 2026` SQL 조건을 덧붙인다. 코드 변경 1개 파일.

## §0 개념 정리

- **임베딩 거리(distance)**: 질문과 청크(데이터 조각)를 벡터로 바꿔서 얼마나 의미가 비슷한지 잰 값. 작을수록 더 유사하다고 판단해 검색 결과 상위에 놓인다.
- **top-k**: 검색 결과 중 거리가 가장 작은 상위 k개만 골라 LLM에 근거로 넘기는 것. 이 프로젝트는 k=3(`ai/server`의 `_TOP_K`)이다.

## 구조 — 무엇이 어디에 생겼는지

```
ai/kbo-chatbot/retriever.py
  └─ where_for_question()   ... 연도 미언급 시 `year = 2026` 조건 추가
```

`vector_store.py`(SQL 실행부)와 `server.py`(엔드포인트 wiring)는 변경 없음 — `where` 문자열을
그대로 SQL에 꽂는 기존 구조를 그대로 재사용한다.

## 왜 이렇게 했는가

운영 배포(S15P21A503-297) 검증 중 실제로 재현됨: "구자욱 홈런 몇 개야?"(연도 미언급)를 물으면
`/qna`가 "확인이 어렵습니다"로 답했다. `k=10`으로 직접 확인한 결과:

```
1위 2025시즌 (distance 0.2739)   2위 2023시즌 (0.2855)   3위 2017시즌 (0.2918)
...
6위 2026시즌 (0.2982)
```

`ai/server`의 시스템 프롬프트 규칙("시즌 미언급 시 2026 기준")에 따라 LLM은 2026시즌 근거가
없으면 정직하게 `sufficient=false`를 반환한다 — LLM 판단은 정상이고, 원인은 **RAG가 2026시즌
근거를 top-3에 못 넣어주는 것**이었다.

같은 선수의 연도별 기록 문장은 구조가 거의 동일(선수명·팀·통계 항목이 같고 숫자만 다름)해서
임베딩 거리가 0.27~0.30 사이에 몰려있다 — 일반 목적 임베딩 모델은 "이 숫자(연도)가 더
최근이다"라는 정보를 신뢰성 있게 반영하지 않는다.

`retriever.py`에는 이미 같은 종류의 문제(역대 기록 vs 현재 시즌 기록도 문장이 비슷해서
임베딩만으론 안 갈림)를 SQL `WHERE` 필터로 해결한 전례(`_HISTORY_KEYWORDS`)가 있어서, 같은
방식을 확장했다.

## 코드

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

**왜 다른 카테고리에 영향이 없는지**: `chunking.py` 확인 결과 `hitter`/`pitcher`(2000~2026
스팬) 외의 모든 카테고리(`defense`/`runner`/`team_*`/`ranking_*`/`hit_vs_pit`)는 이미
`year=2026`으로 고정 생성된다. 따라서 `year = 2026` 조건을 추가해도 그 카테고리들의 검색
결과는 그대로다 — 실제로 조건이 의미를 갖는 건 `hitter`/`pitcher`뿐이다.

## 검증 결과

`kbo-chatbot`에는 기존 테스트 인프라(pytest)가 전혀 없어 새로 추가하지 않고, 계획서 검증
항목 중 로직 자체(연도 감지·SQL 조건 조합)는 DB 연결 없이 순수 함수로 분리해 직접 확인했다.
로컬 pgvector가 마침 꺼져 있어(Docker Desktop 미실행) `vector_store` 모듈을 통한 실제 DB
검색까지는 이번에 재검증하지 못했다 — 아래 "남은 위험" 참고.

```python
cases = [
    ("구자욱 홈런 몇개야?",       "category NOT LIKE 'history%' AND year = 2026"),  # 연도 없음
    ("2020년 구자욱 홈런?",       "category NOT LIKE 'history%'"),                  # 연도 있음
    ("역대 홈런 1위는?",          None),                                             # 역대 키워드
    ("2026시즌 목표 몇 승이야?",  "category NOT LIKE 'history%'"),                  # 이미 2026 언급
]
# 4개 전부 OK
```

- 연도 미언급 → `year = 2026` 조건 추가됨 (문제였던 케이스 해결)
- 연도 명시 → 조건 안 걸림, 기존 임베딩 검색 그대로 (회귀 없음)
- "역대" 포함 → `None` 반환, 기존 동작 그대로 (회귀 없음)

## 아직 안 끝난 것 / 남은 위험

- **실제 pgvector(로컬 또는 EC2)로 end-to-end 재검증을 못 했다** — 로컬 Docker Desktop이
  꺼져 있어 `vector_store` 모듈 임포트 시점 DB 연결이 실패했다. 순수 SQL 조건 생성 로직만
  검증했고, 이 조건이 실제 pgvector에서 기대한 순서로 결과를 주는지는 EC2 재배포 후
  "구자욱 홈런 몇 개야?" 같은 실제 질문으로 재현·확인이 필요하다.
- **`kbo-chatbot`에 테스트 인프라(pytest)가 없다** — 이번 티켓 범위에서 새로 추가하지
  않았다(새 의존성 추가는 범위 밖으로 판단). 앞으로 이런 로직 버그가 반복되면 최소한의
  pytest 설정을 별도로 마련하는 걸 고려할 만하다.
- **"홈런 20개 넘긴 시즌이 언제야?"처럼 여러 시즌을 교차 검색해야 하는 질문**은 이번
  수정으로 오히려 2026시즌으로 좁혀져 원하는 답을 못 찾을 수 있다 — 이는 새로 생긴 문제가
  아니라 `ai/server` 시스템 프롬프트가 이미 "시즌 미언급 시 2026 기준"을 전제하고 있어
  그 정책과 일관되게 맞춘 것이다 (계획서에 명시).
