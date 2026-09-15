# [S15P21A503-580] 이벤트 상세 응답의 AI 계약 변경 반영 — 계획서

| 항목 | 내용 |
|---|---|
| **티켓** | [S15P21A503-580](https://ssafy.atlassian.net/browse/S15P21A503-580) |
| **브랜치** | `fix/S15P21A503-580-event-detail-game-field` (`develop` `dc807fc` 기준) |
| **담당** | 이현우 |
| **상위 에픽** | [S15P21A503-93](https://ssafy.atlassian.net/browse/S15P21A503-93) `[DEV] 1.3 배팅 상세 정보` |
| **레이블 · SP · 우선순위** | `FE` · 2 · **High** |
| **막고 있는 것** | [`-581`](https://ssafy.atlassian.net/browse/S15P21A503-581) 실시간 중계 · [`-582`](https://ssafy.atlassian.net/browse/S15P21A503-582) 사후 정보 |

**완료 기준** (티켓 원문)

1. 상세 응답의 `game` 을 파싱해 모델에 싣는다
2. `game` 이 null 인 이벤트에서 사전 정보 영역이 그려지지 않는다
3. 죽은 `aiSummary` 를 타입·파서·목업에서 제거한다
4. 목업 어댑터가 `game` 이 있는 이벤트와 없는 이벤트를 모두 제공한다

---

## 1. 왜 이 작업이 필요한가

**BE 가 계약을 바꿨는데 프론트가 따라가지 않았습니다.** [`-492`](https://ssafy.atlassian.net/browse/S15P21A503-492)
가 상세 응답에서 `aiSummary` 를 빼고 `game` 을 넣었습니다.

### 1-1. 지금 이미 잘못 동작한다

**① 없는 필드를 읽고 있다**

```ts
// publicBettingEventsApi.ts:101 · adminBettingEventsApi.ts:186
aiSummary: typeof value.aiSummary === 'string' ? value.aiSummary : null,
```

`be/src` 전체에 `aiSummary` 가 **0 건**입니다. 항상 `null` 이 들어오고, **그리는 컴포넌트도
없습니다**(`*.tsx` grep 0 건). 타입 1 · 파서 2 · 목업 8 곳에 죽은 배선만 남아 있습니다.

**② 사전 정보 영역이 조건 없이 그려진다**

`PublicEventDetail.tsx:152` 이 `<PregameBriefPanel eventId={id} />` 를 무조건 렌더합니다.
그런데 BE 는 이렇게 정해 두었습니다.

```ts
// betting-event-detail.response.dto.ts:138-139
// game === null   관리자가 손으로 만든 이벤트다. AI 영역 넷을 아예 그리지 않는다
// game !== null   자동 생성 이벤트다
```

**관리자가 손으로 만든 이벤트에서도 영역이 뜨고 404 를 받습니다.** 지금은 그 404 가
`PREGAME_BRIEF_NOT_READY` 처리에 걸려 "준비 중" 으로 보이는데, **"아직 안 만들어졌다" 와
"이 이벤트에는 애초에 없다" 는 다른 상태**입니다. 전자는 기다리면 되고 후자는 영원히 안
생깁니다.

### 1-2. 이것이 `-581`·`-582` 의 전제다

중계·사후 영역도 같은 `game` 으로 그릴지 정합니다. 여기서 한 번 세워 두면 두 티켓은 각자의
API 만 붙이면 됩니다.

---

## 2. 현재 상태

### 2-1. BE 가 주는 `game`

```ts
// BettingEventGameDto
id: string          // kbo_games.id (BigInt 라 문자열). 사전 정보 응답의 gameId 와 같은 값
gameDate: string    // '2026-09-11'
startsAt: string    // 실제 시작 시각 (ISO 8601 UTC)
awayTeam: string    // '한화'
homeTeam: string
status: KboGameStatus
stadium: string | null
```

### 2-2. 🔴 `KboGameStatus` 에 "진행 중" 이 없다

```ts
// packages/shared/src/statuses.ts:143
export const KBO_GAME_STATUSES = ['SCHEDULED', 'FINISHED', 'CANCELLED'] as const;
```

**셋뿐입니다.** 그래서 `status` 만으로는 *"지금 경기 중"* 을 알 수 없습니다.

이 티켓에서는 문제가 없습니다 — 사전/사후는 `SCHEDULED`/`FINISHED` 로 갈립니다. 하지만
**`-581`(실시간 중계)은 이 값으로 판정할 수 없습니다.** `startsAt` 과 현재 시각을 함께 봐야
하거나 `/relay` 응답이 알려줘야 합니다.

**`-581` 착수 전에 정해야 할 사항**으로 넘깁니다. 이 계획서에 적어 두는 이유는 그때 다시
발견하지 않게 하려는 것입니다.

---

## 3. 무엇을 할 것인가

| 파일 | 변경 |
|---|---|
| `fe/src/features/betting-events/model/types.ts` | `game` 타입 추가, `aiSummary` 제거 |
| `…/api/publicBettingEventsApi.ts` | `game` 파싱, `aiSummary` 제거 |
| `…/api/adminBettingEventsApi.ts` | 〃 |
| `…/adapters/mockBettingEventsAdapter.ts` | `game` 있는 것·없는 것 둘 다, `aiSummary` 제거 |
| `…/components/PublicEventDetail.tsx` | `game !== null` 일 때만 사전 정보 영역 |

### 3-1. 파싱은 기존 방식을 따른다

이 저장소의 파서는 **런타임 검증을 직접 씁니다**(zod 등을 쓰지 않음). 주변 코드와 같은 모양을
유지합니다 — `typeof value.x === 'string' ? … : null` 형태.

`game` 은 객체이므로 **필드가 하나라도 빠지면 `null` 로 떨어뜨립니다.** 반쯤 채워진 객체를
내려보내면 화면이 `undefined` 를 그립니다.

### 3-2. `stadium` 만 nullable 이다

BE DTO 에서 `stadium` 은 `string | null`, 나머지는 필수입니다. 그 구분을 타입에 그대로
옮깁니다.

### 3-3. 사전 영역 조건

```tsx
{event.game !== null && <PregameBriefPanel eventId={id} />}
```

**`status` 로는 거르지 않습니다.** 이 티켓의 완료 기준은 `game === null` 뿐이고, *"종료된
경기에 사전 정보를 보여줄 것인가"* 는 별개 판단입니다 — 지금 동작을 바꾸지 않습니다.

### 3-4. 목업

목업 이벤트 중 **최소 하나는 `game: null`** 로 둡니다. 그러지 않으면 완료 기준 2 를 목업
어댑터로 확인할 수 없습니다.

---

## 4. 검증

| # | 단계 | 확인 |
|---|---|---|
| 1 | `grep -rn "aiSummary" fe/src` | **0 건** (완료 기준 3) |
| 2 | 목업으로 `/events/:id` | `game` 있는 이벤트 → 사전 영역 보임 |
| 3 | 목업으로 `game: null` 이벤트 | **사전 영역이 없다** (완료 기준 2·4) |
| 4 | http 어댑터로 실서버 상세 | `game` 이 모델에 실린다 (완료 기준 1) |
| 5 | `pnpm lint` · `pnpm --filter fe typecheck` | 통과 |

2·3 은 **목업만으로 확인됩니다** — BE 를 띄우지 않아도 됩니다. 4 는 BE 가 필요합니다.

단위 테스트는 쓰지 않습니다 — `fe/` 에 러너가 없습니다(`-561` 결과 문서 §3-4).

---

## 5. 하지 않을 것

- **중계·사후 영역을 만들지 않는다** — `-581`·`-582` 다
- **`game.status` 로 사전 영역을 거르지 않는다** (§3-3). 별개 판단이다
- **BE 를 건드리지 않는다**
- **`PregameBriefPanel` 내부를 고치지 않는다.** 바깥에서 그릴지 말지만 정한다
- **`-323` 이 만든 대칭 표시 로직을 손대지 않는다**

---

## 6. 열린 질문

1. **`game.status === 'CANCELLED'` 인 이벤트는 어떻게 하나?** 취소된 경기에 AI 영역을 그릴
   이유가 없어 보이지만, BE 주석은 `null` 여부만 말합니다. **이번에는 `null` 만 보고, 취소
   처리는 `-582` 에서 사후 정보와 함께 판단**하는 것을 제안합니다.
2. **관리자 상세(`adminBettingEventsApi`)도 `game` 이 필요한가?** 파싱은 같이 고치겠지만,
   관리자 화면에 AI 영역이 없어 **쓰는 곳은 생기지 않습니다.** 그래도 타입 일관성을 위해
   넣는 쪽을 제안합니다.

---

> ⛔ 여기서 멈춥니다. §6 을 확인해 주시면 구현을 시작하겠습니다.
