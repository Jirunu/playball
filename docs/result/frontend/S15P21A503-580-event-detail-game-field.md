# [S15P21A503-580] 이벤트 상세 응답의 AI 계약 변경 반영 — 결과

| 항목 | 내용 |
|---|---|
| **티켓** | [S15P21A503-580](https://ssafy.atlassian.net/browse/S15P21A503-580) |
| **브랜치** | `fix/S15P21A503-580-event-detail-game-field` (`develop` `dc807fc` 기준) |
| **계획서** | [`S15P21A503-580-event-detail-game-field.md`](../../plan/frontend/S15P21A503-580-event-detail-game-field.md) |
| **담당** | 이현우 |
| **상위 에픽** | [S15P21A503-93](https://ssafy.atlassian.net/browse/S15P21A503-93) `[DEV] 1.3 배팅 상세 정보` |
| **막고 있던 것** | [`-581`](https://ssafy.atlassian.net/browse/S15P21A503-581) 실시간 중계 · [`-582`](https://ssafy.atlassian.net/browse/S15P21A503-582) 사후 정보 |

**한 줄 결과**: BE 가 `aiSummary` 를 빼고 `game` 을 넣은 계약 변경([`-492`](https://ssafy.atlassian.net/browse/S15P21A503-492))을
프론트가 따라갔다. 죽은 배선 11 곳을 걷어내고, AI 영역을 그릴지 정하는 기준을 세웠다.

---

## §0. 무엇이 문제였나

**BE 가 계약을 바꿨는데 프론트가 따라가지 않았다.** 그래서 두 가지가 이미 잘못 돌고 있었다.

### 0-1. 없는 필드를 읽고 있었다

```ts
// publicBettingEventsApi.ts:101 · adminBettingEventsApi.ts:186  (수정 전)
aiSummary: typeof value.aiSummary === 'string' ? value.aiSummary : null,
```

`be/src` 전체에 `aiSummary` 가 **0 건**이다. 항상 `null` 이 들어왔고 **그리는 컴포넌트도
없었다.** 타입 1 · 파서 2 · 목업 8 곳에 죽은 배선만 남아 있었다.

### 0-2. 🔴 사전 정보 영역이 조건 없이 그려졌다

BE 는 이렇게 정해 두었다.

```ts
// betting-event-detail.response.dto.ts:138-139
// game === null   관리자가 손으로 만든 이벤트다. AI 영역 넷을 아예 그리지 않는다
// game !== null   자동 생성 이벤트다
```

그런데 화면은 `<PregameBriefPanel eventId={id} />` 를 무조건 렌더했다. **관리자가 손으로 만든
이벤트에서도 영역이 뜨고 404 를 받았다.**

그 404 가 `PREGAME_BRIEF_NOT_READY` 처리에 걸려 *"준비 중"* 으로 보였는데, **두 상태는 다르다.**

| 상태 | 뜻 | 기다리면 |
|---|---|---|
| `PREGAME_BRIEF_NOT_READY` | 자동 생성 이벤트인데 아직 안 채워짐 | 생긴다 |
| `game === null` | **이 이벤트에는 애초에 없다** | 🔴 **영영 안 생긴다** |

---

## §1. 구조 — 바뀐 것

| 파일 | 변경 |
|---|---|
| `…/model/types.ts` | `BettingEventGame` 타입 추가, `aiSummary` 제거 |
| `…/api/publicBettingEventsApi.ts` | `game` 파싱, `aiSummary` 제거 |
| `…/api/adminBettingEventsApi.ts` | 〃 |
| `…/adapters/mockBettingEventsAdapter.ts` | 시드에 `gameStatus`, `game` 파생, `aiSummary` 제거 |
| `…/components/PublicEventDetail.tsx` | `game !== null` 일 때만 사전 정보 영역 |

### 1-1. `game` 이 담는 것

```ts
id: string          // kbo_games.id (BigInt 라 문자열). 사전 정보 응답의 gameId 와 같은 값
gameDate: string    // '2026-09-11' — 중복 방지 키라 우천으로 startsAt 이 밀려도 안 변한다
startsAt: string    // 실제 시작 시각 (ISO 8601 UTC)
awayTeam: string
homeTeam: string
status: 'SCHEDULED' | 'FINISHED' | 'CANCELLED'
stadium: string | null
```

`stadium` 만 nullable 이다. BE DTO 의 구분을 그대로 옮겼다.

---

## §2. 코드 — 왜 이렇게 썼나

### 2-1. 🔴 `game` 은 반쯤 채워지면 통째로 `null` 이다

이 저장소의 파서는 zod 를 쓰지 않고 런타임 검증을 직접 쓴다. `game` 은 객체이므로 **필수 필드가
하나라도 빠지거나 타입이 다르면 객체 전체를 `null` 로 떨어뜨린다.**

반쯤 채워진 객체를 내려보내면 화면이 `undefined` 를 그린다. 그리고 이 값은 **AI 영역을 그릴지
정하는 기준**이라, 믿을 수 없는 값을 통과시키면 그 판정이 통째로 흔들린다.

### 2-2. 목업은 `game` 을 **파생**시킨다

시드에는 `gameStatus` 만 두고 `game` 객체를 그 자리에서 만든다.

```ts
// mockBettingEventsAdapter.ts:144
game: gameStatus === null ? null : mockGame(event, homeTeam, awayTeam, gameStatus),
```

이벤트마다 `game` 객체를 손으로 적으면 팀명·날짜가 이벤트 본문과 어긋나기 쉽다. 파생시키면
**구조적으로 어긋날 수 없다.**

목록에서 **하나(`id: '59'`, 한화 vs 롯데)만 `gameStatus: null`** 이다. 그 이벤트가 완료 기준 2
를 목업만으로 확인하는 수단이다.

### 2-3. `status` 로는 거르지 않는다

```tsx
{state.event.game !== null && <PregameBriefPanel eventId={id} />}
```

**이 티켓의 조건은 `null` 여부뿐이다.** *"종료·취소된 경기에 사전 정보를 보여줄 것인가"* 는
별개 판단이고, 지금 동작을 바꾸지 않았다. 그 이유를 코드 주석에 남겼다.

### 2-4. 🔴 `KboGameStatus` 에 "진행 중" 이 없다

```ts
// packages/shared/src/statuses.ts:143
export const KBO_GAME_STATUSES = ['SCHEDULED', 'FINISHED', 'CANCELLED'] as const;
```

**셋뿐이다.** 이 티켓에는 영향이 없다 — 사전/사후는 `SCHEDULED`/`FINISHED` 로 갈린다.

**하지만 `-581`(실시간 중계)은 이 값으로 판정할 수 없다.** `startsAt` 과 현재 시각을 함께 보거나
`/relay` 응답이 알려줘야 한다. **그 티켓 착수 전에 정할 사항**이며, 여기 적어 두는 이유는 그때
다시 발견하지 않게 하려는 것이다.

---

## §3. 검증 결과

| # | 확인 | 결과 |
|---|---|---|
| 1 | `grep -rn "aiSummary" fe/src` | **0 건** (완료 기준 3) |
| 2 | `pnpm --filter fe lint` (oxlint) | 통과 |
| 3 | `pnpm --filter fe typecheck` (`tsc -b`) | 통과 |
| 4 | 목업에 `game` 없는 이벤트 | `id: '59'` 하나 (완료 기준 4) |
| 5 | 화면 조건 | `game !== null` 일 때만 렌더 — 코드로 확인 |

### 3-1. 화면 확인 (목업, BE 불필요)

`fe/.env` 를 `.env.example`(전부 mock)로 두고 FE 만 띄워 확인한다.

| URL | 기대 |
|---|---|
| `/events/58` | 사전 정보 영역 **보임** |
| `/events/59` | 영역 **없음** (한화 vs 롯데 — `gameStatus: null`) |

> ⚠️ 라우트가 200 을 주는 것만으로는 아무것도 증명하지 못한다. SPA 라 모든 경로가
> `index.html` 을 돌려준다. **두 화면을 눈으로 비교해야 한다.**

### 3-2. 단위 테스트

**쓰지 않았다.** `fe/` 에 테스트가 0 개이고 러너도 없다(`-561` 결과 문서 §3-4와 같은 이유).

---

## §4. 아직 안 끝난 것 · 남은 위험

### 4-1. 관리자 API 의 `game` 은 쓰는 곳이 없다

`adminBettingEventsApi` 에도 파싱을 넣었지만 **관리자 화면에 AI 영역이 없어 소비처가 생기지
않는다.** 타입 일관성을 위한 선택이다(사용자 승인). 쓰이지 않는 코드가 하나 생긴 셈이고,
관리자 화면에 AI 영역을 넣을 계획이 없다면 나중에 덜어낼 수 있다.

### 4-2. `CANCELLED` 이벤트의 AI 영역은 판단하지 않았다

취소된 경기에도 `game` 이 `null` 이 아니면 사전 정보 영역이 그려진다. 취소 경기에 사전 정보를
보여줄 이유가 없어 보이지만 **BE 주석은 `null` 여부만 말한다.** `-582`(사후 정보)에서 사후
표시와 함께 판단하기로 했다.

### 4-3. 중계·사후 영역은 이 티켓에 없다

`-581`·`-582` 다. 이 티켓은 그 둘이 딛고 설 기준(`game`)만 세웠다.
