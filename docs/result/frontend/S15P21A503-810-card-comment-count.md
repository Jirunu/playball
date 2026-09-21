# S15P21A503-810 — 베팅 이벤트 카드에 댓글 수 표시 (결과)

| | |
|---|---|
| 티켓 | [S15P21A503-810](https://ssafy.atlassian.net/browse/S15P21A503-810) |
| 브랜치 | `feature/S15P21A503-810-card-comment-count` |
| 계획서 | [`docs/plan/frontend/S15P21A503-810-card-comment-count.md`](../../plan/frontend/S15P21A503-810-card-comment-count.md) |
| 결과 | 카드 왼쪽 아래가 `참여 10명 · 댓글 3개` 가 됐다. **티켓에 없던 한 줄**(`-813` 지문)을 함께 고쳤다. |

---

## §0 먼저 알아야 하는 것

### 이 숫자는 참여 인원과 세는 대상이 다르다

| | 세는 것 | 한 사람이 열 번 쓰면 |
|---|---|---|
| `participantCount` | **사람 수** | 1 |
| `commentCount` | **글 수** | 10 |

그래서 `참여 1명 · 댓글 10개` 가 정상이다. 나란히 놓았지만 같은 축이 아니다.

### BE 가 먼저 들어왔고, 물었던 것까지 답해 줬다

`-809` 가 `betting-events-page.response.dto.ts` 에 `commentCount` 를 더했다. 티켓에서
*"삭제된 댓글을 어떻게 셀지 정해야 한다"* 로 물었던 것에 답이 달려 있다.

| | |
|---|---|
| 삭제 | `deletedAt IS NULL` — 지워진 것은 뺀다 |
| 댓글 목록과 | `GET .../comments` 의 `totalCount` 와 **같은 기준·같은 값** |
| 빈 경우 | `0` 이고 `null` 이 아니다 |

⚠️ BE 가 짚어 둔 것 하나 — **댓글 목록 `items` 의 길이와는 다르다.** 그쪽은 지워진 댓글도
묘비로 싣지만(`-743`) 이 값은 살아 있는 것만 센다.

### 카드가 이 숫자의 유일한 표시 자리다

`EventCommentsDock` 머리말이 *"헤더 막대·구분선·테두리·**댓글 수 표시가 전부 없다**"* 라고
적어 뒀다(`-724` 가 일부러 뺐다). 그래서 **다른 화면과 어긋날 걱정이 없다.**

---

## §1 구조 — 값이 지나온 길

`participantCount` 가 이미 닦아 둔 길을 그대로 따라갔다.

```text
BE 응답  ──▶  파서(있으면 받는다)  ──▶  BettingEvent.commentCount?  ──▶  카드
                                              │
                                              └──▶  -813 의 지문 (§2-4)
```

| 단계 | 파일 |
|---|---|
| 타입 | `model/types.ts` — `commentCount?: number` |
| 파서 | `api/publicBettingEventsApi.ts` — 있으면 받는다 |
| 목업 | `adapters/mockEventSeeds.ts` 🆕 `mockCommentCount` · `mockBettingEventsAdapter.ts` |
| 지문 | `lib/eventChanged.ts` — **티켓에 없던 항목** |
| 화면 | `components/BettingEventCard.tsx` |

---

## §2 코드

### 2-1. 파서 — 던지지 않는다

```ts
if (typeof value.commentCount === 'number') event.commentCount = value.commentCount
```

BE 는 필수로 보내지만 **이 칸 하나가 어긋나게 왔다고 목록 전체를 죽이지 않는다.** 취소
상태값 철자 하나(`CANCELED` vs `CANCELLED`) 때문에 목록이 통째로 안 뜨던 일이 이미 있었다.

**관리자 목록 응답에는 이 칸이 아예 없다** — 그쪽 파서(`adminBettingEventsApi`)는 자기
`parseBettingEvent` 를 쓰고 이 칸을 싣지 않는다. 그래서 관리자 카드에는 조각이 안 붙는다.

### 2-2. 타입을 optional 로 둔 이유

서버는 `0` 을 주지 `null` 을 주지 않는다. optional 인 것은 **이 칸이 없던 시절의 응답**과
**관리자 목록** 때문이다.

### 2-3. 화면 — 조각을 배열로 잇는다

```tsx
{[
  participantCount === undefined ? null : `참여 N명`,
  commentCount === undefined ? null : `댓글 M개`,
].filter((part) => part !== null).join(' · ')}
```

**가운뎃점이 두 조각이 다 있을 때만 들어간다.** 문자열을 이어 붙이면 한쪽이 없을 때 줄
끝에 점이 남는다.

🔴 **모르는 값은 그 조각만 뺀다. `0` 으로 꾸미지 않는다.** 관리자 목록처럼 칸이 없을 때
`댓글 0개` 를 그리면 **없는 사실을 단언**하게 된다. 서버가 주는 `0` 은 "댓글이 없다" 라
그대로 그리는 것이 맞다 — 두 경우가 다르다.

### 2-4. 🔴 티켓에 없던 것 — `-813` 의 지문

어제 머지된 `-813` 이 폴링 응답이 **화면에 보이는 값을 바꾸는지**를 지문으로 판정해서,
같으면 `setState` 를 아예 건너뛴다.

```ts
// 전
return `${event.id}|${event.status}|${participantCount}|${options}`
```

**`commentCount` 가 지문에 없으면 댓글이 달려도 카드가 안 바뀐다.** 폴링은 30초마다 새 수를
받아 오는데 지문이 같으니 "안 바뀌었다" 로 판정하고 버린다 — 지분이나 참여 인원이 함께
움직일 때까지 옛 수가 남는다. 새로고침해야 보이는 상태이고, 그건 `-813` 이 없애려던 것이다.

두 집계 수를 한 조각으로 묶어 더했다.

```ts
const counts = `${participantCount ?? ''}/${commentCount ?? ''}`
```

### 2-5. 목업 — 댓글 목업을 건너다보지 않는다

🔴 **`features/event-comments` 를 import 하지 않는다.** feature 경계를 넘는 의존이고,
그쪽은 어댑터 인스턴스 안에 댓글을 들고 있어 목록 조회 시점에 꺼낼 방법도 없다.

```ts
export function mockCommentCount(eventId: string): number {
  const id = Number(eventId)
  return Number.isInteger(id) ? Math.abs(id) % 7 : 0
}
```

`% 7` 이라 **0 이 나오는 번호가 있다** — `댓글 0개` 가 어떻게 보이는지 볼 자리가 없으면 그
분기를 영영 확인하지 못한다.

---

## §3 검증

### 실제로 돌려서 본 것 (목업 어댑터, 127.0.0.1:5173)

| 확인 | 결과 |
|---|---|
| 표시 | ✅ `참여 10명 · 댓글 3개` |
| `0` 분기 | ✅ 같은 화면에 `참여 0명 · 댓글 0개` (56번 → `56 % 7 = 0`) |
| 카드 높이 | ✅ 한 줄 안에서 끝나 높이가 안 늘었다 |
| 375px | ✅ 카드 네 장 모두 **한 줄 · 줄 넘침 없음** (DOM 으로 `clientHeight / lineHeight` 와 `scrollWidth > clientWidth` 를 직접 쟀다) |
| 1280px | ✅ |
| 콘솔 | ✅ 오류 0건 |

### 정적 검사

| 명령 | 결과 |
|---|---|
| `pnpm --filter fe lint` (oxlint) | ✅ 경고 0 |
| `pnpm --filter fe typecheck` (tsc -b) | ✅ |
| `pnpm fe:build` | ✅ |
| `prettier --write` (바뀐 6개 파일) | ✅ |

---

## §4 아직 안 끝난 것 / 남은 위험

### 1. 🔴 목업에서는 카드의 수와 댓글창 개수가 안 맞는다

카드에 `댓글 3개` 인데 도크를 열면 스무 개가 있을 수 있다. 댓글 목업이 몇 초마다 남의
댓글을 붙이므로 애초에 맞출 수 없다.

**그대로 두기로 했다** (2026-09-21 결정). 목업에서 확인할 것은 *"자리에 숫자가 뜨는가"*
이고, 실서버에서는 둘 다 `deletedAt IS NULL` 기준이라 갈라지지 않는다.

⚠️ **모르고 보면 버그로 읽힌다.** 리뷰어에게 알려야 한다.

### 2. 폴링 반영(§2-4)을 눈으로 못 봤다

댓글 수만 바뀌는 상황을 목업으로 만들려면 `-813` 의 드리프트 장치를 하나 더 붙여야 하는데,
그러면 목업이 더 시끄러워진다. **지문에 한 줄 더한 것이라 읽어서 확인했고, 실제 움직임은
BE 연동 때 본다.**

### 3. 관리자 카드는 조각이 안 붙는 것을 코드로만 확인했다

관리자 목록은 로그인이 필요해 띄우지 못했다. `adminBettingEventsApi` 의 파서가 이 칸을
싣지 않으므로 `undefined` → 조각이 빠진다. **읽어서 확인한 것이지 눌러 본 것이 아니다.**

---

## §5 하지 않은 것 (계획서 §5 대조)

| 계획서가 금지한 것 | 지켰나 |
|---|---|
| 카드마다 댓글을 따로 조회 | ✅ 목록 응답의 칸 하나만 쓴다 |
| 댓글 도크에 수 표시 | ✅ 그 파일을 열지 않았다 |
| 상세 화면에 댓글 수 | ✅ 목록 카드만 |
| `participantCount` 의 표기·자리 변경 | ✅ 그대로다 |
| 관리자 카드 | ✅ 건드리지 않았다 |
| `-813` 의 폴링 주기·애니메이션 | ✅ 지문에 한 줄만 더했다 |
