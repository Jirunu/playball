# S15P21A503-573 — 연도 지정 질문에서 history 카테고리 통째 제외 문제 수정 (계획서)

| 항목 | 내용 |
|---|---|
| 티켓 | [S15P21A503-573](https://ssafy.atlassian.net/browse/S15P21A503-573) |
| 제목 | [AI] 연도 지정 질문에서 history 카테고리가 통째로 제외돼 과거 시즌 1위 기록을 못 찾는 문제 수정 |
| 브랜치 | `bugfix/S15P21A503-573-rag-history-year-filter` |
| 담당 | 박진우 |
| 상위 에픽 | 없음 (독립 Task, S15P21A503-544와 같은 성격) |
| 완료 기준 | 질문에 4자리 연도가 있으면 `history%` 카테고리를 검색에서 제외하지 않는다. "2023/2024/2025 홈런왕/1위" 질문에 실제로 정답이 나오는지 확인한다. |

## 왜 이 작업이 필요한가

"2025 홈런왕 누구야", "작년(2024) 홈런 1위 누구야", "2023 홈런 1위 누구야" 모두
`/qna`가 근거 불충분으로 답변을 보류했다. 원인은 `ai/kbo-chatbot/retriever.py`의
`where_for_question()`에 있다:

```python
def where_for_question(question: str) -> str | None:
    if any(kw in question for kw in _HISTORY_KEYWORDS):   # "역대"/"통산"/"역사상"
        return None
    conditions = ["category NOT LIKE 'history%'"]           # 무조건 history 전체 제외
    if not _YEAR_PATTERN.search(question):
        conditions.append("year = 2026")
    return " AND ".join(conditions)
```

질문에 "역대"/"통산"/"역사상"이라는 정확한 단어가 없으면 `history%`로 시작하는
카테고리 전체(`history_leader`/`history_top10`/`history_team_record`)가 검색 후보에서
빠진다. 그런데 `history_leader`(`chunking.py:413-438`)는 실제로는 "역대 통산 기록"이
아니라 **연도별 시즌 1위 기록**이다 — `history-leader-hitter-hr-2025-45`,
`-2024-...`, `-2023-...`처럼 연도별로 개별 행이 있고 각 행에 `year` 메타데이터가
붙어 있다. 이 필터 때문에 정답이 DB에 있는데도 어느 연도를 물어봐도 후보에조차
오르지 못한다. EC2 실측(SQL 직접 조회)으로 `history-leader-hitter-hr-2025-45`
행에 "KBO 역대 2025년 타자 홈런 1위: 디아즈(삼성) - 홈런 50"이 존재함을 확인했다.

이 필터 자체는 근거 없이 넣은 게 아니다(주석 참고) — "이번 시즌 타율 1등" 같은
질문에서 현재 시즌 랭킹(`ranking_top5` 등, 소수)이 역대 기록(1,000개 이상)에
임베딩 거리로 밀려나는 걸 막으려던 것. 문제는 이 목적을 "역대/통산/역사상 키워드
유무"로만 판단해서, "특정 과거 연도를 명시한 질문"까지 같이 막아버린 것이다.

## 현재 상태

- `where_for_question()`은 `_HISTORY_KEYWORDS`가 없으면 무조건
  `category NOT LIKE 'history%'`를 붙인다.
- `_YEAR_PATTERN`(4자리 연도 감지)은 현재 "연도가 없을 때만 `year = 2026`을
  강제"하는 데만 쓰이고, history 제외 여부에는 영향을 주지 않는다.

## 무엇을 할 것인가 (구현 중 범위가 넓어짐 — 아래 "왜 계획이 바뀌었는가" 참고)

1. **숫자 연도 처리**: 질문에 4자리 연도(`_YEAR_PATTERN`)가 있으면 `history%`
   제외 조건을 걸지 않는다.
2. **상대 연도 처리(추가)**: "작년"/"재작년"처럼 숫자가 없는 상대 연도 표현도
   실제 연도로 변환한다. 기준 연도는 하드코딩된 `2026`("무조건 기준은 2026" —
   사용자 확정)이고, "작년"=2025, "재작년"=2024로 계산한다. "재작년"이 "작년"의
   부분 문자열이라 "재작년"부터 먼저 검사한다.
3. **리더 질문 전용 카테고리 필터(추가, 핵심)**: 질문에 연도(숫자든 상대
   표현이든)가 있고 "1위"/"1등"/"왕" 같은 순위 키워드가 같이 있으면,
   `category = 'history_leader' AND year = {연도}`로 카테고리 자체를 직접
   좁힌다. 그냥 history 제외만 풀면 안 되는 이유는 "왜 계획이 바뀌었는가" 참고.
4. 최종 `where_for_question()`:

   ```python
   _LEADER_KEYWORDS = ("1위", "1등", "왕")
   _RELATIVE_YEAR_OFFSETS = (("재작년", -2), ("작년", -1))
   _CURRENT_YEAR = 2026

   def where_for_question(question: str) -> str | None:
       if any(kw in question for kw in _HISTORY_KEYWORDS):
           return None
       year, is_explicit_year = _resolve_year(question)  # 숫자 우선, 없으면 상대 연도
       if year is None:
           return "category NOT LIKE 'history%' AND year = 2026"
       if any(kw in question for kw in _LEADER_KEYWORDS):
           return f"category = 'history_leader' AND year = {year}"
       if is_explicit_year:
           return None
       return f"year = {year}"
   ```

   - 연도 없음(예: "이번 시즌 홈런 1위") → 기존과 동일 (history 제외 +
     year=2026 강제, 현재 시즌 랭킹 우선).
   - 연도 + 순위 키워드(예: "2023/작년 홈런왕", "2025 홈런 1위") →
     `history_leader` 카테고리로 직접 좁힘.
   - 숫자 연도만, 순위 키워드 없음(예: "2023년 오스틴 타율") → 제외 조건 없음
     (기존 동작, 그 선수 청크 자체가 유일한 타겟이라 경쟁 상대 없음).
   - 상대 연도만, 순위 키워드 없음(예: "작년 오스틴 타율") → `year = {연도}`로
     범위만 좁힘 (텍스트에 "작년"이라는 글자가 없어 distance만으로는 연도가
     안 잡히므로 명시적 필터가 필요).

## 왜 계획이 바뀌었는가 — 구현 중 발견한 것

원래 계획(위 1번, "제외 조건만 풀면 된다")을 로컬 pgvector로 실측했더니
`history_leader`가 여전히 top-20에도 안 걸렸다. 원인은 필터가 아니라 **역방향
경쟁**이었다: `hitter`/`pitcher` 카테고리는 그 해 선수 전원(연도당 수백 명)이
개별 청크로 있는데, "2023 홈런 1위 누구야" 같은 질문은 임베딩상 그 선수들
개별 스탯 청크와도 충분히 가까워서, `history_leader`(스탯 종목당 딱 1개 청크)가
순수 벡터 거리 경쟁에서 밀려난다. `_HISTORY_KEYWORDS` 필터를 원래 만든 이유
(역대 기록이 너무 많아서 현재 시즌 랭킹을 밀어냄, 파일 상단 주석 참고)와
정확히 반대 방향의 문제가 여기서도 똑같이 벌어진 것이다. 그래서 "제외 조건을
안 건다"만으로는 부족하고, **연도+순위 키워드 조합일 때는 아예 카테고리를
`history_leader`로 직접 지정**해서 경쟁 자체를 없애는 쪽으로 설계를 바꿨다.

(참고: 이 발견은 로컬 pgvector 실측 결과였는데, 로컬 DB에는애초에 `history%`
계열 데이터가 전혀 없다는 게 나중에 밝혀졌다 — pgvector 전환 후 데이터는 EC2
에만 적재하고 있다(사용자 확인). 그래서 "경쟁에서 밀린다"는 진단 자체는 로컬
데이터 부재로 직접 검증된 게 아니라, hitter/pitcher 청크 수 vs history_leader
청크 수의 구조적 비대칭에 근거한 추론이다 — 카테고리를 직접 지정하는 이번
설계는 이 비대칭과 무관하게 항상 안전하므로 그대로 채택한다.)

## 검증

1. 로컬 단위 테스트(함수 직접 호출): `where_for_question()`이 아래 표대로
   반환하는지 확인 — 완료.
   - "2025/작년/재작년 홈런왕", "2023 홈런 1위" → `category = 'history_leader'
     AND year = N`
   - "2023년 오스틴 타율" → `None`
   - "작년 오스틴 타율" → `year = 2025`
   - "이번 시즌/올해 홈런 1위" → `category NOT LIKE 'history%' AND year = 2026`
   - "역대 홈런왕" → `None`
2. **EC2 실측은 범위에서 뺀다** — 사용자가 직접 EC2에 접속해 확인하기로 함
   (Claude는 EC2에 접속하지 않는다). 로컬 pgvector에는 `history%` 데이터가
   없어 로컬에서는 end-to-end 검색 결과 검증이 불가능하다.

## 하지 않을 것

- `history_top10`/`history_team_record` 카테고리의 자체 텍스트·메타데이터
  구조는 바꾸지 않는다.
- `_HISTORY_KEYWORDS`/`_LEADER_KEYWORDS` 목록을 필요 이상으로 확장하지 않는다
  (지금 확인된 표현으로 한정).
- Claude가 EC2에 직접 접속해 검증하지 않는다(사용자 요청) — EC2 실측은
  사용자가 직접 진행한다.
- 배포 자동화(`A503-ai-ci`/`A503-ai-cd` 신뢰성 문제)는 건드리지 않는다.

## 열린 질문

없음 (로컬 SSH 설정의 EC2 호스트명 오타 의심 건은 이번 티켓과 무관해서 보고만
하고 넘어감 — 사용자가 직접 확인하기로 함).
