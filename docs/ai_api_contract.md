# AI 경기 정보 API 계약 (BE → FE)

> **상태: 구현 전.** 여기 적힌 세 엔드포인트는 아직 서버에 없다.
> 프론트가 목(mock) 어댑터로 화면을 먼저 만들 수 있도록 **계약만 먼저 고정**한 문서다.
> 작성: S15P21A503-515 (2026-09-11) · 구현: `-182` · `-492` · `-496`

---

## 0. 이 문서가 있는 이유

AI가 만든 값이 **어느 필드로 프론트에 닿는지**를 한자리에 적는다.

지금 그걸 알려면 여섯 곳을 읽어야 한다 — AI 응답 모델(`ai/server/.../models/pregame.py`),
BE 포트(`be/src/clients/ai/ai.port.ts`), 계획서 두 개, 프로토타입 타입 정의, Jira 티켓 설명.
그중 둘은 아직 머지되지 않은 계획서다. 프론트에게 "이거 다 읽고 시작하세요" 라고 할 수 없다.

### 이 문서의 수명

**구현되면 Swagger(`/docs`)가 정본이 된다.** 그때 이 문서는 필드 표를 걷어내고
**"왜 이렇게 정했나"** 만 남긴다. 두 곳이 같은 필드 목록을 들고 있으면 반드시 어긋난다.

| | 정본 |
|---|---|
| 구현 전 (지금) | **이 문서** |
| 구현 후 | Swagger. 이 문서는 결정 근거만 |
| 이름 설계 규칙 | [`api_convention.md`](./api_convention.md) §1 |
| 열려 있는 엔드포인트 목록 | [`ARCHITECTURE.md`](./ARCHITECTURE.md) |

---

## 1. 값이 어디서 와서 어디로 가나

```
KBO 공식 사이트 ──→ kbo-scraper:8020 ──→ ai:8000 ──→ BE ──→ FE
                     (일정·순위·박스스코어)   (사전정보·요약)

네이버 스포츠 ─────────────────────────────→ BE ──→ FE   (실시간 중계)
             └───────────────────→ ai:8000            (선발투수)
```

**BE는 `kbo-scraper`에 직접 닿지 못한다** (S15P21A503-485). `ai:8000`이 유일한 진입점이다.

**네이버는 그 규칙의 대상이 아니다.** BE(중계)와 AI(선발투수)가 각자 직접 부른다. 같은
비공식 API를 두 파트가 쓰게 되므로, **중계가 3초 폴링이라 호출량이 압도적으로 크다**는 점을
알고 있어야 한다. BE는 3초 TTL 서버 캐시를 두어 방문자 수와 무관하게 호출량을 고정한다.

### 1-1. 사전 정보는 미리 만들어져 있다 — 요청할 때 만들지 않는다

```
매일 정오  수집 잡(-504)  ──→  ai_contents (type='PRE_INFO', gameId 로 매달림)
                                      ↑
사용자가 화면을 열면  GET .../pregame-brief  가 이 줄을 읽어서 준다
```

`GET /api/pregame` 한 번은 뉴스 API 2회 + LLM 2회 + 스크래퍼 조회 2회 + 네이버 2회다.
**같은 경기의 사전 정보는 모두에게 같으므로 한 번 만들어 공유한다.** 그래서 조회 API는
빠르고, 대신 **아직 안 만들어진 구간**이 존재한다(§2-1의 404).

---

## 2. 엔드포인트

| 메서드 · 경로 | 인증 | 구현 |
|---|---|---|
| `GET /api/v1/betting-events/{id}/pregame-brief` | **로그인** | `-182` |
| `POST /api/v1/betting-events/{id}/ai-questions` | **로그인** | `-182` |
| `GET /api/v1/betting-events/{id}/relay` | **로그인** | `-496` |
| `GET /api/v1/betting-events/{id}/result-summary` | **로그인** | `-492` |
| `GET /api/v1/betting-events/{id}` (기존) 에 `game` 한 칸 추가 | 공개 | `-492` |

### 인증 — 새로 내는 넷은 전부 로그인이다

**경기 상세 화면 자체는 비로그인도 들어온다.** FE 라우트 `eventDetail`에 `AuthRouteGuard`가
없고 `BettingEventsController`도 클래스 단위 `@Public()`이다. 그런데 **AI 영역과 중계만
로그인을 요구한다.** 근거:

| | |
|---|---|
| **AI·중계는 부가 기능이다** | 목록·상세·배당은 서비스의 본체라 공개돼야 유입이 된다. 그 위에 얹은 것까지 공개 범위를 넓힐 이유가 없다 |
| **스크래핑 표면** | 경기당 한 번 캐시된 완성 브리핑이 무인증 GET 하나로 나간다. 비용을 들여 만든 가공물이다 |
| **비용을 제한할 수단이 없다** | `@nestjs/throttler`가 설치돼 있지 않다. 공개로 열면 **제한할 방법이 전혀 없는 채로** 여는 것이 된다 |
| **중계는 3초 폴링이다** | 남용 표면이 가장 크다. 로그인을 걸면 호출이 계정에 귀속되어 끊을 자리가 생긴다 |
| **AI 산출물은 한 규칙으로 묶는다** | 사후 요약만 공개로 두면 같은 영역에 규칙이 둘로 갈린다. **그래서 상세 응답의 필드가 아니라 별도 경로로 뺐다** — 공개인 상세 응답에 얹으면 막을 방법이 없다 |

> 로그인이 스크래핑을 막지는 못한다 — 가입하면 누구나 본다. 실제로 갚는 것은 **호출이 계정에
> 귀속된다**는 점이다. 무인증 경로에는 그 자리가 아예 없다.

> ⚠️ **FE는 네 영역 모두 비로그인 방문자에게 내용 대신 로그인 유도를 보여야 한다.**
> 화면에 이미 같은 패턴이 있다 — `PublicEventDetail.tsx`의 **"로그인하고 베팅하기"**.
> 대상 티켓: `-323`(사전 정보) · `-324`(챗봇) · `-502`(중계) · `-501`(사후 요약).
>
> 🔴 **권고가 아니라 기술적 강제다.** `-517`이 `client.ts`의 `skipUnauthorizedSignal`을 없앤
> 뒤로, 비로그인 상태에서 이 네 경로를 부르면 **401이 그대로 세션 종료로 이어진다** —
> `client.ts` → `notifyUnauthorized(code)` → `AuthProvider`가 `INVALID_CREDENTIALS`만 거르고
> **나머지 코드와 코드 없는 401은 전부 `dropSession()`**. 즉 **부르지 않는 것이 유일한
> 방법이고, 부른 뒤에 화면에서 수습할 자리가 없다.**

