# S15P21A503-595 — 사전 요약에 최근 라인업 · 키플레이어 정보 추가 (결과)

- **티켓**: [S15P21A503-595](https://ssafy.atlassian.net/browse/S15P21A503-595)
- **브랜치**: `feature/S15P21A503-595-pregame-lineup-keyplayer`
- **계획 문서**: [plan/ai/S15P21A503-595-pregame-lineup-keyplayer.md](../../plan/ai/S15P21A503-595-pregame-lineup-keyplayer.md)
- **결과**: `/api/pregame` 응답에 KBO 게임센터 "프리뷰" 탭의 5개 API 전부를
  반영했다 — `recent_lineup_a/b`(최근 라인업), `key_players_a/b`(타자
  승리기여·타율·OPS 상위 3명), `team_record_a/b`(팀 전력비교: 시즌 성적·
  최근5경기·평균자책점·타율·평균득점·평균실점), `starter_analysis_a/b`(선발
  투수 시즌 기록 + 구종별 구사비율·평균구속). 전부 박스스코어와 같은 방식
  (Playwright 네트워크 가로채기)으로 크롤링한다.

## 구조 — 무엇이 바뀌었는지

```
ai/kbo-scraper/
  pregame_preview_service.py       신규 - 라인업/키플레이어 크롤링·파싱
  schedule_server.py
    └─ GET /pregame-preview        신규 엔드포인트
  docs/pregame-preview-data-source.md   신규 - API 조사 결과 정리(box-score-data-source.md와 같은 형식)

ai/server/src/kbo_ai_server/
  models/pregame.py
    └─ LineupEntry, KeyPlayer                신규 모델
    └─ TeamRecord, PitcherRecord,
       PitchKind, StarterAnalysis            신규 모델(팀 전력비교·선발투수 전력분석)
    └─ PregameBriefResponse                  8개 필드 추가(위 4쌍)
  routers/pregame.py
    └─ _find_todays_game()         신규 - 기존 _fetch_starters()에서 "오늘 경기 찾기" 로직을 뽑아냄(공유)
    └─ _parse_team_record()/_parse_starter_analysis()   신규 - kbo-scraper camelCase -> Pydantic snake_case 매핑
    └─ PregamePreview(NamedTuple)  신규 - _fetch_pregame_preview()의 8개 반환값을 이름으로 접근하게 함
    └─ _fetch_pregame_preview()    신규 - kbo-scraper의 /pregame-preview 호출 + 홈/원정 재매핑
    └─ get_pregame_brief()         위 8개 필드를 응답에 포함

ai/server/tests/test_pregame_router.py   신규 테스트 3개 + 기존 통합 테스트에 폴백 mock 추가
ai/server/static/pregame.html            팀 전력비교 행 · 라인업 표 · 키플레이어 목록 · 선발투수 전력분석 렌더링 추가
```

## 왜 범위가 5개 API로 늘었는가

원래 계획은 "라인업 분석"·"키플레이어" 두 개만 다루고, 조사 중 우연히 발견한
나머지 세 API(`GetTeamRecord`/`GetPitcherRecordAnalysis`/`GetPitKindAnalysis`)는
메모리에 백로그로만 남겨둘 예정이었다. 그런데 이 백로그를 BE에 전달할 API
요청 문서·티켓([S15P21A503-597])을 만드는 과정에서 "구현도 안 해놓고 왜
티켓부터 만드냐"는 지적을 받아, 이번 티켓 안에서 5개 전부 구현하는 것으로
범위를 넓혔다. 조사(§1 데이터 소스 문서)는 이미 5개 다 끝나 있었어서
(브라우저로 "프리뷰" 탭을 열면 서브탭 전환 한 번마다 여러 API가 같이
호출됨) 실제 구현·파싱 코드 작성만 추가로 필요했다.

## 그다음 코드 — 왜 이렇게 했는가

**"프리뷰" 탭은 박스스코어와 달리 자동 호출되지 않는다**: URL 쿼리
(`section=PREVIEW`)만으로는 서브탭 자체가 안 뜨고, "프리뷰" 탭을 한 번 더
클릭해야 서브탭들이 나타난다. 그중에서도 기본 선택된 "선발투수 전력분석"만
로드와 동시에 API를 호출하고, "팀 전력비교"/"라인업 분석"은 실제로 클릭해야
그 API가 불린다(실측, 원인은 못 찾음 - `docs/pregame-preview-data-source.md`
§1-2 참고). 그래서 Playwright 스크립트가 탭을 3번(프리뷰 → 팀 전력비교 →
라인업 분석) 클릭한다.

**`GetLineUpAnalysis` 응답 구조가 예상과 달랐다**: 처음엔 JS 콘솔로
`Object.keys()`를 찍어봤을 때 `["0","1","2","3","4"]`가 나와서 "5개짜리
객체"로 착각했는데, Python `response.json()`으로 받아보니 실제로는 **배열**
이었고(JS는 배열도 객체처럼 bracket 접근이 되니 착각하기 쉬움), 게다가 각
원소가 다시 1개짜리 배열로 한 번 더 감싸여 있었다(`obj[0][0]`이 실제 값).
`obj[1][0]`/`obj[2][0]`(팀 메타)도 마찬가지로 한 번 더 감싸여 있다는 걸
처음엔 놓쳐서 `AttributeError: 'list' object has no attribute 'get'`가
두 번 났다 - 실제로 스크립트를 돌려보면서 하나씩 구조를 확인해 고쳤다.

**키플레이어 셀 파싱을 `<br>` 줄바꿈 기준에서 `class` 속성 기준으로 바꾼
이유**: 처음엔 `<br>`로 셀 HTML을 줄 단위로 쪼개서 첫 줄=선수명, 둘째
줄=수치로 가정했는데, 실제 HTML을 까보니 **1위 카드와 2/3위 카드의 마크업
구조 자체가 다르다** - 1위는 `<span class='rate'>` 안에 `<span
class='date'>`가 중첩되어 있고, 2/3위는 `rate`와 `date`가 형제로 나열된다.
`<br>` 개수가 카드마다 달라서 줄 단위 가정이 깨졌다(실측: "전민재+41.0%
(07월19일)4타수 2득점2안타 3타점"처럼 값이 다 붙어서 나오는 버그가 재현됨).
`class='name'>`/`class='rate'>`/`class='date'>`/`class='record'>...</div>`를
각각 독립된 정규식으로 찾는 방식으로 바꾸니 중첩 여부와 무관하게 두 마크업
모두에서 정확히 파싱됐다.

**`_fetch_starters()`에서 `_find_todays_game()`을 뽑아낸 이유**: 새 기능도
"오늘 team_a·team_b가 맞붙는 경기"를 Naver 스포츠에서 찾아야 하는데, 이
로직을 복제하면 나중에 한쪽만 고쳐질 위험이 있다. 기존 함수의 동작(실패 시
조용히 `None` 폴백)은 그대로 유지한 채 "경기 찾기"만 분리했다.

**`/pregame-preview`가 오늘 날짜만 조회하는 이유**: 사용자 확인 - 사전 요약은
항상 "오늘 경기"를 대상으로 하므로, `_fetch_pregame_preview()`가 임의의 날짜를
받지 않고 매번 KST 기준 오늘 날짜를 계산해서 쓴다(`_fetch_starters()`와 동일한
방식). `ai/kbo-scraper`의 `/pregame-preview` 엔드포인트 자체는 범용적으로
`game_date`를 파라미터로 받지만(박스스코어 엔드포인트와 일관된 인터페이스),
`ai/server` 쪽 호출부가 항상 오늘 날짜만 넘긴다.

**`GetTeamRecord`/`GetPitcherRecordAnalysis`는 `T_ID` 대조 없이 행 순서(0=원정,
1=홈)를 그대로 믿는 이유**: `GetLineUpAnalysis`는 팀 순서가 뒤바뀔 수 있어
`T_ID`로 원정/홈을 확정해야 했지만, 이 두 API는 응답 자체가 이미 팀 카드
HTML(`GetTeamRecord`) 또는 선수 카드(`GetPitcherRecordAnalysis`)를 포함하고
있어 `GetTeamKeyPlayer`와 같은 패턴(행 순서 신뢰)이 그대로 통했다 - 실측
1경기로 검증(순서가 항상 원정·홈과 일치).

**`_fetch_pregame_preview()`가 4-튜플 대신 `PregamePreview`(NamedTuple)를
반환하도록 바꾼 이유**: 필드가 4개(라인업·키플레이어)에서 8개(팀 전력비교·
선발투수 전력분석 추가)로 늘면서 위치 기반 튜플 언패킹(`a, b, c, d, e, f, g, h
= ...`)이 순서를 착각하기 쉬워졌다. `preview.team_record_a`처럼 이름으로
접근하게 해서 실수를 줄였다 - 새 추상화 계층을 만든 게 아니라 기존
`tuple`을 `typing.NamedTuple`로만 바꾼 것이라 무겁지 않다.

**kbo-scraper의 camelCase 필드명을 `ai/server`에서 별도 매핑 함수로 변환한
이유**: `LineupEntry`/`KeyPlayer`는 필드명이 이미 겹쳐서(`order`/`player`
등) `Model(**dict)`로 바로 생성했지만, `TeamRecord`(`seasonRecord` →
`season_record` 등)와 `PitcherRecord`(`avgInnings` → `avg_innings`)는
camelCase/snake_case가 달라 그대로 언패킹할 수 없다. 제네릭한
camel-to-snake 변환 유틸을 새로 만들지 않고, 필드 6~9개짜리 매핑 함수
2개(`_parse_team_record`/`_parse_starter_analysis`)를 명시적으로 썼다 -
기존 `_team_rank_info()` 등도 같은 방식으로 필드를 하나씩 나열한다.

## 검증 결과

- **`ai/server`**: `uv run pytest -q` — **83 passed, 1 known-flaky**
  (`test_summary_endpoint_returns_expected_schema`, 실제 GMS 호출 테스트,
  이번 변경과 무관). `test_pregame_router.py`에 신규 테스트 3개 추가
  (홈/원정 재매핑 - 라인업·키플레이어·팀 전력비교·선발투수 전력분석 8개
  필드 전부 검증, 경기 없음 폴백, kbo-scraper 실패 폴백) + 기존 통합
  테스트 4개에 `_fetch_pregame_preview` mock 추가(실제 네트워크 의존 제거).
- `uv run ruff check .` — **All checks passed!**
- **실제 호출 검증(2026-09-15 롯데 vs 삼성, 실제 KBO 데이터, 5개 API 전부)**:
  - `ai/kbo-scraper`의 `GET /pregame-preview` 직접 호출 → 라인업 9명 x 2팀,
    키플레이어 9행 x 2팀, 팀 전력비교 2팀, 선발투수 전력분석(투수 기록 +
    구종 4개씩) 2명 전부 KBO 사이트 화면과 정확히 일치하는 값 확인.
  - `ai/server`의 `GET /api/pregame?team_a=롯데&team_b=삼성` 전체 파이프라인
    호출 → 8개 필드 전부 정확히 롯데/삼성 자신의 데이터로 나옴(팀 순서를
    뒤집어도 올바르게 재매핑되는지는 `_fetch_pregame_preview` 단위 테스트로
    검증).
  - **`pregame.html` 실제 브라우저 렌더링 확인 완료**: 임시 포트(8021/8001)에
    두 서비스를 띄우고 Chrome으로 직접 열어 팀 전력비교 행, 라인업 표
    (양 팀 9명), 키플레이어 목록(3카테고리 x 3명 x 2팀), 선발투수 전력분석
    (투수 기록 + 구종 테이블) 전부 실제 데이터로 정상 렌더링됨을 스크린샷으로
    확인 - `undefined`/`NaN`/깨진 값 없음.

## 아직 안 끝난 것 / 남은 위험

- 선수·투수 카드 HTML 마크업(`class` 이름)이 KBO 사이트 개편으로 바뀌면
  파싱이 조용히 깨질 수 있다(파싱 실패 시 해당 항목만 빠지고 에러는 안 남)
  - 박스스코어와 같은 종류의 기존 리스크.
- "프리뷰" 탭이 URL만으로 안 뜨는 원인은 조사하지 않고 클릭으로 우회만
  했다(`docs/pregame-preview-data-source.md` §3 참고).
- `GetTeamRecord`/`GetPitcherRecordAnalysis`의 원정/홈 판별을 `T_ID` 대조
  없이 행 순서만으로 신뢰하는 것은 1경기 실측 기준이다 - 표본이 더 필요하면
  `GetLineUpAnalysis`처럼 `T_ID` 대조 방식으로 강화할 수 있다.
- 오늘 경기의 확정 공식 선발 라인업(스포츠투아이 유료 데이터)은 계획대로
  범위 밖으로 남아 있다 - "최근 라인업"(발표 전 추정치)과는 별개.
