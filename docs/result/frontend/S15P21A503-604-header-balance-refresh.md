# [S15P21A503-604] 헤더 잔액이 갱신되지 않는 문제 수정 — 결과

| 항목 | 내용 |
|---|---|
| **티켓** | [S15P21A503-604](https://ssafy.atlassian.net/browse/S15P21A503-604) |
| **브랜치** | `fix/S15P21A503-604-header-balance-refresh` (`develop` `c4f494b` 기준) |
| **계획서** | [`S15P21A503-604-header-balance-refresh.md`](../../plan/frontend/S15P21A503-604-header-balance-refresh.md) |
| **담당** | 이현우 |
| **상위 에픽** | [S15P21A503-2](https://ssafy.atlassian.net/browse/S15P21A503-2) |
| **레이블 · SP** | `FE` · 3 |

**한 줄 결과**: 잔액을 바꾸는 어댑터가 **신호를 보내고** 헤더가 그것을 듣는다. 공용 HTTP
계층은 도메인을 모르는 채로 남았다.

---

## §0. 무엇이 문제였나

헤더의 포인트·마일리지가 **앱을 연 시점의 값에서 바뀌지 않았다.** 충전·베팅·수령·응모를
해도 그대로여서 사용자가 반영 여부를 알 수 없었다.

```ts
// AppHeader.tsx:27-41  (수정 전)
useEffect(() => {
  void authAdapter.getMyProfile(userId, controller.signal).then(setProfile)…
}, [userId])          // ← userId 가 안 바뀌면 다시 안 부른다
```

`AppHeader` 는 SPA 에서 **언마운트되지 않는다.** 그래서 이 effect 는 앱 로드 때 한 번 돌고
끝이었다. 갱신을 알리는 신호도 없었다 — `refreshBalance` 류 전수 검색 **0 건**.

---

## §1. 구조

```
fe/src/app/api/
  balanceSignal.ts          ← 신규. notifyBalanceChanged · onBalanceChanged
  unauthorizedSignal.ts       (선례. 같은 모양을 따랐다)

fe/src/app/components/
  AppHeader.tsx             ← 신호를 듣고 재조회

fe/src/features/*/adapters/
  betsAdapter.ts            ← placeBet          성공 뒤 발신
  claimsAdapter.ts          ← submitClaim       〃
  chargeAdapter.ts          ← charge            〃
  withdrawalAdapter.ts      ← requestWithdrawal 〃
  raffleEventsAdapter.ts    ← createEntry       〃 (마일리지)
```

```
 어댑터 (성공 뒤)  ──notifyBalanceChanged()──→  EventTarget  ──→  AppHeader  ──→  재조회
```

**`app/api/` 에 두는 이유는 `unauthorizedSignal.ts` 와 같다** — 도메인을 모르는 전역 신호이고
여러 feature 가 함께 쓴다.

---

## §2. 코드 — 왜 이렇게 썼나

### 2-1. 방식 셋 중 B 를 골랐다

| | 방법 | 왜 아닌가 |
|---|---|---|
| A | 화면 이동마다 재조회 | 목록↔상세처럼 잔액과 무관한 이동에도 매번 부른다 |
| **B** | **잔액을 바꾸는 행동 뒤에 알린다** | ✅ 채택 (사용자 결정) |
| C | 주기 폴링 | 헤더가 항상 떠 있어 부담이 크다 |

### 2-2. 🔴 누가 보내나 — 어댑터다, `client.ts` 가 아니다

`client.ts` 가 응답을 보고 자동으로 보내면 **지점을 빠뜨릴 일이 없어** 매력적이다. 실제로
그쪽이 더 안전해 보인다.

**그러려면 어떤 경로가 잔액을 바꾸는지 알아야 하고, 그 순간 공용 HTTP 계층이 도메인을
알게 된다.** `fe/AGENTS.md` 와 `-517` 이 세운 규칙을 정면으로 어긴다.

**어댑터가 보낸다.** 자기 도메인이 무엇을 하는지는 어댑터가 안다.

### 2-3. 신호에 금액을 싣지 않는다

```ts
export function notifyBalanceChanged(): void {
  target.dispatchEvent(new Event(EVENT_NAME))
}
```

*"바뀌었다"* 만 알린다. 어느 화폐가 얼마나 바뀌었는지는 **싣지 않는다** — 듣는 쪽이 정본
(`GET /users/:userId`)을 다시 읽으면 되고, 여기서 금액을 나르기 시작하면 **이 파일이 도메인을
알게 된다.**

### 2-4. 🔴 응답 경합을 막는다

```ts
let inFlight: AbortController | null = null

const load = () => {
  inFlight?.abort()          // ← 진행 중인 것을 끊는다
  const controller = new AbortController()
  inFlight = controller
  …
}
```

**신호가 연달아 오면 응답이 보낸 순서대로 오지 않는다.** 그러면 **오래된 값이 새 값을 덮을
수 있다.** 화면에는 아무 오류도 안 뜨고 숫자만 틀린다 — 가장 찾기 어려운 종류다.

기존 코드가 이미 `AbortController` 를 쓰고 있었으므로 그것을 재조회마다 갱신하는 형태로
바꿨다. cleanup 에서 구독 해제와 진행 중 요청 중단을 함께 한다.

### 2-5. 어댑터를 객체 리터럴로 감쌌다

```ts
const base: BetsAdapter = adapterName === 'http' ? new HttpBetsAdapter() : new MockBetsAdapter()

export const betsAdapter: BetsAdapter = {
  getPayoutQuote: (query, signal) => base.getPayoutQuote(query, signal),
  createIntent: (request) => base.createIntent(request),
  async placeBet(request) {
    const receipt = await base.placeBet(request)
    notifyBalanceChanged()
    return receipt
  },
  getMyBets: (userId, query, signal) => base.getMyBets(userId, query, signal),
}
```

조회 메서드까지 다시 적는 것이 장황해 보인다. **일부러 그렇게 뒀다** — 포트에 메서드가
늘면 **타입 검사가 이 파일을 가리켜** *"새 동작이 잔액을 바꾸는가"* 를 다시 묻게 한다.

`Object.assign(base, {…})` 이나 프록시로 줄이면 그 질문이 사라진다.

### 2-6. ⚠️ 접수 시점이지 확정 시점이 아니다

충전·베팅·수령·인출은 **온체인 확정이 비동기**라 신호 시점의 값이 최종이 아니다. 접수
직후에는 예약분만 반영되고 확정은 나중이다.

그래도 **접수 시점에 한 번 갱신하는 것이 지금보다 낫다** — 지금은 영영 안 바뀐다. 확정까지
따라가는 것은 별개 작업이다(§4-2).

**응모 투입만 예외**다. 마일리지 차감이 즉시 확정이라 신호 시점의 값이 곧 최종이다.

### 2-7. 빠뜨림을 막을 장치가 없다는 것을 인정했다

B 의 약점은 **지점을 빠뜨리면 조용히 낡는다**는 것이다. 새 기능이 잔액을 바꾸면서 신호를
안 보내면 아무도 모른다.

기계적 장치는 만들지 못했다. 대신 **신호 모듈 주석에 규칙과 호출처 목록을 남겼다.**

```ts
// 🔴 **잔액을 바꾸는 어댑터는 이 함수를 반드시 부른다.** 빠뜨려도 아무도 알려주지 않고,
// 헤더 값만 조용히 낡는다. 막을 기계적 장치가 없어서 여기 목록을 남긴다.
```

부르지 **않는** 곳과 그 이유도 같은 자리에 적었다 — `client.ts`(§2-2)와 관리자 동작(§3-2).

---

## §3. 검증 결과

### 3-1. 🔴 발신 지점 전수 확인

어댑터 포트 전체의 쓰기 메서드를 훑어 **빠뜨린 경로가 없는지** 확인했다.

| feature | 쓰기 메서드 | 신호 | 판단 |
|---|---|---|---|
| `bets` | `placeBet` | ✅ | |
| | `createIntent` | ❌ | 서버에 저장되는 것이 없다 |
| `claims` | `submitClaim` | ✅ | |
| | `createIntent` | ❌ | 〃 |
| `point-charge` | `charge` | ✅ | |
| `point-withdrawal` | `requestWithdrawal` | ✅ | |
| | `createIntent` | ❌ | 〃 |
| `raffle-events` | `createEntry` | ✅ | 마일리지 |
| `raffle-events` (관리자) | `createEvent` · `drawEvent` | ❌ | §3-2 |
| `auth` | `signUp` · `logIn` · `logOut` | ❌ | §3-3 |
| `mileage` · `game-info` | (조회뿐) | — | |

**누락 없음.**

### 3-2. 관리자 동작은 보내지 않는다 (열린 질문 1)

`createEvent` · `drawEvent` 는 **참가자의 잔액**을 바꾸고 관리자 자신의 것은 그대로다.
관리자 화면의 헤더를 갱신할 이유가 없다.

### 3-3. 로그인은 따로 필요 없다

`HeaderBalance` 는 `useCurrentUserId` 가 값을 주는 자리에서만 렌더되고, 로그인 직후 새로
마운트되면서 초기 조회가 돈다. **`userId` 의존성이 이미 그것을 덮는다.**

### 3-4. 비로그인 (완료 기준 2)

`HeaderBalance` 는 **로그인이 확정된 자리에서만 렌더**된다 — `useCurrentUserId` 가 비로그인
상태에서 던지기 때문이다. **새로 막을 것이 없었다.**

### 3-5. 조회 실패 (완료 기준 3)

`.catch(() => {})` 로 삼키고 잔액 줄만 비우는 기존 동작을 **그대로 뒀다.** 헤더의 본체는
이동 링크이고, 잔액 조회가 실패했다고 모든 화면 상단에 오류를 띄울 이유가 없다.

끊긴 요청의 rejection 도 같은 자리로 온다.

### 3-6. 린트·타입체크

```
pnpm --filter fe lint       oxlint 통과
pnpm --filter fe typecheck  tsc -b 통과
```

각각 **한 번만** 실행했다.

### 3-7. 🔴 화면 확인은 하지 못했다

계획서 §4 의 검증 9 항목 중 **1~5(충전·베팅·수령·응모·인출 뒤 헤더가 바뀌는지)는 BE 가
있어야 확인된다.** 완료 기준 1 의 실물 확인이 여기에 걸린다.

6~8(비로그인 요청 없음 · 조회 실패 · 신호 연타)은 목업으로 확인할 수 있으나 **브라우저를
열지 못해 코드 검수로 갈음했다.**

단위 테스트는 쓰지 않았다 — `fe/` 에 러너가 없다.

---

## §4. 아직 안 끝난 것 · 남은 위험

### 4-1. 🔴 빠뜨리면 조용히 낡는다

§2-7 의 대가다. 주석으로 규칙과 목록을 남겼지만 **강제하는 장치는 없다.**

포트의 쓰기 메서드와 신호 발신 지점을 대조하는 검사를 만들 수는 있다. 이 티켓의 범위가
아니라 하지 않았다.

### 4-2. 온체인 확정을 따라가지 않는다

§2-6 이다. 접수 시점 값이 최종이 아닌 경우(충전·베팅·수령·인출)는 **사용자가 나중에 화면을
새로 열어야 확정값을 본다.** 별개 작업이다.

### 4-3. 다른 탭에는 알리지 않는다 (열린 질문 2)

`EventTarget` 은 한 탭 안에서만 동작한다. 크로스탭이 필요하면 `storage` 이벤트를 써야 한다
(`authToken.ts` 가 그렇게 한다).

**넣지 않았다** — 잔액은 세션 만료와 달리 다른 탭이 **즉시** 알아야 할 값이 아니다.

### 4-4. 완료 기준 1 은 코드로만 확인했다

§3-7 이다. BE 연동 뒤 1~5 를 실제로 눌러 봐야 닫힌다.