**구현은 아무것도 안 하면 된다.** 전역 `JwtAuthGuard`가 기본으로 막으므로 세 라우트에
`@Public()`을 **붙이지 않는다.**

> 🔴 **단, 라우트를 새 컨트롤러 클래스에 둘 때만 참이다.** `BettingEventsController`는
> **클래스 단위 `@Public()`**이고 `Public`은 `SetMetadata(IS_PUBLIC_KEY, true)` 하나뿐이라
> **해제 수단이 없다.** 거기에 라우트를 더하면 `@Public()`을 안 붙였는데도 공개가 된다 —
> `jwt-auth.guard.ts`가 핸들러에 아무것도 없으면 **클래스의 것을 본다.**
>
> `-496`이 이 자리에서 파일을 나눴다. `betting-event-relay.controller.ts`가 별도 클래스인
> 이유가 이것이다. 기존 컨트롤러의 `@Public()`을 메서드로 흩뿌리는 방법도 있었지만, 그러면
> **이미 공개인 세 라우트의 공개 여부를 다시 결정하는 일**이 된다.
>
> **회귀는 e2e에서만 잡힌다** — 유닛 테스트는 가드가 전역에 등록됐는지 모른다
> (`be/test/auth-guard.e2e-spec.ts`).

---

### 2-1. `GET /betting-events/{id}/pregame-brief`

경기 사전 정보. **이미 채워진 값을 읽어 줄 뿐 만들지 않는다.**

```json
{ "success": true, "data": {
  "gameId": "12",
  "generatedAt": "2026-09-11T03:00:00Z",
  "away": {
    "team": "두산",
    "rank": "3", "wins": "8", "losses": "7", "draws": "0",
    "winRate": "0.533", "gamesBehind": "2.0",
    "newsSummary": "두산은 최근 5경기 중 3승을 거두며 상승세다. 오늘 선발투수로는 벤자민이 나설 예정이다.",
    "recentForm": "최근 5경기 3승 2패",
    "headToHead": "8승 0무 4패"
  },
  "home": {
    "team": "키움",
    "rank": "9", "wins": "4", "losses": "11", "draws": "0",
    "winRate": "0.267", "gamesBehind": "6.5",
    "newsSummary": "키움은 최근 5경기에서 1승 4패로 부진하다. 오늘은 박준현 선수가 선발투수로 나선다.",
    "recentForm": "최근 5경기 1승 4패",
    "headToHead": "4승 0무 8패"
  }
}}
```

| 필드 | 타입 | 설명 |
|---|---|---|
| `gameId` | `string` | `kbo_games.id` |
| `generatedAt` | `string` | 이 정보를 만든 시각(ISO UTC). 화면에 **"N시간 전 기준"** 으로 쓴다 |
| `away` · `home` | `object` | **원정 / 홈.** AI는 `team_a`/`team_b`로 주지만 BE 어댑터가 되돌린다 |
| `.team` | `string` | 축약 팀명 (`"두산"`). AI가 정규화한 값 |
| `.rank` `.wins` `.losses` `.draws` `.winRate` `.gamesBehind` | `string \| null` | **전부 문자열이다.** BE가 숫자로 파싱하지 않는다 — 표기를 바꾸면 AI 쪽 변경과 어긋난다 |
| `.newsSummary` | `string` | 뉴스 기반 3~5문장 요약. **이 칸만 `null`이 안 온다** — 아래 참고 |
| `.recentForm` | `string \| null` | `"최근 5경기 3승 2패"` — **경기 수가 앞에 붙는다** |
| `.headToHead` | `string \| null` | `"8승 0무 4패"` — **승-무-패 순서다.** 흔히 쓰는 승-패-무가 아니다 |
| `.recentLineup` | `object[] \| null` | 최근 라인업. `{ order, position, player, war }` — **9개 고정이 아니다** |
| `.keyPlayers` | `object[] \| null` | 타자 승리기여·타율·OPS 상위 3명씩(팀당 9명). `{ category, rank, player, value, detail }` |
| `.teamRecord` | `object \| null` | 팀 전력비교. `{ era, avg, avgRunsScored, avgRunsAllowed }` — **전부 숫자다** |
| `.starterAnalysis` | `object \| null` | 오늘 선발투수. `{ pitcher, pitches }` |

#### 라인업·키플레이어·전력분석 네 칸 (S15P21A503-597)

자세한 칸 설명은 Swagger(`/docs`)에 있다. 화면이 먼저 알아야 할 것만 넷.

**⚠️ 네 칸은 서로 독립으로 `null` 이다.** "다 있거나 다 없거나" 가 아니다. AI가 KBO 게임센터
탭을 순서대로 눌러 모으는데 탭마다 성공 여부가 갈려서, **라인업만 비고 나머지 셋은 찬** 응답이
정상 경로로 나온다. 하나가 `null` 이라고 나머지를 접지 않는다.

**⚠️ `keyPlayers`는 양 팀이 같이 있거나 같이 없다.** BE가 양 팀 인원이 어긋나면 **양쪽 다
`null`** 로 만든다 — 한쪽만 보여 주면 비교가 그 팀 쪽으로 기울기 때문이다(`ai/CLAUDE.md`의
선별 편향 금지). 화면은 "원정만 있고 홈은 없는" 상태를 만날 일이 없다.
**`recentLineup`은 다르다** — 이쪽은 개수가 크롤링된 만큼이라 원정 9명 / 홈 8명이 정상이다.

**⚠️ `starterAnalysis.pitches: []`와 `starterAnalysis: null`은 다른 뜻이다.** 앞은 "구종
정보만 없음"(투수 기록은 `pitcher`에 있다), 뒤는 "선발투수 정보 자체가 없음"이다. 접을 범위가
다르다.

