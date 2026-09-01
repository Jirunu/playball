# 박스스코어 데이터 소스 정리

박스스코어가 실제로 데이터를 어디서, 어떻게 가져오는지와 그 방식의 문제점을 정리한 문서.
"AI 경기 내용 요약" 기능(이닝별 텍스트를 LLM에 넘겨 요약)의 데이터 소스 조사 결과이기도 하다.

> 원래 Kotlin `BoxScoreScraper.kt`(`GET /api/game-schedule/{gameKey}/boxscore`)로 구현했었으나,
> 이후 Kotlin 앱을 삭제하고 `boxscore_service.py`(Playwright 기반, `GET /boxscore` on
> `schedule_server.py`)로 포팅했다. 아래 내용(gameId 변환 규칙, 네트워크 가로채기 방식,
> arrHitter/arrPitcher 팀 구분 로직)은 그대로 유효하다 - 코드만 Kotlin → Python으로 옮겨졌다.

## 1. 어떻게 가져오는가

### 1-1. gameKey → KBO 내부 gameId 변환

kbo-scraper 내부 `gameKey`(예: `20260801-HANWHA-KT-1`)는 KBO 사이트가 실제로 쓰는
`gameId`(예: `20260801HHKT0`)와 형식이 다르다. 다음과 같이 변환한다.

```
gameId = 날짜(yyyyMMdd) + 원정팀 KBO코드 + 홈팀 KBO코드 + (경기키 끝자리 - 1)
```

KBO코드는 현재 구단명이 아니라 레거시 구단명 기반 2글자 코드다 (`Team.kt`의 `kboCode`).

| 팀 | KBO코드 | 비고 |
|---|---|---|
| 두산 | OB | 구 OB 베어스 |
| 삼성 | SS | 확인됨 |
| 롯데 | LT | 확인됨 |
| 한화 | HH | 확인됨 |
| LG | LG | 확인됨 |
| KIA | HT | 확인됨 (구 해태 타이거즈 코드), `20260818HTHH0` 등으로 검증 |
| 키움 | WO | 확인됨, 구 우리 히어로즈 코드 |
| NC | NC | 확인됨 |
| KT | KT | 확인됨 |
| SSG | SK | 확인됨, 구 SK 와이번스 코드 |

### 1-2. Playwright로 렌더링하며 네트워크 응답 가로채기

```
Browser.scrapeBoxScore(gameCenterBaseUrl, gameDate, kboGameId, gameKey)
  1. 새 Page 생성
  2. page.onResponse 리스너 등록 (navigate 전에 반드시 먼저 등록해야 함)
  3. page.navigate("{gameCenterBaseUrl}?gameDate={yyyyMMdd}&gameId={kboGameId}&section=REVIEW")
  4. 페이지 자체 스크립트가 동기(async:false) AJAX로 호출하는 아래 두 응답을 가로챔
     - GetScoreBoardScroll → 경기 메타 정보(구장, 관중, 시작/종료 시각, 최종 스코어 등)
     - GetBoxScoreScroll   → 결승타/홈런/2루타/실책/병살타/심판 텍스트
  5. 두 JSON을 파싱해 BoxScoreResponse로 조합
```

### 1-3. 왜 curl/직접 API 호출이 아니라 브라우저 렌더링이어야 하는가

두 엔드포인트(`/ws/Schedule.asmx/GetScoreBoardScroll`, `/ws/Schedule.asmx/GetBoxScoreScroll`)를
curl로 직접 두드리면 세션 쿠키를 정상적으로 실어 보내도 `401`이 난다(ASP.NET 봇 감지로 추정).
실제 브라우저가 페이지를 렌더링하면서 페이지 자신의 스크립트가 호출할 때만 정상 응답한다 —
그래서 Playwright로 페이지를 띄우고 그 안에서 발생하는 요청을 "엿듣는" 방식을 쓴다. 기존
일정 수집(`CollectGameScheduleService`)도 같은 이유로 Playwright를 쓰고 있었다.

## 2. 실제 응답 형식

### 2-1. KBO가 실제로 주는 원본 JSON (요약, 8/1 한화 vs KT 경기 예시)

`GetScoreBoardScroll`:
```json
{
  "G_ID": "20260801HHKT0",
  "G_DT": "2026-08-01",
  "HOME_NM": "KT", "AWAY_NM": "한화",
  "S_NM": "수원",
  "CROWD_CN": "18,700",
  "T_SCORE_CN": 4, "B_SCORE_CN": 7,
  "START_TM": "18:01", "END_TM": "21:02", "USE_TM": "2:59",
  "table1": "{...이닝별 점수 그리드 JSON 문자열...}",
  "table2": "{...상세 스코어보드 JSON 문자열...}"
}
```

