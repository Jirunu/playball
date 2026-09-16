# [S15P21A503-590] 이벤트 카드 경기장·홈 표시를 목록 응답에 맞춘다 — 계획서

| 항목 | 내용 |
|---|---|
| **티켓** | [S15P21A503-590](https://ssafy.atlassian.net/browse/S15P21A503-590) |
| **브랜치** | `bugfix/S15P21A503-590-card-venue-home` (`develop` `a8a4a61` 착수 → `4e52284` 로 리베이스, §7) |
| **담당** | 임지영 |
| **상위 에픽** | [S15P21A503-521](https://ssafy.atlassian.net/browse/S15P21A503-521) `[DESIGN] 서비스 UX 흐름 및 UI 디자인 개선` |
| **레이블 · SP · 우선순위** | `FE` · 3 · **Medium** |

**완료 기준** (티켓 원문)

1. `BettingEvent` 타입·파서가 `game` 을 받고, 경기장은 `game.stadium`, 홈 판정은 `game` 으로 한다
2. 목업 어댑터가 BE 응답 모양으로 데이터를 만들어 같은 파서를 거친다
3. BE 연동 시(`.env` 를 `http` 로) 카드에 경기장과 홈 배지가 나오는 것을 확인한다

---

## 1. 왜 이 작업이 필요한가

카드의 두 칸이 **서버에 없는 자리를 보고 있다.** 목업이 그 자리를 채워 주고 있어서 지금은
화면이 멀쩡해 보이고, `VITE_BETTING_EVENTS_ADAPTER=http` 로 바꾸는 순간 **에러 하나 없이
두 정보가 사라진다.**

| | FE 가 찾는 곳 | BE 가 주는 곳 |
|---|---|---|
| 경기장 | `event.venue` (최상위 문자열) | `game.stadium` (`string \| null`) |
| 홈 표시 | `options[].isHome` | 없음. `game` 과 `optionIndex` 로 판정 |

`parseBettingEvent` 는 두 칸을 *"있으면 받는다"* 로 두었다. 없는 응답이 와도 안 죽는 대신,
**안 온 것과 원래 없는 것을 구분하지 못한다.** 결과는 `BettingEventCard.tsx:381` 의 `h-5`
줄이 전 카드에서 공백, 홈 배지 `H` 는 안 붙음이다.

### 1-1. 이 어긋남을 지금까지 못 잡은 이유

`MockBettingEventsAdapter.getAll` 이 **`BettingEventPage` 를 직접 조립해서 돌려준다.**
파서를 안 거치므로 목업은 "FE 타입에 있는 칸" 을 채울 수 있고, 그 칸이 서버에 있는지는
아무도 묻지 않는다. 상세(`MockPublicBettingEventsAdapter.getById`)는 이미
`parseBettingEventDetail` 을 거치고 있어서 이 문제가 목록 쪽에만 남았다.

목록 목업도 같은 파서를 거치게 하면, **같은 종류의 어긋남이 다음번에는 목업 단계에서 잡힌다.**
그게 완료 기준 2 의 실제 값어치다 — 완료 기준 3(http 로 눈으로 확인)은 BE 가 붙어야 되는데,
파서를 공유하면 목업 화면이 http 화면의 근사가 된다.

### 1-2. BE 의 홈/원정 규칙

`betting-events-page.response.dto.ts` 의 `game` 주석과 `kbo-games/event-creation.worker.ts`
가 같은 것을 말한다.

```ts
// event-creation.worker.ts:187,327
const labels = [game.awayTeam, game.homeTeam];
return `${month}/${day} ${game.awayTeam} vs ${game.homeTeam}`;
```

- **자동 생성 이벤트는** `optionIndex 0 = 원정`, `1 = 홈` 확정
- `game === null` (관리자 수동 생성)은 판정 근거가 없다 — `label` 이 자유 입력이라
  어느 쪽이 홈인지 알 방법이 없다. **지금처럼 배지 없이 둔다**
- 제목도 `원정 vs 홈` 순서이고, 팀 이름은 **축약명**(`한화`)이라 `label` 과 형식이 같다.
  배지를 제목 안에 끼우는 현재 로직(`title.indexOf(팀이름)`)은 그대로 통한다

---

## 2. 지금 상태

```
fe/src/features/betting-events/
├─ model/types.ts
│    BettingEventOption.isHome?     ← BE 에 없다. 지울 대상
│    BettingEvent.venue?            ← BE 에 없다. 지울 대상
│    BettingEvent.participantCount? ← BE 에 **있다**(필수). 주석만 낡았다
│    BettingEvent.game              ← 이미 받고 있다 (-580). 완료 기준 1 의 절반은 됐다
├─ api/publicBettingEventsApi.ts
│    parseOption        :111  isHome 수용
│    parseBettingEvent  :160  venue 수용 / :161 participantCount 수용
│    parseBettingEventPage        ← export 되어 있지 않다
├─ adapters/
│    mockBettingEventsAdapter.ts
│      withDerived  :137-149  venue·participantCount·isHome 을 얹는다
│                   :149      isHome: optionIndex === 0   ← **BE 와 반대다**
│      getAll       :445      BettingEventPage 를 직접 조립. 파서를 안 거친다
│    mockEventSeeds.ts
│      mockVenue / mockOptionLabel / MOCK_PAST_EVENTS  ← 전부 `0 = 홈` 전제
│    publicBettingEventsAdapter.ts
│      getById      ← 이미 parseBettingEventDetail 을 거친다. 바꿀 것 없다
└─ components/BettingEventCard.tsx
     TitleWithHomeBadge :102  options.find(o => o.isHome === true)
     경기장 줄          :381  {event.venue ?? ''}
```

🔴 **목업 세계가 BE 와 반대로 적혀 있다.** 목업은 제목이 `홈 vs 원정` 이고 `options[0]` 이
홈이다. BE 는 `원정 vs 홈` 이고 `options[1]` 이 홈이다. 이것이 **§6 열린 질문 Q1** 이다.

---

## 3. 무엇을 할 것인가

### 3-1. `model/types.ts` — 없는 칸을 지운다

| 칸 | 조치 | 이유 |
|---|---|---|
| `BettingEventOption.isHome?` | **삭제** | BE 에 없다. `game` 으로 판정한다 |
| `BettingEvent.venue?` | **삭제** | `game.stadium` 이 그 자리다 |
| `BettingEvent.participantCount?` | **주석만 갱신**, optional 유지 | BE 가 필수로 보낸다. 다만 필수로 올리면 이 칸 하나 때문에 목록 전체가 `TypeError` 로 죽는다 — 취소 상태값 철자 하나로 목록이 통째로 안 뜨던 일이 있었다. 화면은 이미 `undefined` 분기를 갖고 있다 |
| `BettingEventOption.poolShareBp?` | **주석만 갱신**, optional 유지 | 같은 이유. "목록 응답에는 아직 없다" 가 낡았다 (**Q2**) |

### 3-2. `api/publicBettingEventsApi.ts` — 파서에서 없는 칸을 뺀다

- `parseOption` 의 `isHome` 수용 제거
- `parseBettingEvent` 의 `venue` 수용 제거
- `participantCount`·`poolShareBp` 는 수용 유지하되 주석을 사실에 맞춘다
- `parseBettingEventPage` 를 **export** 한다 (목업이 쓴다)

### 3-3. `components/BettingEventCard.tsx` — `game` 으로 판정한다

```tsx
/**
 * 홈 선택지. **자동 생성 이벤트만 알 수 있다.**
 * 생성 워커가 labels = [awayTeam, homeTeam] 로 만들어 1 이 홈이다.
 * `game === null` 은 관리자 수동 생성이라 판정 근거가 없다.
 */
const HOME_OPTION_INDEX = 1
function homeOptionOf(event: BettingEvent): BettingEventOption | undefined {
  if (event.game === null) return undefined
  return event.options.find((option) => option.optionIndex === HOME_OPTION_INDEX)
}
```

- `TitleWithHomeBadge` 가 이 함수를 쓴다. **배지를 끼우는 로직은 그대로다** —
  제목 안에서 옵션 라벨의 팀 이름을 찾는 방식이 BE 데이터(축약명 통일)에서도 그대로 통한다
- 경기장 줄: `{event.venue ?? ''}` → `{event.game?.stadium ?? ''}`.
  `h-5` 로 자리를 지키는 것은 그대로 둔다 — `stadium` 은 정상적으로 `null` 이 오는 칸이라
  (수집 잡이 채우기 전 행) 없을 때 줄을 접으면 그 카드만 짧아진다
- 소비자가 이 파일 하나뿐이라 `lib/` 로 빼지 않는다 (코딩 규칙 7)

### 3-4. 목업이 BE 응답 모양을 만들고 파서를 거친다

`mockBettingEventsAdapter.ts`

- `withDerived` 반환 타입을 `BettingEvent` → **`unknown`(raw)** 으로 바꾼다.
  `venue`·`isHome` 을 얹던 두 줄이 사라진다
- `getAll` 이 조립한 페이지를 `parseBettingEventPage(...)` 에 통과시켜 돌려준다

  ```ts
  return parseBettingEventPage({
    items: ordered.slice(start, start + query.size).map(withDerived),
    page: query.page, size: query.size,
    totalElements: filtered.length,
    totalPages: Math.ceil(filtered.length / query.size),
  })
  ```

- `mockEventSeeds.mockVenue` 의 *"서버에 경기장 칸이 없어 목업이 대신 만든다 … 필드가 오면
  이 표를 지운다"* 주석을 갱신한다. 표는 남는다 — `mockGame` 이 `stadium` 을 채우는 데 쓴다

### 3-5. (Q1 이 (a) 로 결정될 때만) 목업의 홈/원정 순서를 BE 에 맞춘다

- `mockBettingEventsAdapter` 인라인 씨앗 7건: `title` 과 `options` 라벨 순서를 `원정 vs 홈` 으로
- `mockEventSeeds`: `mockEventTitle` → `${away} vs ${home}`, `mockOptionLabel` → `0` 이 원정
- `withDerived`/`mockGame`: `homeTeam` 을 `options[1]` 에서 뽑는다 (경기장도 따라온다)
- `mockClaimsAdapter.ts:127` 폴백 문구 `'원정 팀 승'` → `'홈 팀 승'` (인덱스 1 을 쓴다)
- `mockGameInfoAdapter.ts:152-157` 의 *"홈 vs 원정 규칙"* 주석과, 같은 자리에 적혀 있는
  **기존 어긋남 경고**(사전 정보 씨앗은 `58` 의 `away` 가 SSG)를 정리한다 — 이 변경으로
  그 어긋남이 저절로 해소된다

---

## 4. 검증

| # | 단계 | 확인 방법 |
|---|---|---|
| 1 | `pnpm --filter fe typecheck` | `venue`·`isHome` 을 참조하던 곳이 전부 잡힌다 |
| 2 | `pnpm --filter fe lint` | oxlint 통과 |
| 3 | `pnpm fe:build` | 통과 |
| 4 | dev 서버(mock) `/events` | 카드에 **경기장이 보인다**. 파서를 거쳤으므로 그 값은 `game.stadium` 에서 온 것이다 |
| 5 | 같은 화면 | 홈 팀 이름 뒤에 `H` 배지. **59번(`game === null`)에는 배지가 없다** |
| 6 | 같은 화면 | 목록 전체가 뜬다 — 파서가 목업 데이터를 거절하지 않는다 (`53` 취소 이벤트 포함) |
| 7 | `/events/57` 상세 | 상세 경로도 그대로 뜬다 (같은 목업을 원본으로 쓴다) |
| 8 | 375px | 카드 높이가 들쭉날쭉하지 않다 (`h-5` 유지 확인) |

**완료 기준 3 은 이 티켓에서 못 채운다.** BE 목록 API 가 아직 없다(티켓을 지금 하는 이유).
대신 4·5·6 이 그 근사다 — 목업이 BE DTO 모양을 만들고 실서버와 **같은 파서**를 거치므로,
http 로 바꿨을 때 달라지는 것은 데이터 출처뿐이다. 결과 문서에 남은 위험으로 명시한다.

---

## 5. 하지 않을 것

- **목록 목업에 `pool`·`oddsBlockNumber` 를 싣지 않는다.** BE 목록 DTO 에는 있지만 FE 목록
  파서가 보지 않는 칸이라 검증 이득이 없다. `pool` 은 상세 경로(`toDetailShape`)가 이미 얹는다
- **`participantCount`·`poolShareBp` 를 필수로 올리지 않는다.** §3-1 참고
- **관리자 목록 목업이 `game` 을 싣는 것**을 고치지 않는다. 관리자 http 파서는 항상 `null` 을
  실으므로 목업과 갈린다 — 이 티켓이 만든 차이가 아니고, 관리자 화면은 `game` 을 쓰지 않는다.
  보고만 한다
- **`AdminBettingEventCard` 를 건드리지 않는다.** 공개 카드와 별개 파일이다
- **BE 요청 문서(`betting-events-list-card-fields.md`)를 지우지 않는다.** 요청 이력이다

---

## 6. 열린 질문 — **2026-09-16 결정 완료**

### Q1. 🔴 목업의 홈/원정 순서를 BE 에 맞춰 뒤집을까? → **(a) 뒤집는다**

목업 세계와 BE 가 **반대**다.

| | 제목 | `options[0]` | `options[1]` |
|---|---|---|---|
| 목업 (현재) | `한화 이글스 vs 롯데 자이언츠` | 홈 (한화) | 원정 (롯데) |
| BE (실제) | `9/5 한화 vs 롯데` | **원정** (한화) | **홈** (롯데) |

**(a) 뒤집는다 — 권장**

목업이 BE 와 같은 세계를 말하게 된다. 안 뒤집으면 §4 의 검증 5 가 **거짓말이 된다** —
화면에는 `H` 가 붙지만 그 배지는 목업에서 원정 팀 위에 앉는다. 이 티켓의 목적이
*"목업으로 BE 어긋남을 미리 잡는 것"* 인데, 목업이 계속 거짓을 말하면 그 목적이 사라진다.

덤: `mockGameInfoAdapter` 가 *"사전 정보 씨앗은 반대로 적혀 있다. 원래 있던 어긋남이라
건드리지 않았다"* 고 적어 둔 기존 문제가 저절로 해소된다 (사전 정보 쪽이 이미 BE 규칙이다).

값: §3-5 의 파일 4개를 더 건드린다. 화면 로직이 아니라 **목업 데이터의 순서**만 바뀐다.

**(b) 안 뒤집는다**

이 티켓을 §3-1~3-4 로 끝낸다. 대신 목업 화면의 `H` 배지가 틀린 팀에 붙고, 그것을 아는
사람만 아는 상태로 남는다. 별도 티켓으로 미룬다.

### Q2. `poolShareBp` 주석도 함께 갱신할까? → **함께 고친다**

BE 목록 DTO 에 `poolShareBp` 가 **필수로 들어와 있다.** FE 주석은 아직 *"목록 응답에는 아직
없다. BE 에 요청해 둔 상태"* 라고 적혀 있다. 코드 동작은 그대로 맞고(있으면 받는다) 주석만
낡았다.

바로 옆 줄이고 같은 종류의 낡은 주석이라 **함께 고치는 것을 권한다.** 범위를 엄격히 보면
티켓 밖이므로 확인을 받는다.

### Q3. http 모드 확인을 이 티켓에서 할 수 있나? → **못 한다. 결과 문서에 미검증으로 남긴다**

BE 목록 API 가 로컬에서 기동 가능한 상태인지 모른다. 가능하다면 완료 기준 3 을 이 티켓에서
채우고, 아니라면 결과 문서에 **미검증**으로 남긴다.

---

## 7. 리베이스 후 추가된 범위 — 2026-09-16

작업 도중 `develop` 이 21커밋 앞서 갔다. 리베이스는 충돌 없이 됐지만
**[S15P21A503-631]** (`[FE] 베팅 이벤트 목록 홈팀·원정팀 선택`, 같은 날 머지)이 이 티켓과
**정반대 가정**을 갖고 있었다. 사용자 확인을 받고 이 티켓에서 함께 고친다.

### 7-1. `-631` 문제 ① — 홈/원정이 반대다

`PublicEventList.tsx` 의 주석이 *"제목에서 `vs` 앞에 있는 팀이 홈"* 이라고 적고 그대로
`q` 를 만든다. BE 는 `${awayTeam} vs ${homeTeam}` 이라 **`vs` 뒤가 홈**이다.

눈으로 확인한 결과 — 홈팀 `키움` 을 고르면 나온 4건이 전부 **키움 원정경기**였고, `H` 배지가
상대 팀에 붙어 있었다. 한 화면에서 필터 라벨과 배지가 반대말을 한다.

**고칠 것**: `buildTeamQuery` · `parseTeamPair` 의 앞뒤를 바꾼다.
홈 → `vs {팀}`, 원정 → `{팀} vs`, 둘 다 → `{원정} vs {홈}`.

### 7-2. `-631` 문제 ② — `q` 에 정식명을 싣는다

`buildTeamQuery` 가 `키움 히어로즈 vs` 를 보내는데 **BE 제목의 팀 이름은 축약명**이다
(`10/2 SSG vs 키움`). BE 가 붙는 날 **팀 필터가 항상 0건**이 된다. `-590` 과 같은 종류다.

`KBO_TEAMS` 주석은 *"축약명을 그대로 `q` 로 보낸다"* 라고 적혀 있는데 코드는 `.label` 을
쓴다 — 주석과 코드가 갈렸다.

**고칠 것**: `value`(축약명)를 보낸다.

### 7-3. 그 결과 목업 제목도 BE 형식이 된다

축약명으로 `q` 를 보내면 **목업 제목이 정식명인 한 목업에서 0건**이 된다. 목업 제목을
BE 형식 `M/D {원정} vs {홈}` 으로 맞춘다 (`event-creation.worker.ts:327` 과 같은 식).

| | 전 | 후 |
|---|---|---|
| 자동 생성분 | `SSG 랜더스 vs 키움 히어로즈` | `10/2 SSG vs 키움` |
| 수동 생성분(59, `game === null`) | `한화 이글스 vs 롯데 자이언츠` | **그대로** — 관리자 자유 입력 |

딸려 오는 것:

- **홈 배지 기준을 `game.homeTeam` 으로 바꾼다.** 제목이 축약명이라 옵션 라벨
  (`키움 히어로즈 승`)로는 제목에서 못 찾는다. 그러면 `homeOptionOf` 는 쓰는 곳이 없어져
  지운다 — `optionIndex 1 = 홈` 규칙은 파서·목업 주석에 남긴다
- `mockEventTitle` 이 날짜를 알아야 해서 `mockPastGameDate`·`buildMockEventTitle` 을
  씨앗 파일로 올린다
- `mockBetsAdapter`(53~57 하드코딩 제목)·`mockClaimsAdapter`(56)·`mockGameInfoAdapter`
  (문서 표)가 같은 제목을 들고 있어 함께 맞춘다

### 7-4. 하지 않을 것 (추가)

- **선택지 라벨은 안 바꾼다.** BE 는 `키움` 인데 목업은 `키움 히어로즈 승` 이다. 화면이
  `teamNameOf` 로 `승` 을 떼고 쓰므로 양쪽 다 견디고, **이 형식에 달린 조건이 없다.**
  바꾸면 8개 화면의 표시 문구가 전부 바뀐다 — 값에 비해 범위가 크다
- **`mockStalePendingItems` 의 제목은 안 바꾼다.** 관리자 대기 줄이고, 그 목록에는 필터가
  없다. 실서버에서도 자동·수동 제목이 섞이는 자리다