**⚠️ 표기를 BE가 손대지 않는다.** `keyPlayers.category`는 `"win_contribution"`·`"avg"`·
`"ops"` **영문 그대로**이고 한글 라벨은 화면이 정한다. `keyPlayers.rank`는 `"1위"`인데 같은
응답의 팀 순위 `rank`는 `"3"`이다 — **표기가 다르고, 맞추지 않는다.** `usageRate`(`"35.2%"`)·
`avgSpeed`(`"145.3km/h"`)도 단위가 붙은 문자열 그대로다.

#### ⚠️ `winRate`는 **승률**이다

같은 화면의 중계 응답에도 `winRate`가 있는데 **그건 승리 확률(0~100)이다.** 뜻이 완전히
다르다. 여기 것은 `.533` 같은 문자열이고, 저기 것은 `62.4` 같은 숫자다.

#### ⚠️ 값이 없을 때 — `newsSummary`만 문자열이다

| 필드 | 값이 없을 때 |
|---|---|
| `recentForm` · `headToHead` | `null` |
| `newsSummary` | `"관련 뉴스 없음"` — **문자열** |

전적 두 칸은 `null`로 온다(S15P21A503-518 · -522). **BE가 값을 지어내 채우지 않고 그대로
흘린다** — "정보 없음"이라고 쓸지 "-"로 둘지는 화면이 정할 문구지 계약이 정할 것이 아니다.

> **`newsSummary`만 예외인 이유**, 그리고 함정 하나 — **LLM 생성이 실패하면 뉴스 기사 제목이
> 그대로 온다.** 요약 문장이 와야 할 자리에 헤드라인이 오는 것이고, 받는 쪽에서 구분할 방법이
> 없다. 값 없음이 `null` 하나로 표현되지 않는 필드라 -518이 범위에서 뺐다. **이 칸에 대해서는
> 여전히 위 문자열이 계약의 일부다.**

#### 실패

| 상황 | 응답 |
|---|---|
| 사전 정보가 아직 안 채워졌다 · 경기 연결이 없다 | `404` `PREGAME_BRIEF_NOT_READY` |
| 그 `id`의 이벤트가 없다 | `404` `NOT_FOUND` |

**앞의 둘을 구분하지 않는다.** 화면 처리가 같고, 상세 응답의 `game`이 이미 구분을 준다 —
`game`이 `null`이면 애초에 이 API를 부르지 않는다(§2-4).

---

### 2-2. `POST /betting-events/{id}/ai-questions`

경기 정보 질의응답. **단발이고 서버에 아무것도 저장하지 않는다.**

```jsonc
// 요청 — 이게 전부다
{
  "question": "두산 선발 누구야?"
}

// 응답
{ "success": true, "data": {
  "answer": "오늘 두산 선발투수는 벤자민입니다.",
  "isGuardrailTriggered": false
}}
```

| 필드 | 설명 |
|---|---|
| `answer` | **항상 채워져 있다.** 빈 문자열이 오는 경우가 없다 |
| `isGuardrailTriggered` | `true`면 가드레일이 걸려 정형 응답이 나갔다는 뜻 |

**맥락은 서버가 잇는다** (-674). 대화 키는 **로그인한 사용자 × 경로의 `id`** 로 정해지므로
프론트가 보낼 값이 없다 — `sessionId`는 **요청에도 응답에도 없고, 보내면 400이다**(정의되지
않은 필드). 같은 화면에서 이어 물으면 AI가 최근 6턴을 맥락으로 쓰고, 다른 경기로 가면
이어지지 않는다.

> ⚠️ **새로고침이 더는 맥락 초기화가 아니다.** 키가 고정이라 창을 닫았다 열어도 이어지고,
> 같은 사용자의 탭 두 개가 한 대화를 공유한다. 초기화 수단은 **AI의 유휴 세션 TTL**(-616)
> 하나뿐이고 BE에는 없다.

**`isGuardrailTriggered: true`가 되는 세 경우** — ① 유도성 질문(`"누가 이길 것 같아?"`)
② 입력 검증 거부(욕설·과도한 길이) ③ 생성된 답변에서 금지 표현 감지.

셋 다 `answer`에 고정 문구가 들어간다. 화면은 이 값으로 **"AI가 답을 못 한 것"과 "답하지
않기로 한 것"을 구분**할 수 있다.

> **승패 예측·확률 단정·추천 차단은 전부 AI 안에서 끝난다.** BE는 문자열을 옮기기만 한다.

#### 실패

| 상황 | 응답 |
|---|---|
| `sessionId` 처럼 정의되지 않은 필드를 보냈다 | `400` `VALIDATION_FAILED` |
| **이벤트에 경기 연결이 없다** (관리자 수동 생성) | `409` `AI_QUESTION_NOT_AVAILABLE` — **재시도해도 달라지지 않는다** |
| AI 서버 호출 실패 (연결·타임아웃·5xx) | `502` `AI_UNAVAILABLE` — **재시도 가능하다** |

> 🔴 **경기가 붙은 이벤트에서만 답한다**(`-800`). 안 붙어 있으면 AI 를 아예 부르지 않는다 —
> 답의 근거로 쓰는 사전요약을 `kbo_games.id` 로 찾는데(`-719`) 찾을 경기가 없으면 **이
> 이벤트와 무관한 경기 정보**가 그럴듯하게 나가기 때문이다.
>
> **화면은 이 응답을 만날 일이 없다.** 챗봇 도크가 `GET :id/ai-availability`(`-814`)로 먼저
> 갈라 고정 질문 창을 연다(`-799`). 이 거절은 화면 밖 호출을 막는 계약 쪽 관문이다.
>
> ⚠️ **같은 조건에 404 를 주는 위 세 경로와 상태 코드가 다르다.** 셋은 GET 이라 404 가
> *"달라는 산출물이 없다"* 로 성립하지만, 이 경로는 읽어 주는 것이 없는 **POST** 라
> *"그 이벤트 상태에서는 할 수 없다"* 는 거절이고 `api_convention` §2 가 그 자리를 409 로
> 정해 두었다.

---

### 2-3. `GET /betting-events/{id}/relay`

실시간 텍스트 중계. **배팅 마감 후 정산 전 구간**이 주 사용처다.

