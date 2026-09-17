# [S15P21A503-647] 이미 참여한 경기에서 베팅 입력과 제출을 모두 잠근다 — 계획서

| 항목 | 내용 |
|---|---|
| **티켓** | [S15P21A503-647](https://ssafy.atlassian.net/browse/S15P21A503-647) |
| **브랜치** | `fix/S15P21A503-647-lock-placed-bet-form` (`develop` `4e52284` 기준) |
| **담당** | 이현우 |
| **상위 에픽** | [S15P21A503-11](https://ssafy.atlassian.net/browse/S15P21A503-11) |
| **레이블 · SP** | `FE` · 3 |

**완료 기준** (티켓 원문)

1. 이미 참여한 경기(`QUEUED`·`CONFIRMED`)에 진입하면 **금액 입력칸과 제출 버튼이 모두** 잠기고 안내가 보인다
2. `REJECTED` 인 경기는 **잠그지 않는다**
3. 조회에 실패하거나 목록에서 찾지 못하면 **막지 않는다** (지금 동작 유지)
4. 제출 후 되돌릴 수 없는 실패에서도 **금액 입력칸이 잠긴다**

---

## 1. 왜 이 작업이 필요한가

한 경기에 한 번만 걸 수 있는데, 베팅 화면이 진입 시 내 기존 베팅을 **조회하지 않는다.**

```
지금:  진입 → 금액 입력 → 제출 → 409 BET_ALREADY_PLACED → 버튼만 잠김
```

그리고 그 뒤에도 **금액 입력칸은 계속 열려 있다.**

```tsx
// PlaceBetPage.tsx:236-250 — disabled·readOnly 가 없다
<input className={AMOUNT_INPUT} inputMode="numeric" onChange={…} value={input} />
// :374 — 버튼만 잠근다
<button className={SUBMIT_BUTTON} disabled={!canPress} type="submit">
```

버튼을 잠그는 것 자체는 의도다 — *"다시 눌러도 결과가 같은 실패에서는 버튼을 잠근다"*
(`useBetSubmission.ts:185-188`). 문제는 **거기까지 가봐야 안다는 것**과 **입력칸이 남는 것**이다.

---

## 2. 현재 상태

### 2-1. 🔴 같은 문제가 화면 **둘**에 있다

```
fe/src/features/bets/components/PlaceBetPage.tsx          :236 input · :374 button
fe/src/features/betting-events/components/PublicEventDetail.tsx  :458 input · :587 button
```

둘 다 **같은 훅**(`useBetSubmission`)을 쓴다. 상세 화면의 인라인 베팅(`-411`)이 더 흔한
경로이므로 **한쪽만 고치면 버그가 더 자주 보이는 쪽에 남는다.** 이 티켓은 **둘 다** 다룬다.

### 2-2. 필요한 조각이 이미 다 있다

| 조각 | 위치 |
|---|---|
| `userId` | 두 화면 다 `useCurrentUserId` 를 이미 쓴다 |
| 조회 메서드 | `betsAdapter.getMyBets(userId, { page, size }, signal)` |
| 판정 재료 | 응답 항목의 `eventId` · `status` (`model/types.ts:111-112`) |
| 진입 조회 자리 | 두 화면 다 진입 시 이미 비동기 조회를 한다 |

**BE 변경이 필요 없다.**

### 2-3. 🔴 두 화면 다 인증 게이트 뒤에 있다

상세 화면의 인라인 베팅은 *"`BettingSection` 이 loading·비로그인을 먼저 걸러낸 뒤에만"*
렌더된다(`PublicEventDetail.tsx:331` 주석). 베팅 화면도 `useCurrentUserId` 가 값을 주는
자리다.

**그래서 `-602` 가 다룬 함정(비로그인 호출 → 401 → 세션 강제 종료)이 없다.**

### 2-4. 목록 API 의 한계

| | 값 |
|---|---|
| `MAX_SIZE` | **100** |
| 정렬 | 베팅 최신순 |
| 이벤트 필터 | **없다** |
| 한 경기당 베팅 | 1건 (`@@unique([eventId, walletAddress])`) |

**100건 = 서로 다른 100경기**다. 넘치면 오래된 베팅을 못 찾지만, 그때는 §3-4 대로 **오늘의
동작으로 퇴화**할 뿐이다.

---

## 3. 무엇을 할 것인가

### 3-1. 잠금 규칙은 훅에 둔다 — 두 화면이 공유한다

두 화면이 같은 훅을 쓰므로 **어느 상태가 잠금인지**를 훅 한 곳에 둔다. 화면마다 적으면
나중에 한쪽만 고쳐져 갈라진다.

훅에 **입력 하나와 출력 하나**를 더한다.

```ts
// 입력: 이 경기의 내 기존 베팅. 못 찾았거나 조회 실패면 null
existingBet?: { status: BetStatus } | null

// 출력: 금액 입력칸을 열어 둘 수 있는지
canEditAmount: boolean
```

```ts
/** 이미 참여해 되돌릴 수 없는 상태. REJECTED 는 다시 걸 수 있으므로 제외한다. */
const alreadyPlaced = existingBet !== null && existingBet !== undefined
  && existingBet.status !== 'REJECTED'

const canEditAmount = !alreadyPlaced && !isTerminalFailure && !isBusy && submit.kind !== 'placed'
const canPress = isReady && walletReady && !isBusy
  && submit.kind !== 'placed' && !isTerminalFailure && !alreadyPlaced
```

완료 기준 1·2·4 가 전부 이 두 줄에서 나온다.

### 3-2. 각 화면이 진입 조회에 `getMyBets` 를 합류시킨다

**베팅 화면** — 지금 `Promise.all` 로 둘을 부른다.

```ts
void Promise.all([
  publicBettingEventsAdapter.getById(eventId, controller.signal),
  authAdapter.getMyProfile(userId, controller.signal),
])
```

🔴 **여기에 그냥 세 번째를 더하면 안 된다.** `Promise.all` 은 **하나만 실패해도 전부
거부**하므로, 목록 조회가 실패하면 **베팅 화면 전체가 오류 화면이 된다.** 완료 기준 3 과
정면으로 어긋난다.

```ts
betsAdapter
  .getMyBets(userId, { page: 1, size: MY_BETS_LOOKUP_SIZE }, controller.signal)
  .then((page) => page.items.find((item) => item.eventId === eventId) ?? null)
  .catch(() => null),   // 🔴 실패해도 화면을 막지 않는다 (완료 기준 3)
```

**상세 화면**도 같은 방식으로 자기 진입 조회에 더한다. 그쪽은 이미 잔액을 따로 부르고
있으므로 그 자리에 붙인다.

### 3-3. 안내 문구

잠겼으면 **왜 잠겼는지**를 말한다. 문구는 이미 있다.

```ts
// app/api/client.ts:32
BET_ALREADY_PLACED: '이미 참여한 경기입니다. 한 경기에 한 번만 걸 수 있습니다.'
```

같은 뜻의 문구를 쓰고, **내 베팅으로 가는 링크**를 함께 둔다(두 화면 다 `ROUTE_PATHS.myBets`
를 이미 쓴다). 사용자가 다음에 할 일이 그것이다.

### 3-4. 🔴 못 찾거나 실패하면 막지 않는다 (완료 기준 3)

| 경우 | 기록이 있나 | 처리 |
|---|---|---|
| 네트워크 오류 · 5xx | 있을 수도 | **막지 않는다** |
| 토큰 만료(401) | 있을 수도 | **막지 않는다** |
| 101번째보다 오래된 베팅 | **있다** | **막지 않는다** (§2-4) |
| 정말 베팅한 적 없음 | 없다 | 막지 않는다 (정상) |

**이 조회는 편의이지 권한 판정이 아니다.** 막으면 **베팅한 적 없는 사용자가 베팅을 못 한다.**
안 막으면 최악이 오늘과 같다 — 제출 후 409 로 잡힌다.

그래서 **완료 기준 4(터미널 실패 시 입력칸 잠금)가 미화가 아니라 안전망**이다. 조회가 놓친
경우 사용자가 도달하는 유일한 방어선이다.

### 3-5. 파일

| 파일 | 변경 |
|---|---|
| `features/bets/hooks/useBetSubmission.ts` | `existingBet` 입력 · `canEditAmount` 출력 · `canPress` 조건 |
| `features/bets/components/PlaceBetPage.tsx` | 진입 조회 합류 · `input` 에 `disabled` · 안내 |
| `features/betting-events/components/PublicEventDetail.tsx` | 〃 |

**BE 를 건드리지 않는다. 새 API 도 만들지 않는다.**

---

## 4. 검증

목업으로 전부 확인할 수 있다. `mockBetsAdapter` 가 `BET_ALREADY_PLACED` 를 이미 던진다
(`:578`·`:623`).

| # | 상황 | 기대 | 완료 기준 |
|---|---|---|---|
| 1 | `CONFIRMED` 베팅이 있는 경기에 진입 | 금액칸·버튼 **둘 다 잠김** + 안내 | 1 |
| 2 | `QUEUED` 베팅이 있는 경기에 진입 | 〃 | 1 |
| 3 | `REJECTED` 만 있는 경기에 진입 | **잠기지 않는다.** 정상 베팅 가능 | 2 |
| 4 | 베팅한 적 없는 경기 | 잠기지 않는다 | 회귀 |
| 5 | 목록 조회를 실패시킴 | **화면이 오류로 죽지 않고** 정상 베팅 가능 | 3 |
| 6 | 5 의 상태에서 제출 | 409 → 버튼 **그리고 금액칸**이 잠김 | 4 |
| 7 | 마감된 경기에서 제출 | `BET_EVENT_CLOSED` → 둘 다 잠김 | 4 |
| 8 | 위 1~7 을 **상세 화면 인라인 베팅**에서 반복 | 같은 결과 | §2-1 |
| 9 | 린트·타입체크 | 통과 | — |

**5 번이 가장 중요하다** — `Promise.all` 처리를 잘못하면 여기서 화면 전체가 죽는다.
**8 번을 빠뜨리면 더 흔한 경로에 버그가 남는다.**

단위 테스트는 쓰지 않는다 — `fe/` 에 러너가 없다.

---

## 5. 하지 않을 것

- **BE 를 건드리지 않는다.** 이벤트별 조회 API 를 새로 만들지 않는다 — 기존 목록으로 충분하다
- **조회 실패·미발견 시 막지 않는다** (§3-4)
- **`REJECTED` 를 잠그지 않는다** (§3-1)
- **페이지를 여러 번 부르지 않는다.** 못 찾으면 못 찾은 대로 둔다 — 한 번 이상 부르면
  진입이 느려지고 얻는 것은 드문 경우뿐이다
- **`TERMINAL_CODES` 목록을 바꾸지 않는다.** 지금 셋이 맞다
- **제출 절차(발급 → 서명 → 접수)를 건드리지 않는다**

---

## 6. 열린 질문

**없다.** 착수 전 논의에서 판단이 필요한 것(`REJECTED` 처리 · 조회 실패 시 동작 · 범위를 두
화면으로)이 모두 정해졌다.

다만 구현 중 **상세 화면의 진입 조회 구조가 베팅 화면과 달라** §3-2 의 방식을 그대로 쓸 수
없으면, 그 사실과 대안을 보고하고 진행한다.
