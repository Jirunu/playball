# S15P21A503-422 — /api/pregame 팀 정식명 인식 (계획서)

| 항목 | 내용 |
|---|---|
| 티켓 | [S15P21A503-422](https://ssafy.atlassian.net/browse/S15P21A503-422) |
| 제목 | [AI] /api/pregame이 팀 정식명(전체 이름)도 인식하도록 정규화 추가 |
| 브랜치 | `fix/S15P21A503-422-pregame-team-name-normalize` |
| 담당 | 박진우 |
| 상위 에픽 | 없음 (S15P21A503-403/404/416과 동일하게 독립 Task) |
| 완료 기준 | `/api/pregame`이 `team_a`/`team_b`로 축약명("두산")·정식 전체명("두산 베어스")·KBO 레거시 코드("OB") 세 형태 모두 동일하게 동작한다. |

## 왜 이 작업이 필요한가

BE와의 연동 준비 중 확인된 사실: `be/prisma/schema.prisma`의 `BettingOption.label`은
정식 전체 팀명("두산 베어스") 형태로 저장된다(스키마 주석 예시:
`["두산 베어스","LG 트윈스"]`). 반면 `/api/pregame`은 `ai/dataset/kbo_2026_teamrank.json`
기준 축약명("두산")만 키로 인식해서, BE가 `BettingOption.label`을 그대로 넘기면
`_team_rank_info()`에서 404가 난다.

BE 쪽에 별도 변환 표를 만드는 대안도 있지만, 팀 이름 데이터가 BE/AI 양쪽에 중복되면
팀 추가·개명 시 한쪽만 갱신되어 어긋날 위험이 있다. AI가 이미 팀 데이터의 단일 소스
(`kbo_2026_teamrank.json`, `ai/kbo-scraper/boxscore_service.py`의 `TEAM_INFO`)를 갖고
있으므로, `/api/pregame` 쪽에서 정식명도 인식하게 정규화하면 BE는 `BettingOption.label`을
가공 없이 그대로 넘기기만 하면 된다.

## 현재 상태

- `ai/server/src/kbo_ai_server/routers/pregame.py`의 `get_pregame_brief()`가 `team_a`/
  `team_b`를 그대로 `_team_rank_info()`, `_team_news()`, `_recent_form()`,
  `_head_to_head_line()`에 전달한다 — 전부 축약명 기준으로 동작.
- 정식명 목록은 `ai/kbo-scraper/boxscore_service.py`의 `TEAM_INFO`(축약명 → `fullName`/
  `kboCode`)에 이미 있다. `pregame.py`는 이 모듈을 참조하지 않는다(별도 서비스,
  `kbo-scraper`는 다른 배포 컨테이너).

## 무엇을 할 것인가

- `ai/server/src/kbo_ai_server/routers/pregame.py`에 `TEAM_INFO`와 동일한 10개 팀 데이터
  (축약명 → `fullName`/`kboCode`)를 정의하고, 정식 전체명·KBO 코드 → 축약명 역방향
  조회를 더한 `_normalize_team_name(name: str) -> str`을 추가한다.
  - 입력이 이미 축약명이면 그대로 반환.
  - 입력이 정식 전체명이거나 KBO 레거시 코드("OB", "SS", "LT", "HH", "HT", "WO", "SK" —
    LG/NC/KT는 코드와 축약명이 같아 자기 자신으로 매핑됨)면 대응하는 축약명으로 변환.
  - 어느 쪽에도 없으면 원래 값 그대로 반환(기존 404 동작 유지 — 존재하지 않는 팀은
    여전히 404).
- `get_pregame_brief()` 맨 앞에서 `team_a`/`team_b`에 이 정규화를 한 번 적용하고, 그
  뒤로는 기존 코드가 그대로 축약명을 쓴다(다른 함수는 수정 안 함).

## 검증

1. `_normalize_team_name`에 축약명/정식명/KBO 코드/미상 팀명 4가지 케이스를 단위
   테스트로 추가한다.
2. 기존 `test_pregame_router.py`의 404/조립 테스트가 그대로 통과하는지 확인한다(회귀 없음).
3. `GET /api/pregame?team_a=두산 베어스&team_b=LG`처럼 정식명으로 호출해도 축약명과
   동일한 200 응답이 나오는 케이스를 새 테스트로 추가한다.

## 하지 않을 것

- `kbo-scraper`의 `TEAM_INFO`를 공용 모듈로 추출하는 리팩터링은 하지 않는다 — 두
  서비스가 별도 배포 컨테이너라 지금 당장 공유 모듈화는 범위 밖. 데이터 중복(10개 팀,
  드물게 바뀜)은 감수한다.
- BE 쪽 코드는 건드리지 않는다 — 이 티켓은 AI 쪽 정규화만 추가한다.
- `/summary`(summary_service.py)는 이번 티켓과 무관하다 — 건드리지 않는다.

## 열린 질문

없음.