```jsonc
{ "success": true, "data": {
  // <날짜><원정><홈><번호><연도> — 맨 뒤에 연도가 한 번 더 붙는다
  "gameId": "20260911HHLG02026",
  "status": "STARTED",
  "fetchedAt": "2026-09-11T09:12:03Z",

  "awayTeamName": "한화", "homeTeamName": "LG",
  "awayScore": 3, "homeScore": 2,
  "inning": 7, "topBottom": "top",
  "ball": 2, "strike": 1, "out": 1,
  "bases": { "first": true, "second": false, "third": false },

  "batterStats":  { "name": "노시환", "pcode": "…", "seasonAvg": ".312", "todayLine": "3타수 1안타 1타점" },
  "pitcherStats": { "name": "켈리",   "pcode": "…", "seasonEra": "3.21", "todayLine": "6이닝 2실점 7삼진" },
  "currentBatterPcode": "…",

  "recentPlays": ["7회초 1사 1루, 노시환 중전 안타", "…"],
  "inningPlays": [{ "inning": 1, "topBottom": "top", "texts": ["…"] }],
  "inningLine": { "away": ["0","1","0"], "home": ["0","0","2"] },
  "currentAtBatPitches": [
    { "num": 1, "result": "S", "resultText": "스트라이크", "stuff": "직구",
      "speedKmh": 148, "x": -0.2, "z": 2.8 }
  ],
  "lineups": {
    "away": [{ "batOrder": 1, "pos": "중견수", "name": "…", "pcode": "…",
               "todayAvg": ".333", "hitAb": "1/3" }],
    "home": [ … ]
  },

  "winRate": { "home": 62.4, "away": 37.6 },

  "gameDateTime": "2026-09-11T18:30:00",
  "stadium": "잠실", "weather": "맑음", "broadChannel": "…",
  "homeTeamEmblemUrl": "…", "awayTeamEmblemUrl": "…",
  "winner": null,
  "homeStarter": "…", "awayStarter": "…",
  "winPitcher": null, "losePitcher": null,
  "homeRheb": { "r": 2, "h": 6, "e": 0, "b": 3 },
  "awayRheb": { "r": 3, "h": 8, "e": 1, "b": 4 }
}}
```

**프로토타입 `ai/kbo-web-prototype/lib/kbo/types.ts`의 `NormalizedGame`을 그대로 옮긴다.**
`INTEGRATION.md` §3의 *"타입 정의를 그대로 BE DTO로 변환"* 을 따르고 **필드를 줄이지 않는다.**

| `null`이 될 수 있는 것 | 언제 |
|---|---|
| `batterStats` · `pitcherStats` · `currentBatterPcode` | 경기 전, 이닝 교대 중 |
| `lineups` | 라인업 발표 전 |
| `winRate` | 네이버가 안 줄 때 |
| `winner` · `winPitcher` · `losePitcher` | 경기가 안 끝났을 때 |
| `stadium` · `weather` · `broadChannel` | 단건 보강 조회가 실패했을 때 |
| `homeRheb` · `awayRheb` | 경기 전 |

#### ⚠️ `winRate`는 네이버가 주는 **승리 확률**이다 (0~100)

`INTEGRATION.md`가 제외 항목을 두지 않았고 *"타입 정의를 그대로 변환"* 이라고 해서
**포함하기로 정했다.**

다만 같은 화면의 `poolShareBp`에는 *"승리 확률로 표시하지 않는다"* 는 경고가 달려 있다
(`betting-event-detail.response.dto.ts`). **결이 다르다는 것을 알고 넣은 것**이고, 화면에
어떻게 그릴지는 FE가 정한다. **빼야 할 상황이 오면 이 문단이 근거가 된다.**

#### ⚠️ `status`는 세 번째 축이다

| 어디 | 값 |
|---|---|
| `betting_events.status` | `OPEN` `CLOSED` `SETTLED` `CANCELLED` |
| `kbo_games.status` (상세 응답의 `game.status`) | `SCHEDULED` `FINISHED` `CANCELLED` |
| **중계의 `status`** | `READY` `BEFORE` `STARTED` `RESULT` `CANCEL` `SUSPENDED` |

네이버 값을 그대로 옮긴다. **셋을 섞어 읽으면 안 된다.**

#### ⚠️ `inningPlays`는 경기 전체가 아니다

이름이 *"이닝별 중계"* 라 1회부터 다 올 것처럼 읽히는데 **아니다.** 네이버 중계 API가 **최근
타석 몇 개짜리 슬라이딩 윈도우**를 준다 — `-496` 실측에서 86타석짜리 경기인데 `textRelays`가
**5개만** 왔다. 그래서 이 필드는 보통 **진행 중인 이닝 하나**만 담고, **끝난 경기를 조회하면
거의 비어 있다.**

프로토타입도 같은 동작이라(응답을 그대로 그룹핑한다) 고치지 않았다. 대신 쓸 것이 둘 있다.

| 필요한 것 | 쓸 필드 |
|---|---|
| *"지금 무슨 일이 일어나고 있나"* | **`recentPlays`** — 최근 20여 줄이 온다. `-502`가 쓰는 것도 이쪽이다 |
| 이닝별 **득점 숫자** (`0 0 2 0 0 2 0 0 -`) | **`inningLine`** — 전 이닝이 다 온다 |

*"회차 탭을 눌러 1회부터 되짚어 보는"* 화면을 만들려면 이 필드로는 안 된다.

#### ⚠️ `gameDateTime`은 오프셋이 없다

`"2026-09-11T18:30:00"` — `Z`도 `+09:00`도 없다. `api_convention` §5(응답은 ISO 8601 UTC)와
`~At` 접미사 규칙을 둘 다 어기는 유일한 필드다.

**그래도 손대지 않는다.** 이 응답은 프로토타입 타입의 그대로 옮김이고, 여기만 고치면
"어디는 바꾸고 어디는 안 바꿨는지"를 FE가 따로 외워야 한다. **KST로 읽으면 된다.**

> **정확한 시각이 필요하면 상세 응답의 `startsAt`을 쓴다** — 그건 ISO UTC다.

**형태를 바꾼 필드는 `fetchedAt` 하나다.** 프로토타입은 `Date.now()` 숫자인데 ISO UTC로 맞췄다.

#### 폴링

**3초 간격을 권한다.** 서버 캐시 TTL이 3초라 더 짧게 불러도 같은 값이 온다.

