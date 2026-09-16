# [S15P21A503-590] 이벤트 카드 경기장·홈 표시를 목록 응답에 맞췄다 — 결과

| 항목 | 내용 |
|---|---|
| **티켓** | [S15P21A503-590](https://ssafy.atlassian.net/browse/S15P21A503-590) |
| **브랜치** | `bugfix/S15P21A503-590-card-venue-home` (`develop` `4e52284` 로 리베이스) |
| **계획서** | [`S15P21A503-590-card-venue-home.md`](../../plan/frontend/S15P21A503-590-card-venue-home.md) |
| **담당** | 임지영 |

**한 줄 결과** — 카드가 보던 `event.venue`·`options[].isHome` 두 칸을 없앴다. 경기장은
`game.stadium`, 홈 판정은 `game` 이다. 그리고 **목록 목업이 실서버와 같은 파서를 거치게 해서**,
같은 종류의 어긋남이 다음번에는 목업 단계에서 잡히게 했다.

> ⚠️ **작업 도중 범위가 늘었다.** 리베이스했더니 같은 날 머지된
> [S15P21A503-631](https://ssafy.atlassian.net/browse/S15P21A503-631)(목록 팀 필터)이 이
> 티켓과 **정반대 홈/원정 가정**을 갖고 있었다. 사용자 확인을 받고 함께 고쳤다 — §5.

---

## 0. 개념 정리 — 이 문서에 계속 나오는 것들

| 말 | 뜻 |
|---|---|
| **어댑터** | 화면이 부르는 데이터 창구. `mock`(가짜 데이터) / `http`(진짜 서버) 둘 중 하나가 `.env` 로 선택된다. 화면은 어느 쪽인지 모른다 |
| **파서** | 서버가 준 JSON 이 약속한 모양인지 **런타임에** 확인하고 화면용 타입으로 바꾸는 함수. `publicBettingEventsApi.ts` 에 있다 |
| **`game`** | 이벤트에 연결된 KBO 경기. **`null` 이면 관리자가 손으로 만든 이벤트**다 |
| **`optionIndex`** | 선택지 번호. `0`·`1` 두 개뿐이고 온체인에 기록되는 값이다 |

### 이 티켓이 고친 것을 한 문장으로

프론트 타입에는 `venue`(경기장)와 `isHome`(홈 팀인가)이라는 칸이 있었는데 **서버에는 그런
칸이 없다.** 목업이 그 칸을 채워 주고 있어서 화면은 멀쩡해 보였고, `.env` 를 `http` 로
바꾸는 순간 **에러 하나 없이 두 정보가 사라지는** 상태였다.

---

## 1. 🔴 모든 것이 걸려 있는 사실 하나 — BE 의 홈/원정 규칙

생성 워커(`be/src/modules/kbo-games/event-creation.worker.ts`)가 이벤트를 만든다.

```ts
const labels = [game.awayTeam, game.homeTeam];                        // :187
return `${month}/${day} ${game.awayTeam} vs ${game.homeTeam}`;        // :327
```

여기서 세 가지가 동시에 정해진다.

| | 값 | 예 |
|---|---|---|
| 선택지 순서 | **`0` = 원정, `1` = 홈** | `['SSG', '키움']` |
| 제목 순서 | **`{원정} vs {홈}`** | `10/2 SSG vs 키움` |
| 팀 이름 형식 | **축약명** (스크래퍼 값 그대로) | `SSG`, 정식명 아님 |

**프론트 세 곳이 이 규칙을 각자 다르게 알고 있었다.**

| 곳 | 알고 있던 것 | 실제 |
|---|---|---|
| 카드 홈 배지 | `options[].isHome` (서버에 없는 칸) | `game` 으로 판정 |
| 목록 팀 필터 (`-631`) | `vs` **앞**이 홈, 팀 이름은 **정식명** | `vs` **뒤**가 홈, **축약명** |
| 목업 전체 | `0` = 홈, 제목 `{홈} vs {원정}` | 정반대 |

⚠️ **`game === null` 인 이벤트에는 이 규칙이 없다.** 관리자가 폼에서 만든 이벤트는 제목도
라벨도 자유 입력이라 어느 쪽이 홈인지 알 방법이 없다 — 그래서 배지를 아예 안 그린다.

---

## 2. 구조 — 무엇이 어디서 어떻게 바뀌었나

### 2-1. 데이터가 흐르는 길

```
  [ 변경 전 ]                              [ 변경 후 ]

  목업 어댑터                               목업 어댑터
      │ BettingEvent 를 직접 조립               │ BE 응답 모양(raw)을 조립
      │ (파서를 건너뜀)                          ↓
      ↓                                    parseBettingEventPage   ← http 경로와 같은 함수
   화면                                        ↓
                                            화면
  http 어댑터 → parseBettingEventPage → 화면   http 어댑터 → parseBettingEventPage → 화면
```

🔴 **목업이 파서를 건너뛰던 것이 이 버그의 뿌리다.** 파서를 안 거치니 목업은 *"프론트 타입에
있는 칸"* 을 마음대로 채울 수 있었고, 그 칸이 서버에 실제로 있는지는 아무도 묻지 않았다.
상세 조회는 이미 파서를 거치고 있어서 구멍이 목록 쪽에만 남아 있었다.

### 2-2. 두 칸이 어디로 옮겨갔나

| | 변경 전 (서버에 없음) | 변경 후 (서버가 주는 곳) |
|---|---|---|
| 경기장 | `event.venue` (최상위 문자열) | `event.game.stadium` (`string \| null`) |
| 홈 표시 | `options[].isHome` (불리언) | `event.game.homeTeam` |

### 2-3. 건드린 파일

```
fe/src/features/
├─ betting-events/
│  ├─ model/types.ts                        타입에서 없는 칸 제거 · KBO_TEAMS 주석 정정
│  ├─ api/publicBettingEventsApi.ts         파서에서 없는 칸 제거 · 목록 파서 export
│  └─ components/
│     ├─ BettingEventCard.tsx               game.stadium 표시 · 배지를 game.homeTeam 으로
│     └─ PublicEventList.tsx                🔴 팀 필터 홈/원정 뒤집기 + 축약명 (§5)
│  └─ adapters/
│     ├─ mockBettingEventsAdapter.ts        BE 모양 생성 · 파서 경유 · 홈/원정 · 제목 형식
│     └─ mockEventSeeds.ts                  제목·날짜 생성 함수를 여기로 모음
├─ bets/adapters/mockBetsAdapter.ts         제목·선택지를 목록과 맞춤
├─ claims/adapters/mockClaimsAdapter.ts     같음
└─ game-info/adapters/mockGameInfoAdapter.ts 중계 씨앗 홈/원정 정렬 · 문서 표
```

### 2-4. 🔴 목업 세계의 홈/원정을 통째로 뒤집었다

조사하다 **목업이 BE 와 반대로 적혀 있다**는 것을 발견했다. 사용자 확인을 받고 뒤집었다
(계획서 §6 Q1).

| | 제목 | `options[0]` | `options[1]` |
|---|---|---|---|
| 목업 (변경 전) | `한화 이글스 vs 롯데 자이언츠` | 홈 (한화) | 원정 (롯데) |
| 변경 후 | 같은 대진, `원정 vs 홈` 으로 읽는다 | **원정** | **홈** |

**덤으로 기존 어긋남 하나가 해소됐다.** `mockGameInfoAdapter` 에 *"사전 정보 씨앗은 같은
이벤트에서 반대로 적혀 있다. 원래 있던 어긋남이라 건드리지 않았다"* 는 주석이 있었는데,
사전 정보 쪽이 이미 BE 규칙이었다. 이벤트 쪽을 맞추자 그 차이가 사라졌다.
**대신 중계(`RELAY_SEEDS`) 씨앗이 옛 규칙이라 그쪽을 뒤집었다** — §3-5.

### 2-5. 목업 제목이 BE 형식이 됐다

| | 전 | 후 |
|---|---|---|
| 자동 생성분 | `SSG 랜더스 vs 키움 히어로즈` | **`10/2 SSG vs 키움`** |
| 수동 생성분 (59, `game === null`) | `한화 이글스 vs 롯데 자이언츠` | **그대로** |

59 만 남긴 것은 의도다 — 관리자가 손으로 쓴 제목을 재현하는 자리이고, 팀 필터가 그런
제목에도 걸리는지 확인하는 자리다.

---

## 3. 코드 — 파일별로 무엇을 왜

### 3-1. `model/types.ts` — 없는 칸을 지웠다

`BettingEventOption.isHome` 과 `BettingEvent.venue` 를 **삭제**했다.

**`participantCount`·`poolShareBp` 는 optional 로 남겼다.** BE 는 둘 다 필수로 보내지만,
필수로 좁히면 이 칸 하나가 어긋나게 왔을 때 **목록 전체가 `TypeError` 로 죽는다.** 취소
상태값 철자(`CANCELED`/`CANCELLED`) 하나 때문에 목록이 통째로 안 뜨던 일이 이미 있었다.
낡아 있던 *"서버에 없다"* 주석만 사실에 맞게 고쳤다.

`KBO_TEAMS`(`-631` 이 추가)의 주석도 고쳤다 — §5-2.

### 3-2. `api/publicBettingEventsApi.ts` — 파서가 없는 칸을 안 본다

- `parseOption` 의 `isHome` 수용, `parseBettingEvent` 의 `venue` 수용을 제거
- `parseBettingEventPage` 를 **export** 했다 — 목업이 쓴다

경기장은 이제 `parseBettingEventGame` 이 이미 검증한다(`stadium` 만 `null` 을 허용). 그 함수는
`-580` 때부터 있었고 이번에 소비자가 생긴 셈이다.

### 3-3. `components/BettingEventCard.tsx`

```diff
-<p className="mt-1 h-5 …">{event.venue ?? ''}</p>
+<p className="mt-1 h-5 …">{event.game?.stadium ?? ''}</p>
```

```diff
-  const home = event.options.find((option) => option.isHome === true)
-  const homeName = home === undefined ? null : teamNameOf(home.label)
-  const at = homeName === null ? -1 : event.title.indexOf(homeName)
+  const homeName = event.game?.homeTeam ?? null
+  const at = homeName === null ? -1 : event.title.lastIndexOf(homeName)
```

🔴 **배지를 옵션 라벨이 아니라 `game.homeTeam` 으로 찾는다.** 제목을 만든 값이 바로
`game.homeTeam` 이므로 **반드시 들어 있다.** 라벨로 찾으면 BE 데이터에서 깨진다 — 제목은
축약명(`10/2 SSG vs 키움`)인데 목업 라벨은 `키움 히어로즈 승` 이라 못 찾는다. 실제로
작업 중간에 배지가 사라지는 것을 브라우저에서 확인하고 이 방식으로 바꿨다.

`lastIndexOf` 인 것은 홈 팀이 `vs` 뒤, 즉 제목의 마지막 토큰이기 때문이다.

**`h-5` 는 그대로 뒀다.** `game` 이 `null` 이거나 `stadium` 이 `null` 인 경우가 정상적으로
있는데, 그때 줄을 접으면 그 카드만 짧아져 목록이 들쭉날쭉해진다.

### 3-4. 목업이 BE 응답 모양을 만든다

```diff
-function withDerived({ gameStatus, ...event }: MockEventSeed): BettingEvent {
+function withDerived({ gameStatus, ...event }: MockEventSeed): unknown {
```

🔴 **반환 타입이 `unknown` 인 것이 핵심이다.** `BettingEvent` 로 두면 프론트 타입에만 있는
칸을 다시 채울 수 있게 된다 — 그게 바로 이 버그가 생긴 경로다. 이제 `getAll` 이 실서버와
같은 파서에 통과시킨다.

```diff
-    return { items: …map(withDerived), page, size, totalElements, totalPages }
+    return parseBettingEventPage({ items: …map(withDerived), page, size, … })
```

컴파일 타임 검사를 잃는 대신 **런타임 검사를 얻었고, 그 검사는 실서버와 같은 함수다.**
목업 씨앗이 모양을 어기면 첫 화면에서 바로 터진다.

제목 생성은 `mockEventSeeds` 로 모았다(`mockPastGameDate`·`buildMockEventTitle`). 목록과
참가 내역이 **같은 함수**를 봐야 같은 경기가 화면마다 같은 이름으로 나온다.

### 3-5. 중계 씨앗을 홈/원정에 맞춰 뒤집었다

`mockGameInfoAdapter` 의 `RELAY_SEEDS` 는 옛 규칙(`0` 이 홈)에 맞춰져 있었다.

| 이벤트 | 변경 전 | 변경 후 | 구장 |
|---|---|---|---|
| `58` | 원정 키움 · 홈 SSG | 원정 SSG · 홈 키움 | 인천 SSG 랜더스필드 → **고척 스카이돔** |
| `57` | 원정 LG · 홈 두산 | 원정 두산 · 홈 LG | 잠실 야구장 (둘 다 잠실) |
| `56` | 원정 KIA · 홈 삼성 | 원정 삼성 · 홈 KIA | 대구 라이온즈파크 → **광주 기아 챔피언스 필드** |

**점수와 이닝별 득점은 손대지 않았다.** 팀 이름만 바꾸면 같은 경기가 유지된다 — 초에 치는
쪽이 원정이라는 규칙이 그대로라서, 원정 3점·홈 2점 같은 수치는 어느 팀이 원정이 되든 맞다.

**중계 문장의 타자 이름만 바꿨다.** 초(원정)·말(홈)에 맞는 팀 선수가 나와야 하기 때문이다.

### 3-6. 다른 목업들이 들고 있던 제목을 맞췄다

`mockBetsAdapter` 가 이벤트 52~57 의 제목을 **자기가 따로 적어 두고 있었다.** 목록 제목을
바꾸자 한 화면에 `삼성 라이온즈 vs KIA 타이거즈`(참가 내역)와 `8/19 삼성 vs LG`(적중률 목록)가
섞여 나왔다. 브라우저에서 보고 잡았다.

- 53~57: 목록의 인라인 씨앗이라 씨앗 파일에서 읽을 수단이 없다 → 제목을 맞춰 적고, 왜
  적을 수밖에 없는지 주석으로 남겼다
- **52: `mockEventTitle`·`mockOptionLabel` 로 바꿨다** — `MOCK_PAST_EVENTS` 에 있는 번호라
  읽을 수 있다. 적어 두면 또 갈린다. `optionIndex` 도 `1 → 0` 으로 고쳤다(두산이 원정이다)
- `mockClaimsAdapter` 의 `56` 하드코딩 제목도 같이 맞췄다

---

## 4. 검증 결과

### 4-1. 명령

| 명령 | 결과 |
|---|---|
| `pnpm --filter fe typecheck` | ✅ 통과 |
| `pnpm --filter fe lint` (oxlint) | ✅ 통과 |
| `pnpm fe:build` | ✅ 통과 |
| `pnpm lint` (루트) | ⚠️ `fe`·`packages/shared` **통과**, `be` 에서 12건 실패 |
| `pnpm typecheck` (루트) | ⚠️ `contracts` 에서 먼저 멈춤 (`fe` 까지 도달 못 함) |

**루트 명령의 실패 둘은 이 변경과 무관하다.**

- `be`: `kbo-games` 의 스케줄러 4개 등에서 `@typescript-eslint/no-unsafe-call`.
  **이 티켓은 `be/` 파일을 하나도 건드리지 않았다**
- `contracts`: `hardhat.config.ts` 가 `dotenv` 모듈을 못 찾는다. 의존성 설치 문제다

### 4-2. 화면 (dev 서버, 어댑터 전부 `mock`)

| # | 확인한 것 | 결과 |
|---|---|---|
| 1 | `/events` 목록 42건 | ✅ 파서가 목업 데이터를 거절하지 않는다 (취소 이벤트 포함) |
| 2 | 카드 경기장 | ✅ `광주 기아 챔피언스 필드`·`잠실 야구장`·`고척 스카이돔` — 전부 `game.stadium` |
| 3 | 홈 배지 | ✅ **`vs` 뒤 팀**에 붙는다 (`9/28 삼성 vs KIA` → KIA) |
| 4 | `game === null` 인 59번 | ✅ **배지 없음 · 경기장 줄 비어 있음.** 줄 높이는 유지돼 카드가 짧아지지 않는다 |
| 5 | 🔴 **홈팀 = 키움 히어로즈** | ✅ 4건 **전부 고척 스카이돔**. `q` 는 `vs 키움` |
| 6 | 🔴 **원정팀 = 키움 히어로즈** | ✅ 4건 전부 **상대 팀 홈구장**(인천·광주·부산), 배지도 상대 팀. `q` 는 `키움 vs` |
| 7 | `/events/58` 상세 | ✅ 제목 `10/2 SSG vs 키움` · 사전 정보 `SSG (원정) / 키움 (홈)` · 중계 `원정 SSG / 홈 키움` · 구장 고척 — **네 곳이 같은 대진** |
| 8 | `/me/bets` | ✅ 참가 내역·적중률 목록 제목이 목록과 같다 |
| 9 | `/me/bets/56/claim` | ✅ `9/28 삼성 vs KIA` |
| 10 | 콘솔 | ✅ 오류 없음 (새 탭에서 확인) |
| 11 | 375px | ✅ 가로 스크롤 없음, 빈 경기장 줄 유지 |

⚠️ **5·6 은 변경 전에 반대로 나왔다.** 홈팀 키움을 고르면 키움 **원정경기** 4건이 나왔다.
그 상태를 눈으로 확인한 뒤 고쳤다.

### 4-3. 포맷

`prettier --check` 가 `mockEventSeeds.ts`·`mockClaimsAdapter.ts`·`mockGameInfoAdapter.ts`
세 파일에서 경고를 낸다. **`HEAD` 버전도 같은 경고를 내고, 지적된 줄은 전부 이번에 건드리지
않은 곳이다.** 원래부터 있던 차이라 §2-3(최소 변경)에 따라 고치지 않았다.

---

## 5. `-631`(목록 팀 필터)을 함께 고친 내역

작업 도중 `develop` 이 21커밋 앞서 갔다. 리베이스는 충돌 없이 됐지만
**같은 날 머지된 `-631` 이 이 티켓과 정반대 가정**을 갖고 있었다.

### 5-1. 홈/원정이 반대였다

`-631` 주석: *"제목에서 `vs` 앞에 있는 팀이 홈이다"* → **BE 는 `vs` 뒤가 홈이다.**

```diff
-  if (homeTeam !== undefined) return `${homeTeam.label}${VERSUS_AFTER}`   // `한화 이글스 vs`
-  if (awayTeam !== undefined) return `${VERSUS_BEFORE}${awayTeam.label}`  // `vs 한화 이글스`
+  if (homeTeam !== undefined) return `${VERSUS_BEFORE}${homeTeam.value}`  // `vs 한화`
+  if (awayTeam !== undefined) return `${awayTeam.value}${VERSUS_AFTER}`   // `한화 vs`
```

역방향 `parseTeamPair` 도 같이 뒤집었다.

### 5-2. `q` 에 정식명을 싣고 있었다

`키움 히어로즈 vs` 를 보내는데 **BE 제목의 팀 이름은 축약명**이다(`10/2 SSG vs 키움`).
BE 가 붙는 날 **팀 필터가 항상 0건**이 됐을 것이다 — `-590` 과 똑같은 종류의 버그다.

`value`(축약명)를 보내도록 바꿨다. 축약명은 정식명의 앞부분이라 관리자가 정식명으로 쓴
제목(`한화 이글스 vs …`)에도 걸린다 — 관대한 쪽이 안전하다.

`KBO_TEAMS` 주석은 원래 *"축약명을 그대로 `q` 로 보낸다"* 라고 적혀 있었다. **주석이 맞고
코드가 틀렸던 것**이라 주석은 근거만 정정했다.

### 5-3. `homeOptionOf` 를 만들었다가 지웠다

처음에는 `model/types.ts` 에 `homeOptionOf`(= `game !== null` 이면 `optionIndex 1`)를
두고 배지가 그것을 쓰게 했다. 제목이 BE 형식이 되면서 **배지가 `game.homeTeam` 을 직접
보는 편이 정확해져** 쓰는 곳이 없어졌고, 그대로 지웠다(§3-3).

`optionIndex 1 = 홈` 규칙 자체는 유효하므로 파서와 목업 주석에 남겼다.

---

## 6. 아직 안 끝난 것 · 남은 위험

### 6-1. 🔴 완료 기준 3 을 못 채웠다 — **http 모드 미검증**

> 3. BE 연동 시(`.env` 를 `http` 로) 카드에 경기장과 홈 배지가 나오는 것을 확인한다

**BE 목록 API 가 아직 없어서 확인하지 못했다.** 이 티켓을 지금 한 이유이기도 하다.

대신 **목업이 BE DTO 모양을 만들고 실서버와 같은 파서를 거치므로**, `http` 로 바꿨을 때
달라지는 것은 데이터 출처뿐이다. 근거로 삼은 BE 코드는 다음 셋이다.

- `betting-events-page.response.dto.ts` — `game`·`participantCount`·`poolShareBp` 선언
- `betting-events.service.ts` 의 `toGameDto` — `stadium` 이 `string | null`
- `kbo-games/event-creation.worker.ts:187,327` — `labels` 와 제목의 원정·홈 순서·축약명

**API 가 붙는 날 가장 먼저 볼 것**: ① 카드 경기장 줄과 `H` 배지 ② 팀 필터가 0건이 아닌지.

### 6-2. 🟡 카드에 날짜가 두 번 나온다

목업 제목을 BE 형식으로 맞추자 카드가 이렇게 보인다.

```
        9/28 삼성 vs KIA H
        광주 기아 챔피언스 필드
          09.28(월) 19:00
```

**제목의 `9/28` 과 아래 줄의 `09.28(월)` 이 겹친다.** 이것은 이 변경이 만든 것이 아니라
**BE 가 실제로 그런 제목을 준다**는 사실이 드러난 것이다. 전에는 목업이 날짜 없는 제목을
써서 안 보였을 뿐이다.

고치는 선택지는 두 가지다 — ① 카드가 제목에서 `M/D ` 접두사를 떼고 그린다 ② BE 에
제목에서 날짜를 빼 달라고 한다. **어느 쪽도 이 티켓에서 하지 않았다.** 디자인 판단이
필요하고 `-521` 에픽의 몫이다.

### 6-3. 선택지 라벨은 BE 와 형식이 다르다 (의도)

BE 라벨은 `키움` 인데 목업은 `키움 히어로즈 승` 이다. 화면이 `teamNameOf` 로 `승` 을 떼고
쓰므로 양쪽 다 견디고, **제목과 달리 이 형식에 달린 조건이 없다.** 맞추려면 8개 화면의
표시 문구가 전부 바뀌어서 값에 비해 범위가 크다고 판단했다.

⚠️ 다만 **BE 가 붙으면 선택지 표시가 `SSG 랜더스` 에서 `SSG` 로 짧아진다.** 화면이 깨지지는
않지만 보기에는 달라진다.

### 6-4. BE 에 확인이 필요한 것

**수동 생성 이벤트(`game === null`)가 실서버에 실제로 있는가.** 지금 화면은 그 경우 배지도
경기장도 안 그린다 — 근거가 없어서다. 전부 자동 생성이라면 이 분기는 죽은 코드에 가깝고,
반대로 흔하다면 *"경기장 줄이 비는 카드"* 가 자주 보인다는 뜻이다.

### 6-5. 이 티켓 밖으로 남긴 것 (보고만)

- **관리자 목록 목업이 `game` 을 싣는다.** 관리자 `http` 파서는 항상 `null` 을 실으므로
  목업과 갈린다. 관리자 화면은 `game` 을 쓰지 않아 증상은 없다
- **`mockStalePendingItems` 의 제목은 옛 형식이다.** 관리자 대기 줄이고 그 목록에는 필터가
  없다. 실서버에서도 자동·수동 제목이 섞이는 자리라 그대로 뒀다
- **`RESULT_SUMMARY_SEEDS['54']` 의 요약문이 다른 경기를 말한다.** 이벤트 `54` 는 NC vs KT
  인데 요약문은 두산·한화 경기를 서술한다. 원래부터 있던 차이다
- **`be` 의 lint 실패 12건**, **`contracts` 의 `dotenv` 미설치** (§4-1)
- **`mockParticipantCount` 가 풀 0 인 이벤트에 `참여 0명` 을 그린다** (`56`)
