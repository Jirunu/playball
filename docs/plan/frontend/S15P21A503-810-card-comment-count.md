# S15P21A503-810 — 베팅 이벤트 카드에 댓글 수 표시

| | |
|---|---|
| 티켓 | [S15P21A503-810](https://ssafy.atlassian.net/browse/S15P21A503-810) |
| 브랜치 | `feature/S15P21A503-810-card-comment-count` |
| 담당 | 임지영 (FE) |
| 상위 에픽 | [S15P21A503-521](https://ssafy.atlassian.net/browse/S15P21A503-521) |
| 스토리 포인트 | 2 |

---

## 1. 왜 이 작업이 필요한가

목록 카드에 **어느 경기에 말이 오가는지**가 안 보인다. 댓글은 상세에 들어가 도크를 열어야
있는지 알 수 있다.

카드 왼쪽 아래 `참여 10명` 옆에 댓글 수를 붙인다.

---

## 2. 현재 상태

### 2-1. ✅ BE 가 먼저 들어왔다

`-809` 가 머지됐다 (`betting-events-page.response.dto.ts:188`).

```ts
commentCount!: number
```

**티켓에서 물었던 삭제 기준까지 맞춰 줬다.**

| | |
|---|---|
| 세는 대상 | **사람 수가 아니라 글 수** — 한 사람이 열 번 쓰면 `10` |
| 삭제 | `deletedAt IS NULL` — 지워진 것은 뺀다 |
| 댓글 목록과의 관계 | `GET .../comments` 의 `totalCount` 와 **같은 기준·같은 값** |
| 빈 경우 | `0` 이고 `null` 이 아니다 |

⚠️ BE 주석이 짚어 둔 것: **`items` 길이와는 다르다.** 댓글 목록은 지워진 댓글도 묘비로
싣지만(`-743`) 이 값은 살아 있는 것만 센다.

### 2-2. 댓글창에는 수 표시가 없다

`EventCommentsDock` 머리말이 *"헤더 막대·구분선·테두리·**댓글 수 표시가 전부 없다**"* 라고
적어 뒀다. 그래서 **카드가 이 숫자를 보여주는 유일한 자리**이고, 다른 화면과 어긋날 걱정이
없다.

### 2-3. 붙일 자리

`BettingEventCard.tsx` 의 아래 줄이다. 참여 인원(왼쪽)과 마감(오른쪽) 둘뿐이다.

```tsx
<div className="mt-2 flex items-baseline justify-between gap-3 text-body-sm">
  <p className="tabular-nums text-n-400">
    {event.participantCount === undefined ? null : `참여 ${...}명`}
  </p>
  ...마감...
</div>
```

`participantCount` 가 지나온 길이 그대로 본보기다.

| 단계 | 파일 | 줄 |
|---|---|---|
| 타입 | `model/types.ts` | 282 — `participantCount?: number` |
| 파서 | `api/publicBettingEventsApi.ts` | 167 — **있으면 받는다** |
| 목업 | `adapters/mockBettingEventsAdapter.ts` | 144 — `withDerived` 안 |
| 화면 | `components/BettingEventCard.tsx` | 731 |

---

## 3. 무엇을 할 것인가

### 3-1. 타입 · 파서 · 목업 — `participantCount` 와 같은 길

```ts
if (typeof value.commentCount === 'number') event.commentCount = value.commentCount
```

🔴 **`TypeError` 를 던지지 않는다.** BE 는 필수로 보내지만, 이 칸 하나가 어긋나게 왔다고
**목록 전체가 안 뜨면** 안 된다. 취소 상태값 철자 하나 때문에 목록이 통째로 죽던 일이 이미
있었다(`CANCELED` vs `CANCELLED`).

### 3-2. 목업 — 댓글 목업을 건너다보지 않는다

🔴 **`features/event-comments` 를 import 하지 않는다.** feature 경계를 넘는 의존이고,
그쪽 목업은 인스턴스 안에 댓글을 들고 있어 목록 조회 시점에 꺼낼 방법도 없다.

**번호에서 만든다** — `mockParticipantCount` 가 풀에서 뽑는 것과 같은 방식이다. 값이
실제 댓글 목업과 다를 수 있지만, **카드가 보여주는 것은 서버가 준 수**이고 목업은 자리가
채워지는지만 보면 된다.

⚠️ 그래도 **`0` 인 카드가 하나는 있어야 한다.** `댓글 0개` 가 어떻게 보이는지 확인할
자리가 없으면 그 분기를 영영 못 본다.

### 3-3. 화면 — 왼쪽 칸에 한 조각 더

```text
참여 10명 · 댓글 3개                                    베팅 마감까지 4시간 59분
```

- `참여 0명` 과 **같은 자리·같은 크기**(`text-body-sm`, `text-n-400`)다. 새 색·새 크기를
  쓰지 않는다
- 값이 `undefined` 면 **그 조각만 빠진다.** `댓글 0개` 로 꾸미지 않는다
- 숫자는 `toLocaleString('ko-KR')` — 참여 인원과 같다
- **카드 높이가 안 바뀐다.** 한 줄 안에서 끝낸다

### 3-4. 🔴 `-813` 의 지문에 넣어야 한다

이게 티켓에 없던 항목이다. 어제 머지된 `-813` 이 **값이 바뀌었는지**를 지문으로 판정한다
(`lib/eventChanged.ts`).

```ts
return `${event.id}|${event.status}|${String(event.participantCount ?? '')}|${options}`
```

**`commentCount` 가 지문에 없으면 댓글이 달려도 카드가 안 바뀐다.** 폴링이 새 수를 받아
오지만 지문이 같아 `setState` 를 건너뛴다 — 다른 값이 함께 바뀔 때까지 옛 수가 남는다.

→ 지문에 더한다. 30초마다 목록이 갱신되므로 **댓글 수도 저절로 최신이 된다.**

### 3-5. 바뀌는 파일

```text
fe/src/features/betting-events/
├─ model/types.ts                     commentCount?: number
├─ api/publicBettingEventsApi.ts      있으면 받는다
├─ adapters/mockBettingEventsAdapter.ts   목업 값
├─ lib/eventChanged.ts                지문에 추가 (§3-4)
└─ components/BettingEventCard.tsx    왼쪽 아래 한 조각
```

---

## 4. 검증

| 단계 | 확인 방법 |
|---|---|
| 표시 | 목록 카드 왼쪽 아래에 `참여 N명 · 댓글 M개` 가 뜨는지 |
| 0개 | 댓글이 없는 카드에 `댓글 0개` 가 뜨는지 |
| 칸 없음 | 서버가 안 주면 그 조각만 빠지고 카드는 멀쩡한지 |
| 카드 높이 | 조각이 붙어도 높이가 그대로인지 |
| 줄 넘침 | 1280px · 375px 에서 한 줄에 들어가는지 |
| 폴링 반영 | 댓글 수만 바뀌어도 30초 뒤 카드가 따라오는지 (§3-4) |
| 정적 검사 | MR 직전 `lint` · `typecheck` · `fe:build` 각 1회 |

⚠️ **폴링 반영은 목업으로 보기 어렵다.** 댓글 수를 시간에 따라 흔들면 `-813` 의 드리프트가
둘로 늘어 목업이 더 시끄러워진다. **§3-4 는 지문에 한 줄 더하는 것이라 읽어서 확인하고,
실제 움직임은 BE 연동 때 본다** — 이 한계를 결과 문서에 적는다.

---

## 5. 하지 않을 것

- **카드마다 댓글을 따로 조회하지 않는다** — 한 쪽에 요청 8개가 나간다. `-809` 가 들어온
  이유가 그것이다
- **댓글 도크에 수 표시를 넣지 않는다** — `-724` 가 일부러 뺀 것이다
- **상세 화면에 댓글 수를 넣지 않는다** — 이 티켓은 목록 카드다
- **`participantCount` 의 표기·자리를 바꾸지 않는다**
- **관리자 카드(`AdminBettingEventCard`)를 건드리지 않는다** — 관리자 목록 응답에는 이 칸이
  없다
- **`-813` 의 폴링 주기·애니메이션을 건드리지 않는다.** 지문에 한 줄 더하는 것만 한다

---

> ⛔ 여기서 멈춘다. 확인받고 코드에 들어간다.