#### 실패

| 상황 | 응답 |
|---|---|
| 경기 시작 전 | **200.** 중계가 없어도 스코어보드는 채워진다 (이닝 1회초, 중계 배열 비어 있음) |
| 이벤트에 경기 연결이 없다 · 네이버 일정에서 경기를 못 찾았다 | `404` `RELAY_NOT_AVAILABLE` |
| 네이버 호출 실패 (타임아웃 · 5xx · 형식 변경) | `502` `RELAY_UPSTREAM_FAILED` |
| 그 `id`의 이벤트가 없다 | `404` `NOT_FOUND` |

> **프론트는 네이버 `gameId`를 몰라도 된다.** BE가 `eventId` → `kbo_games`(경기일·양 팀) →
> 네이버 일정 조회 → `gameId` 획득 → 중계 조회까지 안에서 끝낸다. 응답의 `gameId`는
> 참고용이다.

---

### 2-4. `GET /betting-events/{id}/result-summary`

경기가 끝난 뒤의 AI 복기 문단. **한 번 생성되어 고정된다.**

```json
{ "success": true, "data": {
  "eventId": "31",
  "generatedAt": "2026-09-12T13:20:00Z",
  "summary": "잠실에서 열린 두산과 SSG의 경기에서 SSG는 1점을 기록하며 승리하였다. 결승타는 4회초 최정의 적시타였고, 두산은 병살타 두 개로 흐름을 잇지 못했다. …"
}}
```

| 필드 | 타입 | 설명 |
|---|---|---|
| `eventId` | `string` | `betting_events.id`. 사전 정보가 `gameId`로 매달리는 것과 **키가 다르다** |
| `generatedAt` | `string` | 요약을 만든 시각 (ISO UTC) |
| `summary` | `string` | **3~5문장 한 문단.** 구조가 없다 — 화면은 문단 그대로 쓴다 |

**지금 문단의 근거는 박스스코어 사실뿐이다** — 결승타·홈런·2루타·실책·병살타. `ai/CLAUDE.md`가
정의한 뉴스 결합(파이프라인 2~5단계)은 아직 미구현이라, 경기 서사보다는 기록 요약에 가깝다.

#### 왜 상세 응답의 필드가 아니라 별도 경로인가

**로그인을 걸기 위해서다.** 상세 조회(`GET /betting-events/{id}`)는 공개이고 앞으로도
공개다 — 목록·상세·배당은 서비스의 본체라 비로그인에 열려 있어야 유입이 된다. 거기에
필드로 얹으면 **AI 산출물만 막을 방법이 없다.**

경로를 나눠서 얻은 것이 하나 더 있다 — **상세 응답이 무거워지지 않는다.** 요약은 경기가 끝난
뒤에만 있는데 상세는 모든 상태에서 불린다.

#### 언제 부르나

```
game !== null   →  부른다
game === null   →  부르지 않는다 (관리자가 손으로 만든 이벤트다)
```

**정산 여부를 보지 않는다** (2026-09-11 트리거 변경, `-494`). 요약은 예측·정산과 무관한 사실
정보라 정산을 기다리지 않는다 — 관리자가 결과 확정을 늦춘 경기에도 요약이 붙는다. 대신
**경기가 끝난 다음 날 자정까지는 아직 없다**(생성이 자정 일괄이다). 그 구간은 404다.

#### 실패

| 상황 | 응답 |
|---|---|
| 아직 요약이 없다 (경기 종료 전 · 자정 생성 전 · 생성 실패 · 경기 연결 없음) | `404` `RESULT_SUMMARY_NOT_READY` |
| 그 `id`의 이벤트가 없다 | `404` `NOT_FOUND` |

> **실패한 요약은 저장되지 않는다.** AI가 `kbo-scraper`의 안내 문구 3종을 감지해 `502`로
> 바꾸고(`-499`), 수집 워커(`-494`)는 그것을 저장하지 않는다. 그래서 `summary`에
> *"요약을 생성할 수 없습니다"* 같은 문구가 실려 나갈 일이 없다.
>
> ⚠️ **대신 다시 시도하지도 않는다** (2026-09-11 결정). 실패한 경기는 요약 없이 남고 그
> 이벤트는 계속 404다. 화면은 그것을 "아직 없음"과 같게 다루면 된다 — 구분할 방법이 없고,
> 구분할 이유도 없다.

---

### 2-5. `GET /betting-events/{id}` 에 더해지는 한 칸

**기존 상세 응답에 `game` 하나가 는다. 다른 필드는 그대로다. 목록 응답은 바뀌지 않는다.**

```jsonc
{ "success": true, "data": {
  // … 기존 필드 전부 그대로 …

  "game": {
    "id": "12",
    "gameDate": "2026-09-11",
    "startsAt": "2026-09-11T09:30:00Z",
    "awayTeam": "한화",
    "homeTeam": "LG",
    "status": "SCHEDULED",
    "stadium": "한화생명 볼파크"
  }
}}
```

**이 한 칸은 공개다.** AI 산출물이 아니라 공개된 KBO 일정 정보이고, **비로그인 방문자도
이 값을 받아야** 화면이 "AI 영역이 있는 경기인데 로그인이 필요하다"를 그릴 수 있다.

#### `game`이 이 화면의 **스위치**다

```
game === null   →  관리자가 손으로 만든 이벤트다
                   사전 정보 · 챗봇 · 중계 · 사후 요약 영역을 전부 안 그린다
                   (네 API를 아예 부르지 않는다)

game !== null   →  자동 생성 이벤트다. 네 영역을 그린다
                   (사후 요약은 경기 다음 날 자정 이후에 생긴다)
```

| 필드 | 설명 |
|---|---|
| `game.id` | `kbo_games.id`. 사전 정보 응답의 `gameId`와 같은 값이다 |
| `game.gameDate` | KST 달력 날짜. 중복 방지 키라 우천으로 시각이 바뀌어도 안 변한다 |
| `game.startsAt` | 실제 시작 시각 (ISO UTC) |
| `game.awayTeam` · `homeTeam` | 축약 팀명 (`"한화"`). **스크래퍼 값 그대로** — BE는 형식을 바꾸지 않는다 |
| `game.status` | `SCHEDULED` `FINISHED` `CANCELLED` (`@app/shared`의 `KBO_GAME_STATUSES`) |
| `game.stadium` | 구장 **정식명** (`"한화생명 볼파크"`). 팀명과 달리 축약명이 아니다 — 변환은 AI가 하고 BE는 그대로 싣는다. 변환표에 없는 구장(제2구장 등)은 `"울산"`처럼 축약명이 그대로 나온다. **`null`이면 "아직 모른다"** 이고 경기가 구장 없이 열린다는 뜻이 아니다 (S15P21A503-555) |