`GetBoxScoreScroll`의 `tableEtc` 필드(문자열로 이중 인코딩된 JSON)를 파싱하면:
```json
{
  "rows": [
    { "row": [
      { "Text": "결승타", "Class": null, "TypeObj": "th" },
      { "Text": "김상수(3회 1사 만루서 우전 안타)", "Class": null, "TypeObj": null }
    ]},
    { "row": [
      { "Text": "홈런", "TypeObj": "th" },
      { "Text": "허인서15호(4회2점 배제성) 노시환22호(4회1점 배제성)" }
    ]}
    // ... 2루타, 실책, 병살타, 심판도 같은 구조
  ]
}
```
각 셀에 `Class`/`Scope`/`RowSpan`/`ColSpan`/`Width`/`TypeObj` 등 렌더링용 필드가 더 있는데,
지금 파싱 로직은 `Text`만 쓰고 나머지는 무시한다.

### 2-2. `GetBoxScoreScroll`의 `arrHitter`/`arrPitcher` — 팀별 타순표 (팀 구분의 열쇠)

`tableEtc`(결승타·홈런 등)는 양 팀 선수를 구분 없이 한 줄로 섞어 주지만, 같은 응답의
`arrHitter`/`arrPitcher` 필드는 원정/홈 순서로 정확히 2개 항목을 담은 배열이고, 각 항목의
`table1`이 그 팀의 타순표(타순·포지션·선수명 3칸 반복)다. 순서(원정 먼저, 홈 나중)는
`HOME_NM`/`AWAY_NM` 등 이 응답의 다른 관례와 동일하고, 실제 선수 소속으로도 교차 검증됨
(`20260827-DOOSAN-KT-1`에서 `arrHitter[0]`에 두산 소속 양의지가 들어있음).

`tableEtc`의 각 항목 텍스트에서 선수명(맨 앞 한글 구간)을 뽑아 이 로스터와 대조하면 팀을
역산할 수 있고, "원정팀은 항상 초, 홈팀은 항상 말"이라는 규칙으로 회초/회말도 함께 결정된다
(`BoxScoreScraper.kt`의 `extractRosterNames`/`splitEvents`). 로스터에서 못 찾은 이름은
`team: "확인불가"`로 남긴다 — 잘못 단정하는 것보다 모른다고 하는 게 안전.

### 2-3. kbo-scraper가 최종적으로 내려주는 형식 (`BoxScoreResponse`)

```json
{
  "gameKey": "20260827-DOOSAN-KT-1",
  "stadium": "수원",
  "gameWinningHit": [
    { "team": "KT 위즈", "halfInning": "11회말", "text": "장진혁(11회 무사서 우월 홈런)" }
  ],
  "homeRuns": [
    { "team": "두산 베어스", "halfInning": "8회초", "text": "양의지19호(8회3점 스기모토)" },
    { "team": "KT 위즈", "halfInning": "11회말", "text": "장진혁2호(11회1점 이용찬)" }
  ],
  "triples": [],
  "doubles": [ /* ... */ ],
  "errors": [ /* ... */ ],
  "doublePlays": [ /* ... */ ]
}
```
해당 이벤트가 그 경기에 없었으면(예: 3루타 없음) 빈 배열(`[]`)로 내려간다 — 정상 케이스, 에러
아님.

이닝별 점수 그리드(`table1`/`table2`, `GetScoreBoardScroll` 쪽)는 지금 파싱 대상에서 뺐다 —
LLM 요약에 필요한 핵심 텍스트(결승타·홈런 등)만 우선 가져온 상태이고, 필요해지면 추가로
파싱하면 된다.

## 3. 문제 없는지 판별

| 항목 | 상태 | 설명 |
|---|---|---|
| 비공식 내부 API 의존 | **리스크 있음, 미해결** | `GetScoreBoardScroll`/`GetBoxScoreScroll`은 KBO가 외부 공개용으로 문서화한 API가 아니라, 자기 웹페이지가 쓰는 내부 API를 그대로 가져다 쓰는 것. KBO가 페이지 구조를 바꾸면 예고 없이 깨질 수 있음 |
| 필드 파싱 에러 | **해결됨** | 처음 연동 시 `tableEtc` 안 셀의 `Class` 등 미선언 필드 때문에 `UnrecognizedPropertyException` 500 에러 발생 → `@JsonIgnoreProperties(ignoreUnknown = true)` 추가로 해결 |
| 캐싱 없음 | **알려진 제약** | 매 요청마다 Playwright 브라우저를 새로 띄워 스크래핑함 — 종료된 경기라 데이터가 안 바뀌는데도 캐시가 없어 반복 요청 시 느림(수 초~수십 초). `GameInfoCacheRepository`처럼 캐시 레이어 추가하면 개선 가능하나 아직 안 함 |
| 종료 경기만 허용 | **의도된 제약** | `GameStatus.FINISHED`가 아니면 400 에러. 진행 중/예정 경기는 박스스코어가 없거나 불완전하므로 막아둔 것, 버그 아님 |

10개 구단 KBO코드 전부 실제 gameId 데이터로 교차 검증 완료(`20260818HTHH0`, `20260821HTWO0` 등).

**결론**: 지금 당장 실사용에 큰 지장은 없다(핵심 기능·전체 팀 코드 정상 동작 확인됨). 남은 건 캐싱 추가와, KBO가 내부 API 구조를 바꿀 경우 대비뿐이다.
