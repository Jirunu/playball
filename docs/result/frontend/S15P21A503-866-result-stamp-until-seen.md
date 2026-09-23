# [FE] 추첨 결과 스티커를 확인 전에만 붙이기 — 결과

| | |
|---|---|
| 티켓 | [S15P21A503-866](https://ssafy.atlassian.net/browse/S15P21A503-866) |
| 브랜치 | `feature/S15P21A503-866-result-stamp-until-seen` (`develop` `91bf1375` 기준) |
| 계획서 | [`docs/plan/frontend/S15P21A503-866-result-stamp-until-seen.md`](../../plan/frontend/S15P21A503-866-result-stamp-until-seen.md) |
| 담당 | 임지영 (FE) |
| 결과 | `결과 확인 →` 스티커를 **아직 결과를 안 본 사람에게만** 붙인다. 본 뒤에는 그 자리에 당락이 온다. 응모 목록·내 응모 두 화면 모두. **요청은 한 건도 늘지 않았다.** |

---

## 0. 용어

| 말 | 뜻 |
|---|---|
| **스티커** | 추첨이 끝난 카드에 비스듬히 얹히는 라임 원. `결과 확인 →` (`-718` 이 만들었다) |
| **봤다** | 그 이벤트의 **결과 페이지(`/raffles/:id/result`)** 를 열어 결과를 실제로 받았다 |
| **당락** | 당첨(`isWinner: true`) · 낙첨(`false`) · 아직 모름(`null`) |
| **미참여** | 로그인은 했지만 그 이벤트에 응모권을 안 넣었다 (`isEntered: false`) |

## 1. 구조 — 무엇이 어디에 생겼는가

```
fe/src/features/raffle-events/
├─ lib/resultSeen.ts                    ← 새 파일. "봤나" + 그때 본 당락 (localStorage)
├─ components/RaffleResultStamp.tsx     ← 새 파일. RaffleCard 안에 있던 스티커를 뺐다
├─ components/RaffleResultPage.tsx        결과를 받으면 적어 둔다
├─ components/RaffleCard.tsx              스티커 판정 분리 + 본 뒤 결과 문구
├─ components/RaffleListPage.tsx          캐시를 한 번 읽어 카드에 내려 준다
└─ index.ts                               스티커 · readSeenResults · SeenResult 를 내보낸다

fe/src/features/raffle-entries/
└─ components/MyRafflesPage.tsx           안 봤으면 스티커, 봤으면 지금처럼 결과
```

### 1-1. 값이 흐르는 길

```
          ┌──────────────────────┐
          │  RaffleResultPage    │  결과를 받았다 (myResult)
          └──────────┬───────────┘
                     │ markResultSeen(userId, eventId, { isEntered, isWinner, prizeName })
                     ▼
   localStorage  playball:raffleResultSeen:<userId>
                     │ readSeenResults(userId)
        ┌────────────┴────────────┐
        ▼                         ▼
  RaffleListPage            MyRafflesPage
   (당락까지 읽는다)          ("봤나" 만 읽는다 — 당락은 서버 값)
        │                         │
        ▼                         ▼
   RaffleCard                EntryCard
```

### 1-2. 🔴 왜 저장하나 — 목록은 당락을 모른다

| 응답 | 당락 |
|---|---|
| `RaffleEvent` (목록·상세) | **없다.** `myEntries` 만 있다 |
| `MyRaffleEntry` (내 응모 내역) | `isWinner` · `prizeName` 있다 |
| `RaffleResult` (결과 페이지) | `myResult` 에 전부 있다 |

목록에서 결과를 그리려면 값이 필요한데, 카드마다 결과 API 를 부르면 20건짜리 목록에 요청이
20개 붙는다. 대신 **결과 페이지가 이미 화면에 그린 값을 그 자리에서 적어 둔다** — 사용자가
이미 본 것만 다시 보여주는 것이라 **요청이 한 건도 늘지 않는다.** 추첨은 되돌아가지 않으므로
이 값이 낡을 일도 없다.

### 1-3. 화면이 갈리는 표

| 이벤트 | 봤나 | 응모 목록 카드 | 내 응모 카드 |
|---|---|---|---|
| `OPEN`·`CLOSED` | — | 지금 그대로 | 지금 그대로 |
| `DRAWN` | 아직 | **스티커** (마감 시각 줄 숨김) | **스티커** (`결과 보기 →` 숨김) |
| `DRAWN` + 참여 + 당첨 | 봤음 | `🎉 당첨 — {상품}` | `🎉 당첨 — {상품}` |
| `DRAWN` + 참여 + 낙첨 | 봤음 | `아쉽게 안 됐어요.` | `아쉽게 안 됐어요.` |
| `DRAWN` + **미참여** | 봤음 | **결과를 말하지 않는다** (평소 카드) | (내 응모에는 안 나온다) |

**카드 목적지는 안 바뀐다.** 본 뒤에도 추첨 완료 카드는 결과 화면으로 간다 — 거두는 것은
"가서 봐라" 라는 부름이지 갈 곳이 아니다.

## 2. 코드 — 파일별로

### 2-1. `lib/resultSeen.ts` — 저장소

```ts
export type SeenResult = { isEntered: boolean; isWinner: boolean; prizeName: string | null }
export function readSeenResults(userId: string | null): Record<string, SeenResult>
export function markResultSeen(userId: string, eventId: string, seen: SeenResult): void
```

- 🔴 **키를 `userId` 로 나눈다** (`playball:raffleResultSeen:<userId>`). 안 나누면 한
  브라우저를 같이 쓰는 다른 계정에게 **남의 당락**이 보인다
- 🔴 **`isEntered` 를 함께 적는다.** 미참여자에게 `아쉽게 안 됐어요` 는 거짓이다 — 카드는
  이 값으로 "결과 문구를 쓸지" 를 가른다
- 접두사 `playball:` 은 `app/api/authToken.ts` 와 같은 이유다 — `localhost:5173` 저장소를
  다른 프로젝트와 공유한다
- **읽기·쓰기를 전부 `try/catch`** 로 감싼다. 사파리 프라이빗 모드에서는 접근 자체가 던지는데,
  여기서 던지면 응모 목록이 통째로 죽는다. 못 읽으면 "안 봤다" 로 떨어진다
- **저장된 값의 모양을 확인한다.** 사용자가 직접 고칠 수 있는 자리라, 깨진 줄은 버리고
  성한 줄만 쓴다
- `lib/` 이라 아무것도 import 하지 않는다 (코드 규칙 5). `userId` 는 부르는 쪽이 넣는다

### 2-2. `components/RaffleResultStamp.tsx` — 스티커를 파일로 뺐다

`RaffleCard` 안의 지역 컴포넌트를 **그대로 옮겼다. 내용은 한 글자도 안 고쳤다.** 두 화면이
같은 스티커를 써야 하는데 베끼면 원 크기·각도·파문 주기·`prefers-reduced-motion` 처리·
글자 보정(`pb-*`)까지 여덟 군데가 갈라진다.

### 2-3. `RaffleResultPage.tsx` — 적는 쪽

🔴 **조회 effect 안이 아니라 별도 effect 다.**

```tsx
useEffect(() => {
  if (userId === null || loaded === null || loaded.state.kind !== 'ready') return
  const { result } = loaded.state
  if (result.myResult === null) return
  markResultSeen(userId, result.id, { … })
}, [userId, loaded])
```

이 화면은 **가드가 없어서 세션 조회가 결과 응답보다 늦게 끝날 수 있다.** 조회 안에서 적으면
그때 `userId` 가 아직 `null` 이라 조용히 건너뛰고, **사용자는 결과를 봤는데 스티커가 그대로
남는다.** 세션이 확인되면 이 effect 가 다시 돈다.

404·409(추첨 전)·오류에는 적지 않는다 — 볼 결과가 없었다.

### 2-4. `RaffleCard.tsx` — 한 값이 둘로 나뉜다

원래 `showResult` 하나가 셋을 갈랐다 (스티커 · 목적지 · 마감 시각 줄). `-718` 이
*"여러 곳에서 각자 판정하면 스티커를 보여주면서 상세로 보내는 카드가 생긴다"* 며 하나로 모은
자리다. 스티커만 조건이 달라져 둘이 되는데, **같은 자리에서 나란히 만들어** 그 어긋남이
다시 생기지 않게 했다.

```tsx
const drawn = event.status === 'DRAWN'          // 목적지
const showStamp = drawn && seenResult === undefined   // 스티커 · 마감 시각 줄
```

`panelLine` 앞에 결과 분기를 한 겹 얹었다. **미참여는 흘려보낸다** — 아래 평소 문구로 떨어져
끝난 이벤트면 아무것도 안 그린다.

**카드가 `localStorage` 를 직접 읽지 않는다.** `RaffleListPage` 가 한 번 읽어 `seenResult` 로
내려 준다 — `now` 를 내려 주는 것과 같은 이유로, 카드마다 읽으면 한 화면에 저장소 접근이
20번 생긴다.

### 2-5. `MyRafflesPage.tsx` — 스티커를 얹는다

```tsx
const showStamp = drawn && !seen
```

🔴 **여기서는 캐시의 당락을 쓰지 않는다.** 서버가 준 `isWinner` 가 정본이고, 캐시는 "봤나"
판정에만 쓴다.

스티커가 붙을 때 **두 가지를 뺀다** — 결과 문구(스티커가 할 일을 뺏는다)와 오른쪽 아래
`결과 보기 →`(스티커가 그 자리를 덮어 잘린 글자만 남는다). 응모 목록 카드가 마감 시각
줄에서 같은 선택을 했다.

## 3. 검증 결과

목업 · 계정 `yebin`(user_001) · 픽스처의 추첨 완료 5건.

| # | 확인한 것 | 결과 |
|---|---|---|
| 1 | 처음 상태 | ✅ 목록의 추첨 완료 5건 **전부** 스티커. 추첨 전 3건은 없음. `localStorage` 비어 있음 |
| 2 | 당첨(8) 확인 후 | ✅ 스티커 사라지고 `🎉 당첨 — 올스타전 프리미엄석 2매` |
| 3 | 낙첨(9) 확인 후 | ✅ `아쉽게 안 됐어요.` |
| 4 | **미참여(7) 확인 후** | ✅ 스티커만 사라지고 **결과를 말하지 않는다** (패널 없음) |
| 5 | 마감 시각 줄 | ✅ 스티커가 사라진 카드에 `응모 마감 …` 이 되살아남 |
| 6 | 목적지 | ✅ 본 뒤에도 `/raffles/8/result` |
| 7 | 추첨 전 | ✅ 12·11·10 카드 문구·링크 그대로 |
| 8 | 내 응모 화면 | ✅ 9·8 은 결과 문구, 6(안 봄)은 스티커, 10(`CLOSED`)은 `추첨을 기다리는 중` |
| 9 | 저장된 값 | ✅ 아래 §3-1 |
| 10 | 비로그인 | ✅ 로그아웃 상태로 결과(6)를 봐도 **기록 없음**, 목록에 스티커 5건 그대로 |
| 11 | **계정 분리** | ✅ `dohyun`(user_002)으로 로그인하니 스티커 5건 전부 다시 붙음 |
| 12 | 저장소 차단 | ✅ 아래 §3-2 |
| 13 | 375px | ✅ 스티커가 제목·응모권 줄을 덮지 않음 (스크린샷) |
| 14 | `pnpm --filter fe lint` | ✅ oxlint 통과 |
| 15 | `pnpm --filter fe typecheck` | ✅ `tsc -b` 통과 |
| 16 | `pnpm fe:build` | ✅ 통과 |
| 17 | `prettier --check` | ✅ (1파일 `--write` 후 재확인) |

### 3-1. 저장된 값 (#9)

```json
{
  "7": { "isEntered": false, "isWinner": false, "prizeName": null },
  "8": { "isEntered": true,  "isWinner": true,  "prizeName": "올스타전 프리미엄석 2매" },
  "9": { "isEntered": true,  "isWinner": false, "prizeName": null }
}
```

키는 `playball:raffleResultSeen:user_001`. 미참여(7)도 "봤다" 로 남되 `isEntered: false` 라
카드가 결과를 말하지 않는다.

### 3-2. 저장소가 막혔을 때 (#12)

`Storage.prototype.getItem`·`setItem` 이 해당 키에서 `SecurityError` 를 던지게 만들고
직접 불렀다.

| 부른 것 | 결과 |
|---|---|
| `readSeenResults('user_001')` | `{}` — 던지지 않는다 |
| `markResultSeen(…)` | 던지지 않는다 |
| `readSeenResults(null)` (비로그인) | `{}` |
| 깨진 값 `{"8": 123, "9": {…성한 줄}}` | `{ "9": {…} }` — 깨진 줄만 버린다 |

### 3-3. 못 해 본 것

| 못 한 것 | 왜 |
|---|---|
| **실서버** | 목업으로만 확인했다. 기록하는 값은 서버 응답(`myResult`)을 그대로 옮긴 것이라 연동으로 달라질 자리는 없다 |
| **기기 간** | `localStorage` 라 확인할 것이 없다 — 다른 기기에서는 스티커가 다시 붙는 것이 설계다 |
| **키보드·낭독기 실조작** | 브라우저 창이 뒤에 있어 실제 Tab·클릭이 안 먹었다. 스티커는 `pointer-events-none` 장식이고 카드 전체가 `<Link>` 라 초점 대상이 바뀌지 않았지만, **눈으로 보지는 못했다** |

## 4. 완료 기준 대조

| 기준 | |
|---|---|
| 추첨 완료 + 미확인이면 두 곳 모두 스티커 | ✅ |
| 결과 페이지를 다녀오면 스티커가 사라지고 당락이 보인다 | ✅ |
| 내 응모 페이지의 당락은 서버 값 | ✅ 캐시는 "봤나" 만 |
| 응모 목록의 당락은 캐시 값 | ✅ |
| 캐시 키를 `userId` 로 나눈다 | ✅ (#11) |
| 비로그인은 기록하지 않는다 | ✅ (#10) |
| 추첨 전 카드는 변화 없음 | ✅ (#7) |

## 5. 이번에 안 건드린 것

- BE · 스티커 모양(파일만 옮겼다) · 카드 목적지 · 응모 상세 · 관리자 화면
- "안 읽음" 배지·개수 표시

## 6. 남은 위험

### 6-1. 이 브라우저에만 있는 기록이다

`localStorage` 라 **다른 기기·다른 브라우저에서는 스티커가 다시 붙는다.** 서버에 둘 자리가
없고(결과 열람 기록 API 가 없다), 잘못돼도 결과 페이지가 한 번 클릭 거리라 감수했다.
브라우저 데이터를 지워도 같다.

### 6-2. "봤다" 의 기준이 결과 페이지 진입이다

페이지를 열자마자 뒤로 가도 본 것이 된다. 더 엄격하게(스크롤·체류) 잡을 수 있지만 그
복잡도를 살 이유가 없다고 봤다.

### 6-3. 목록의 당락은 **그때 본 값**이다

서버를 다시 묻지 않는다. 추첨이 확정이라 달라질 일이 없지만, **운영자가 추첨을 다시 돌리는
경로가 생기면** 이 값이 낡는다. 그런 경로는 지금 없다 (`raffle_winners` 가 UNIQUE 이고
재추첨 API 도 없다).

### 6-4. 한 카드에 스티커와 상태 칩이 함께 있다

둘 다 "추첨이 끝났다" 를 말한다. 스티커가 붙는 동안만이고 `-718` 부터 그랬던 모습이라
이번에 바꾸지 않았다.