> ⚠️ **`game.status`와 이벤트의 `status`는 다른 축이다.** *취소된 경기에 아직 `OPEN`인
> 이벤트가 붙어 있는* 조합이 실제로 성립한다. 둘을 합쳐 읽으면 그 상태를 놓친다.

---

## 3. 에러 코드

```
PREGAME_BRIEF_NOT_READY    404   사전 정보가 아직 채워지지 않았다
RESULT_SUMMARY_NOT_READY   404   경기 종료 후 요약이 아직 없다
AI_UNAVAILABLE             502   AI 서버 호출 실패. 재시도 가능
RELAY_NOT_AVAILABLE        404   중계를 붙일 경기를 찾지 못했다
RELAY_UPSTREAM_FAILED      502   네이버 호출 실패. 재시도 가능
```

**전부 도메인 코드다.** `be/src/common/errors/codes.ts`에만 추가하고 `@app/shared`에는
올리지 않는다 (`api_convention` §9-1). 공통 코드가 아니므로 `fe/src/app/types.ts`의
`CommonErrorCode`도 건드리지 않는다 — 프론트는 `client.ts`의 `ERROR_MESSAGES`에 문구만
더하면 된다.

**404가 두 이유로 갈리는 것이 의도다.** 이벤트 자체가 없으면(`NOT_FOUND`) 화면은 목록으로
돌려보내야 하고, 그 안의 한 영역만 없으면(`*_NOT_AVAILABLE` · `*_NOT_READY`) 상세 화면은
그대로 두고 그 영역만 접는다.

---

## 4. AI 응답 → FE 필드 대응표

**AI 쪽이 바뀌면 고칠 자리는 여기다.**

BE 어댑터(`be/src/clients/ai/`)가 정규화를 끝내므로, **AI가 필드 이름이나 형식을 바꿔도
FE 계약은 안 바뀐다.** 실제로 FE까지 새는 것은 **필드가 통째로 생기거나 사라질 때**뿐이다.

```
AI 응답 (snake_case, 흔들림)  →  [BE 어댑터]  →  FE 계약 (camelCase, 고정)
                                     ↑
                              변경이 흡수되는 자리
```

### 4-1. 사전 정보

| AI `GET /api/pregame` | FE | 비고 |
|---|---|---|
| `team_a` | `away` | BE가 `kbo_games.awayTeam`을 `team_a`로 보내므로 대응이 성립한다 |
| `team_b` | `home` | |
| `game_id` | — | **`-719`부터 BE가 보낸다**(요청 쿼리). **응답에는 영향이 없다** - AI가 이 값을 받으면 응답을 만든 김에 챗봇 쪽 사전요약 캐시를 백그라운드로 채운다(`-696`). 즉 **정오 수집 잡의 이 호출이 `/qna`의 캐시를 준비하는 자리다** - 두 호출이 같은 `kboGame.id` 문자열을 써야 맞는다 |
| `team_*.team` | `.team` | |
| `team_*.rank` | `.rank` | |
| `team_*.w` `l` `d` | `.wins` `.losses` `.draws` | |
| `team_*.wpct` | `.winRate` | **승률.** 중계의 `winRate`(승리 확률)와 다른 값 |
| `team_*.gb` | `.gamesBehind` | |
| `news_summary_a/b` | `away/home.newsSummary` | 선발투수가 이 문장 안에 녹아 있다 · 값이 없으면 `"관련 뉴스 없음"` **문자열** |
| `recent_form_a/b` | `away/home.recentForm` | 값이 없으면 `null` |
| `head_to_head_a/b` | `away/home.headToHead` | 승-무-패 순서 · 값이 없으면 `null` |
| `recent_lineup_a/b` | `away/home.recentLineup` | `-597`. `war`만 `null` 가능 · 개수는 크롤링된 만큼 |
| `key_players_a/b` | `away/home.keyPlayers` | `-597`. **양 팀 인원이 다르면 BE가 양쪽 다 `null`로 만든다** |
| `team_record_a/b` | `away/home.teamRecord` | `-597`. **일곱 칸 중 넷만 싣는다** — 아래 |
| `starter_analysis_a/b` | `away/home.starterAnalysis` | `-597`. `pitches: []`는 정상값(≠ `null`) |
| ~~`team_record_*.team`~~ | — | **BE가 뺐다.** `away/home.team`과 같은 사실인데 HTML 정규식 결과라 신뢰도가 낮다 |
| ~~`team_record_*.season_record`~~ | — | **BE가 뺐다.** `"53승 69패 2무"` = `wins`/`losses`/`draws` |
| ~~`team_record_*.recent_form`~~ | — | **BE가 뺐다.** `"승패패승패"` — `recentForm`과 같은 최근 5경기다(형식만 다르다) |
| ~~`key_absence_a/b`~~ | — | **`-474`가 제거했다** (부상자) |
| ~~`notable_facts_a/b`~~ | — | **`-474`가 제거했다** (특이사항) |

### 4-2. 질의응답

| AI `POST /qna` | FE | 비고 |
|---|---|---|
| `question` | `question` | |
| `session_id` | `sessionId` | |
| `answer` | `answer` | |
| `guardrail_triggered` | `isGuardrailTriggered` | |
| `game_id` | — | **`-719`부터 BE가 보낸다** (AI는 `-696`부터 읽었다). 그 경기의 사전요약 캐시를 찾는 키다. **`eventId`(베팅 이벤트 ID)가 아니라 `kboGame.id`(KBO 경기 ID)다** - `askQuestion()`이 `bettingEvent → kboGame` 조회로 얻는다(`getPregameBrief()`와 같은 조회). 경기가 안 붙은 이벤트면 생략하고, 그때는 기존 동작 그대로 |
| `team_a` / `team_b` | — | **`-719`부터 BE가 보낸다** (AI는 `-696`부터). `game_id` 캐시가 없을 때 AI가 `/api/pregame`을 실시간 조회하는 데 쓰는 팀명 두 개. **`game_id`와 셋이 같이 실리거나 같이 빠진다** - BE 포트가 셋을 객체 하나(`AskQuestionParams.game`)로 받아 쪼갤 수 없다 |

