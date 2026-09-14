# S15P21A503-573 — 연도 지정 질문에서 history 카테고리 통째 제외 문제 수정 (결과)

- **티켓**: [S15P21A503-573](https://ssafy.atlassian.net/browse/S15P21A503-573)
- **브랜치**: `bugfix/S15P21A503-573-rag-history-year-filter`
- **계획 문서**: [plan/ai/S15P21A503-573-rag-history-year-filter.md](../../plan/ai/S15P21A503-573-rag-history-year-filter.md)
- **결과**: `ai/kbo-chatbot/retriever.py`의 `where_for_question()`을 수정해서,
  "2023/2024/2025/작년/재작년 홈런왕" 같은 **연도 지정 순위 질문**이 실제로
  `history_leader` 카테고리를 검색하도록 했다. 단순히 기존 제외 조건을 푸는
  것만으로는 부족해서(§0 참고), 순위 질문일 때는 카테고리 자체를
  `history_leader`로 직접 지정하는 방식으로 설계를 확장했다.

## §0. 배경 — 왜 문제였는가

`/qna`에 "2025 홈런왕 누구야"/"작년 홈런 1위 누구야"/"2023 홈런 1위 누구야"를
물으면 전부 근거 불충분으로 답변을 보류했다. 정답은 이미 pgvector DB에
있었다(EC2 실측: `history-leader-hitter-hr-2025-45` = "KBO 역대 2025년 타자
홈런 1위: 디아즈(삼성) - 홈런 50"). 원인은 두 단계로 겹쳐 있었다.

1. **1차 원인 — 카테고리 통째 제외**: `where_for_question()`이 질문에
   "역대"/"통산"/"역사상"이 없으면 `category NOT LIKE 'history%'`를 무조건
   붙여서, `history_leader` 카테고리 전체가 검색 후보에서 아예 빠졌다.
   `history_leader`는 이름과 달리 "역대 통산 기록"이 아니라 **연도별 시즌
   1위 기록**이라(`chunking.py`의 `build_history_leader_chunks()` 참고, 각
   행에 `year` 메타데이터가 있음), 어느 연도를 물어도 후보에 못 들어갔다.
2. **2차 원인 — 발견 순서상 나중에 드러남, 카테고리 간 역경쟁**: 1차 원인만
   고치면(제외 조건을 안 걸면) 될 것 같았지만, `hitter`/`pitcher` 카테고리는
   해당 연도 선수 전원이 개별 청크로 있어(연도당 수백 명) "2023 홈런 1위
   누구야" 같은 질문이 이 개별 선수 청크들과도 임베딩상 충분히 가깝다.
   `history_leader`는 스탯 종목당 딱 1개 청크뿐이라, 순수 벡터 거리 경쟁에서
   수백 개짜리 카테고리에 밀려 top-k 밖으로 나간다. `_HISTORY_KEYWORDS`
   필터를 애초에 만든 이유(파일 상단 주석 — 역대 기록이 1,000개 넘어 현재
   시즌 랭킹을 밀어냄)와 정확히 반대 방향의 문제가 여기서도 벌어진 것이다.

## 구조 — 무엇이 바뀌었는지

```
ai/kbo-chatbot/retriever.py
  └─ _CURRENT_YEAR            신규 상수 (2026, 하드코딩)
  └─ _RELATIVE_YEAR_OFFSETS   신규 - ("재작년", -2), ("작년", -1)
  └─ _LEADER_KEYWORDS         신규 - ("1위", "1등", "왕")
  └─ _resolve_relative_year() 신규 - "작년"/"재작년" -> 실제 연도
  └─ _resolve_year()          신규 - 숫자 연도 우선, 없으면 상대 연도로 폴백
  └─ where_for_question()     로직 전면 교체 (아래 §1)
```

## §1. `where_for_question()` — 최종 로직

```python
def where_for_question(question: str) -> str | None:
    if any(kw in question for kw in _HISTORY_KEYWORDS):
        return None
    year, is_explicit_year = _resolve_year(question)
    if year is None:
        return "category NOT LIKE 'history%' AND year = 2026"
    if any(kw in question for kw in _LEADER_KEYWORDS):
        return f"category = 'history_leader' AND year = {year}"
    if is_explicit_year:
        return None
    return f"year = {year}"
```

| 질문 예시 | 반환값 | 왜 |
|---|---|---|
| "역대 홈런왕 누구야" | `None` | `_HISTORY_KEYWORDS` 매칭 - 전체 검색 |
| "2025/작년/재작년 홈런왕", "2023 홈런 1위" | `category = 'history_leader' AND year = N` | 연도+순위 키워드 - 카테고리 직접 지정으로 경쟁 자체를 없앰 |
| "2023년 오스틴 타율이 뭐야" | `None` | 숫자 연도만 있고 순위 질문 아님 - 그 선수 청크 자체가 유일한 타겟이라 제외 불필요 |
| "작년 오스틴 타율 어때" | `year = 2025` | 상대 연도만 - 텍스트에 "작년"이라는 글자가 없어 distance만으로는 연도가 안 잡히므로 명시적 필터 필요 |
| "이번 시즌/올해 홈런 1위 누구야" | `category NOT LIKE 'history%' AND year = 2026` | 연도 정보 없음 - 기존 동작 그대로(현재 시즌 랭킹 우선) |

**"재작년"을 "작년"보다 먼저 검사하는 이유**: "재작년"이 "작년"의 부분
문자열이라(`in` 연산자로 substring 매칭), 순서를 반대로 하면 "재작년"
질문도 "작년"(오프셋 -1)으로 잘못 잡힌다.

**기준 연도를 2026으로 하드코딩한 이유**: 사용자 확정("무조건 기준은
2026") — 파일에 이미 있던 `_YEAR_PATTERN` 기본값(연도 미지정 시 2026 강제)과
같은 기준을 쓴다. 동적으로 오늘 날짜에서 연도를 구하지 않는다.

## 검증 결과

- **로직 단위 검증(함수 직접 호출)** — 완료, 전부 의도대로 통과:
  ```
  2025 홈런왕 누구야        -> category = 'history_leader' AND year = 2025
  작년 홈런왕 누구야         -> category = 'history_leader' AND year = 2025
  재작년 홈런왕 누구야        -> category = 'history_leader' AND year = 2024
  2023 홈런 1위 누구야       -> category = 'history_leader' AND year = 2023
  2023년 오스틴 타율이 뭐야   -> None
  작년 오스틴 타율 어때       -> year = 2025
  이번 시즌 홈런 1위 누구야   -> category NOT LIKE 'history%' AND year = 2026
  올해 홈런왕 누구야         -> category NOT LIKE 'history%' AND year = 2026
  역대 홈런왕 누구야         -> None
  ```
- **로컬 pgvector 실측은 불가능했다**: pgvector 전환 이후 `history%` 계열
  데이터를 EC2에만 적재하고 있어서(사용자 확인), 로컬 DB(`kbo_stats`,
  21,372행)에는 `history_leader`/`history_top10`/`history_team_record`
  행이 0개다. `hitter`(8,486) · `pitcher`(5,975) 등만 있다. 따라서 실제
  검색 결과(정답 청크가 top-k에 들어오는지)는 로컬에서 end-to-end로 확인할
  수 없었다.
- **`ruff`/`pytest` 대상 아님**: `ai/kbo-chatbot`은 `pyproject.toml`·lint
  설정이 없는 독립 프로토타입(`requirements.txt` 기반)이라 이번 변경에
  적용할 lint·테스트 도구가 없다(기존 컨벤션과 무관하게 원래부터 없음).

## 아직 안 끝난 것 / 남은 위험

- **EC2 실측을 아직 하지 않았다** — 사용자가 직접 EC2에 접속해 "2023/2024/
  2025/작년 홈런왕" 질문으로 `/qna` 또는 `retriever.retrieve()`를 호출해
  `history_leader`의 정답 청크가 실제로 top-k에 들어오는지, `/qna` 최종
  응답이 올바르게 나오는지 확인이 필요하다. 로직 자체는 카테고리를 직접
  지정하므로(벡터 거리 경쟁 자체가 없음) 실패할 이유가 구조적으로는 없지만,
  실측 전까지는 확정이 아니다.
- `_LEADER_KEYWORDS`는 "1위"/"1등"/"왕" 세 개로 한정했다 — "톱"/"최다" 등
  다른 순위 표현은 아직 안 잡힌다. 필요해지면 추가한다(과설계 방지 차원에서
  지금 확인된 표현으로만 한정).
- `history_top10`/`history_team_record` 카테고리는 이번 수정의 직접 대상이
  아니다 — `history_top10`은 `year=0`(전체 기간 집계)이라 연도 지정 질문과는
  애초에 결이 다르고, `history_team_record`는 이번 버그 리포트에 나온
  케이스가 아니라 손대지 않았다.