### 4-3. 사후 요약

| AI `POST /api/recap` | FE |
|---|---|
| `summary` | `summary` (`GET .../result-summary`) |

**실패는 200으로 오지 않는다.** AI가 `kbo-scraper`의 안내 문구 3종을 감지해 `502`로 바꾼다
(`-499`). BE는 502를 받으면 저장하지 않고 **같은 회차 안에서 지수 백오프로 다시 부른다**
(`-546`, 기본 3회). 그래도 실패하면 그 경기는 요약 없이 남는다 — 후보가 "어제 경기"라 다음
회차가 다시 집지 않는다.

### 4-4. 중계

**대응표가 없다.** 프로토타입 `NormalizedGame`을 그대로 옮기므로 이름이 1:1이다.
바뀌는 것은 `fetchedAt`(숫자 → ISO) 하나뿐이다.

---

## 5. 이 계약이 다루지 않는 것

| | 왜 |
|---|---|
| **취소된 경기의 열린 이벤트 조회** (`-495`) | 이번 범위 밖. `-503`과 함께 백로그에 남긴다. **그동안 우천 취소 대응은 관리자가 직접 알아채는 데 의존한다** |
| **선발투수 별도 필드** | AI가 `starter_a`/`starter_b`를 값으로 갖고 있지만 `newsSummary` 문장 안에 녹여 내보낸다. **화면이 필요로 하면 AI에 요청하면 되고, 값이 이미 있어 비용은 거의 없다.** 지금은 그 요구사항이 없어 요청하지 않았다 |
| **경기 밖 일반 챗봇** | AI `/qna`는 경기와 무관한 질문도 받지만, 부를 화면이 없다 |
| **일정 조회 · 사후 요약 생성 경로** | AI ↔ BE 사이의 계약이라 프론트에 노출되지 않는다. AI 파트 「AI → BE 연동 API 정리」(2026-09-11) 참고 |
| **중계 캐시의 다중 인스턴스 대응** | **하지 않는다** (`-496` 확정). 캐시가 프로세스 안에 있고 지금 컨테이너가 하나다. 스케일아웃하면 네이버 호출이 인스턴스 수만큼 는다 — 그때 공유 캐시를 별도 티켓으로 판다 |

---

## 6. 참고

| 문서 | 무엇 |
|---|---|
| [`api_convention.md`](./api_convention.md) | URL·상태 코드·응답 봉투·에러 코드 규칙 |
| [`plan/backend/S15P21A503-182-pregame-brief-chatbot-api.md`](./plan/backend/S15P21A503-182-pregame-brief-chatbot-api.md) | 사전 정보·챗봇 설계와 인증 결정 |
| `plan/backend/S15P21A503-496-relay-api.md` | 중계 설계 · 실패 3종 · 캐시. **아직 머지 전이라 `develop`에 없다** — `-496` 착수와 함께 들어온다 |
| [`result/backend/S15P21A503-486-ai-contents-keys.md`](./result/backend/S15P21A503-486-ai-contents-keys.md) | `ai_contents` 키 구조 |
| [`result/infra/S15P21A503-485-ai-scraper-network.md`](./result/infra/S15P21A503-485-ai-scraper-network.md) | BE가 스크래퍼에 못 닿는 이유 |
| `ai/kbo-web-prototype/INTEGRATION.md` | 중계 이식 절차 · 비공식 API 리스크 |

---

## 7. NFT 이미지 생성 API 계약 (GPU 서버 ↔ BE)

> ⚠️ **여기부터는 위 1~6절과 관계가 다르다.** 위는 "AI 경기 정보"(`ai:8000`) →
> BE → FE 흐름이고, 이 절은 **외부 GPU 서버 ↔ BE**다. `ai:8000`을 거치지 않는다
> (ADR-0014 §맥락 ④ - GPU는 EC2 안의 `ai:8000`과 별개로, 사용자 사진을 재생성하는
> 완전히 다른 서버).
>
> 작성: S15P21A503-753 (2026-09-18) · 구현: `-754`.
> **상태: BE 연동 완료** (`-758` 업로드 · `-759` GPU 연동 · `-816` `team_key` ·
> `-873` `gender`). 소요 시간 상한(§7-4)은 GPU 실측 전까지 여전히 잠정값이다.

### 7-1. 왜 폴링인가

**EC2는 80·443 인바운드가 막혀 있어 GPU 서버가 BE를 부르는 콜백을 쓸 수 없다**
(ADR-0014 §맥락 ④). 생성도 수십 초 걸려 요청 핸들러 안에서 동기로 끝낼 수 없다.
그래서 **"시작 요청 → 즉시 job_id 응답 → BE가 주기적으로 상태 조회"** 구조로
정한다 - BE→GPU 방향으로만 호출이 나가므로 인바운드 제약과 무관하다.

```
BE                                    GPU 서버
 │  POST /nft/generate (사진)          │
 │ ───────────────────────────────────▶│
 │  202 { job_id, status: PENDING }    │
 │ ◀─────────────────────────────────  │
 │                                     │ (생성 진행)
 │  GET /nft/generate/{job_id}         │
 │ ───────────────────────────────────▶│  5초 간격 반복
 │  200 { status: PENDING }            │
 │ ◀─────────────────────────────────  │
 │  ⋮                                   │
 │  GET /nft/generate/{job_id}         │
 │ ───────────────────────────────────▶│
 │  200 { status: DONE, image }        │
 │ ◀─────────────────────────────────  │
```

### 7-2. `POST /nft/generate` — 생성 시작

```jsonc
// 요청
{
  "mint_id": "7",                              // nft_mints.id. 로그 추적용, GPU가 저장할 필요 없음
  "image": "data:image/jpeg;base64,/9j/4AAQ…",  // 사용자 원본 사진
  "team_key": "한화",                           // 사용자의 응원 구단 (아래 참고)
  "gender": "male"                             // male | female (아래 참고)
}

// 응답 (202 Accepted)
{
  "job_id": "a1b2c3d4",
  "status": "PENDING"
}
```

- 이미지는 **`data:` URI 문자열**로 주고받는다 - BE가 이미 이 형식을 쓰고 있다
  (`GeneratedImageResponseDto` - 전역 `ResponseInterceptor`가 `Buffer`를 못 그대로
  통과시켜서 생긴 관례). 새 형식을 만들지 않고 그대로 맞춘다.
- `mint_id`는 GPU가 응답에 되돌려줄 필요 없다 - `job_id`로만 추적한다. GPU 쪽
  로그에 남겨두면 문제 추적에 도움이 된다는 정도.
- **동기 응답이 아니다.** `202`를 받은 즉시 BE는 이 호출을 끝내고, 실제 결과는
  아래 폴링으로 받는다.
- **`team_key`는 구현 중 추가됐다.** GPU 쪽 생성 파이프라인(`generate_avatar(user_photo_path,
  team_key)`)이 어느 구단 유니폼/모자를 입힐지 알아야 해서, 계획 단계에서
  빠졌던 걸 발견하고 채웠다. 값은 `users.supportedTeam`(응원 구단, `be/prisma/schema.prisma`) -
  BE가 `POST /nft/generate`를 호출하기 전에 이 값을 조회해서 실어 보낸다.
  형식은 `@app/shared`의 `KboTeamCode`(한글/영문 축약명 - '한화'·'LG'·'키움' 등
  `KBO_TEAMS` 10개 값 중 하나, `packages/shared/src/teams.ts`)와 완전히 같고,
  GPU 쪽 템플릿 파일명(`tem/{team_key}_tem.png`) 10개와 실측으로 1:1 대조
  완료(변환표 불필요).
  - **`supportedTeam`은 NULL일 수 있다**(응원 구단 미선택). 이 경우 BE가
    `team_key` 없이 생성을 요청할 수 없으므로, **NULL이면 GPU를 호출하기 전에
    막아야 한다** - 사용자에게 "응원 구단을 먼저 선택해주세요"를 안내하는
    흐름은 BE/FE가 정한다(이 계약 범위 밖).
- **`gender`도 구현 중 추가됐다**(S15P21A503-873). 허용값은 **`male` · `female`
  둘뿐**이고, 빠지면 GPU가 `400`을 낸다 - 즉 **필수다.**
  - 🔴 **`team_key`와 값의 출처가 다르다.** 저쪽은 `users.supportedTeam`을 조회해서
    싣지만, **`users`에는 성별 칸이 없다.** 스키마에 넣지 않고 **업로드 요청
    (`POST /api/v1/users/{userId}/nft-mints`)의 입력으로 받아** 그 요청 안에서만
    쓰고 버린다 - 원본 사진을 저장하지 않는 것과 같은 판단이다. 화면에서 고르게
    하는 쪽은 `-875`다.
  - 누락·목록 밖 값은 **BE가 API 경계(DTO 검증)에서 400 `VALIDATION_FAILED`로
    끊는다.** GPU까지 가지 않는다.
  - ⚠️ 이 값이 생성 결과를 어떻게 가르는지(모델·프롬프트)는 GPU 쪽 내부 구현이라
    이 문서가 다루지 않는다(§7-5).

### 7-3. `GET /nft/generate/{job_id}` — 상태·결과 조회

```jsonc
// 진행 중
{ "status": "PENDING" }

// 완료
{
  "status": "DONE",
  "image": "data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAA…"
}

// 실패
{
  "status": "FAILED",
  "error": "모델 추론 실패: face not detected"  // 사용자에게 보여줄 문구 아님, 로그용
}
```

| `status` | 뜻 |
|---|---|
| `PENDING` | 아직 생성 중. BE는 계속 폴링한다 |
| `DONE` | 완료. `image`에 결과가 있다. BE는 이 시점에 `nft_mints.generatedImage`를 채우고 `status`를 `GENERATING`→`DECIDING`으로 옮긴다 |
| `FAILED` | 생성이 확실히 실패했다(재시도해도 같은 사진이면 또 실패할 가능성이 높은 경우 포함, 예: 얼굴 미검출). BE는 폴링을 멈추고 사용자에게 재시도(새 사진 업로드)를 안내한다 |

**`error`는 사용자에게 그대로 보여주는 문구가 아니다.** 진단용 원문이고, 사용자
화면 문구는 BE/FE가 별도로 정한다(`ai/CLAUDE.md` 톤과 무관 - 이건 AI 생성 텍스트가
아니라 시스템 에러 로그다).

### 7-4. 폴링 주기 · 소요 시간 상한 (잠정)

| 항목 | 값 | 비고 |
|---|---|---|
| 폴링 간격 | **5초** | GPU 서버 부하를 고려한 권장값. 더 촘촘히 불러도 상태가 자주 안 바뀔 뿐 문제는 없다 |
| 소요 시간 상한 | **180초(3분), 잠정** | GPU 실측 처리 시간을 아직 모른 채 보수적으로 잡은 값. **GPU 쪽에서 실제 생성 시간을 확인해서 이 값을 조정해야 한다** - 별도 handoff로 요청 |
| 상한 초과 시 | BE가 자체적으로 `FAILED` 취급 | GPU에 별도 취소 요청을 보내지 않는다(상태 없는 폴링 구조라 필요 없음) - GPU 쪽에서 오래된 `job_id`를 알아서 정리(TTL)하면 된다. **TTL 정책은 GPU 쪽에서 정해서 알려줘야 한다** |

### 7-5. 이 계약이 다루지 않는 것

| | 왜 |
|---|---|
| GPU 서버의 실제 이미지 생성 로직(모델·프롬프트) | AI/GPU 파트 내부 구현. 이 문서는 경계 API만 다룬다 |
| BE의 폴링 워커·스케줄러 구현 | BE 파트 영역. 이 문서는 GPU가 뭘 돌려주는지만 정한다 |
| 생성 시도 횟수 상한 | ADR-0014 §결과 "뒤따르는 결정"에 이미 열린 질문으로 남아 있다 - 이 문서가 정하지 않는다 |
| 원본 사진의 GPU 서버 내 보관·파기 정책 | 별도 티켓(S15P21A503-755)에서 다룬다 |
