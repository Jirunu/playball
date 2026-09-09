# S15P21A503-415 — 본인 조회 API 호출 경로를 사용자 ID 기반으로 전환 (계획서)

| 항목 | 값 |
|---|---|
| 티켓 | [S15P21A503-415](https://ssafy.atlassian.net/browse/S15P21A503-415) |
| 유형 · 우선순위 · SP | 작업 · **High** · 미지정 (§8-3) |
| 상위 에픽 | [S15P21A503-104](https://ssafy.atlassian.net/browse/S15P21A503-104) `[DEV] 3.1 사용자는 자신의 정보를 확인할 수 있다` |
| 구현 스토리 | [S15P21A503-149](https://ssafy.atlassian.net/browse/S15P21A503-149) `Slice 3.1.1 내 잔액과 이력을 확인한다` |
| 선행 티켓 | [S15P21A503-409](https://ssafy.atlassian.net/browse/S15P21A503-409) (BE, `진행 중`) — **is blocked by** |
| 담당 · 상태 | 조은진 · `해야 할 일` → 착수 시 `진행 중` |
| 브랜치 | `feature/S15P21A503-415-user-id-scoped-api-calls` ← `develop` (**아직 만들지 않았다** — §8-1) |

**티켓 원문 — 범위**

> BE 가 본인 조회 API 를 `/api/v1/me` 하위에서 `/api/v1/users/{userId}` 하위로 옮기고 옛 경로를
> 제거했다(S15P21A503-409). 프론트의 호출 경로 6곳을 새 경로로 바꾼다. `userId` 는
> `GET /auth/session` 응답에 이미 있어 새로 부를 API 는 없지만, API 모듈이 React 밖이라
> `AuthContext` 에 닿지 못한다 — 세션 값을 어디서 가져올지 방식부터 정해야 한다.

**티켓 원문 — 완료 기준**

> 마이페이지·내 베팅·지갑 화면이 새 경로로 정상 동작하고 저장소에 `/api/v1/me` 호출이 남지
> 않는다. 세션 `userId` 접근 방식을 정하고 근거를 결과 문서에 남긴다.
> `fe/src/app/routePaths.ts` 의 `/me`·`/me/bets` 는 브라우저 라우트지 API 경로가 아니므로
> 바꾸지 않는다. BE MR 과 같은 시점에 머지한다 — 한쪽만 나가면 화면이 404 가 된다.

> **개정 이력**
> 1. 초안은 §4 의 (A) 메모리 보관소를 추천했다. 검토 결과 **(C) 시그니처 전달로 확정**했다.
>    뒤집은 근거는 §4-3 에 남긴다. §5 이후가 그에 맞춰 다시 쓰였다.
> 2. 구현 중 **주석에 남은 옛 경로 문자열 15곳을 함께 고치기로 했다** (§5-7 추가). 계획서에
>    없던 파일 6개가 늘었다. 이유는 §5-7 에 적는다.

---

## 1. 왜 이 작업이 필요한가

`-409` 가 BE 의 본인 조회 경로 8개를 `/api/v1/me*` → `/api/v1/users/{userId}*` 로 옮기면서
**옛 경로를 남기지 않았다.** `/me` 를 한시 유지하는 겸용안도 검토됐으나 협의 결과 일괄 전환으로
확정됐다(`-409` 계획서 §5·§7·§9).

그래서 **전환 후 `/api/v1/me*` 는 라우터가 404 를 낸다.** 프론트가 그대로면 마이페이지·내 베팅·
지갑·수령·인출 화면이 통째로 깨진다. 이 티켓은 그 404 를 막는 짝이고, **두 MR 은 같은 시점에
머지되어야 한다.**

### 1-1. 🔴 경로 문자열 교체로 끝나지 않는다

새 경로에는 `userId` 가 들어간다. 그런데 **FE 에서 `userId` 는 `AuthContext`(React Context)에만
있고, 경로를 만드는 `api/` 모듈은 React 밖의 평범한 함수라 훅을 부를 수 없다.**

```
컴포넌트  ── useAuth() 부를 수 있음 ✅   그러나 URL 을 만들지 않는다
api 모듈  ── useAuth() 못 부름 ❌       그러나 URL 을 만든다
```

**필요한 곳과 값이 있는 곳이 어긋나 있다.** 이 티켓의 본체는 경로 교체가 아니라 **그 다리를
어떻게 놓을지 정하는 것**이고, 그 결정은 앞으로 생길 본인 조회 API 에도 그대로 적용된다.
`-409` 가 *"BE 가 혼자 정하지 않는다"* 며 FE 로 넘긴 결정이 이것이다.

---

## 2. 현재 상태 — 무엇이 몇 개인가

### 2-1. 바꿀 API 함수 7개 (파일 6개)

| # | 파일 | 함수 | 현재 경로 | 전환 후 |
|---|---|---|---|---|
| 1 | `features/auth/api/authApi.ts:155` | `getMyProfile` | `GET /me` | `/users/{id}` |
| 2 | `features/bets/api/betsApi.ts:403` | `fetchMyBets` | `GET /me/claims` | `/users/{id}/claims` |
| 3 | `features/claims/api/claimsApi.ts:200` | `fetchClaim` | `GET /me/claims/{eventId}` | `/users/{id}/claims/{eventId}` |
| 4 | `features/mileage/api/mileageApi.ts:82` | `fetchMileageGrants` | `GET /me/mileage-grants` | `/users/{id}/mileage-grants` |
| 5 | `features/point-charge/api/chargeApi.ts:168` | `fetchPointTransactions` | `GET /me/point-transactions` | `/users/{id}/point-transactions` |
| 6 | `features/point-withdrawal/api/withdrawalApi.ts:171` | `fetchWithdrawal` | `GET /me/withdrawals/{id}` | `/users/{id}/withdrawals/{wid}` |
| 7 | `features/point-withdrawal/api/withdrawalApi.ts:207` | `fetchMyWithdrawals` | `GET /me/withdrawals` | `/users/{id}/withdrawals` |

**BE 8경로 중 7개가 소비되고 있다.** 남은 하나 `GET /me/entries`(응모 이력)는 FE 소비자가 아직
없다 — 그 화면은 응모 에픽(`-373`~`-380`)이 만든다. **이번에 미리 만들지 않는다.**

⚠️ 같은 파일의 **제출·생성 경로는 대상이 아니다.** `POST /bets` · `POST /claims` ·
`POST /point-transactions/charges|withdrawals` · `GET /point-transactions/charges/{id}` 는
`/me` 하위가 아니라 그대로다. 파일을 열었을 때 옆 상수를 같이 고치지 않도록 주의한다.

### 2-2. 바꿀 포트 메서드 7개 (파일 6개)

| 포트 | 메서드 |
|---|---|
| `auth/adapters/authAdapterPort.ts:40` | `getMyProfile(signal?)` |
| `bets/adapters/betsAdapterPort.ts:30` | `getMyBets(query, signal?)` |
| `claims/adapters/claimsAdapterPort.ts:26` | `getClaim(eventId, signal?)` |
| `mileage/adapters/mileageAdapterPort.ts:15` | `getGrants(query, signal?)` |
| `point-charge/adapters/chargeAdapterPort.ts:26` | `getPointTransactions(query, signal?)` |
| `point-withdrawal/adapters/withdrawalAdapterPort.ts:25` | `getWithdrawal(id, signal?)` |
| `point-withdrawal/adapters/withdrawalAdapterPort.ts:27` | `getWithdrawals(query, signal?)` |

포트가 바뀌면 **`http*Adapter` 와 `mock*Adapter` 가 각각 6개씩** 따라 바뀐다. 목업은 서버를
부르지 않아 `userId` 를 쓰지 않지만, 같은 인터페이스를 구현하므로 인자를 받아야 한다.

### 2-3. 호출하는 컴포넌트 9개 · 호출부 13곳

| 컴포넌트 | 부르는 것 | `useAuth()` |
|---|---|---|
| `auth/components/MyProfilePage.tsx:79` | `getMyProfile` | ❌ **새로 필요** |
| `bets/components/MyBetsPage.tsx:135` | `getMyBets` | ❌ **새로 필요** |
| `mileage/components/MileageHistory.tsx:59` | `getGrants` | ❌ **새로 필요** |
| `point-charge/components/WalletHistory.tsx:215` | `getPointTransactions` | ❌ **새로 필요** |
| `bets/components/PlaceBetPage.tsx:97` | `getMyProfile` | ✅ 있음 |
| `claims/components/ClaimPage.tsx:135·173·210` | `getClaim` ×2 · `getMyProfile` | ✅ 있음 |
| `point-charge/components/ChargeConfirmPage.tsx:437` | `getMyProfile` | ✅ 있음 |
| `point-withdrawal/components/WithdrawPage.tsx:51` | `getMyProfile` | ✅ 있음 |
| `point-withdrawal/components/WithdrawConfirmPage.tsx:116·417·454` | `getMyProfile` ×2 · `getWithdrawal` | ✅ 있음 |

**`getWithdrawals` 는 호출하는 컴포넌트가 없다.** `-401` 이 지갑 내역을
`/me/point-transactions` 하나로 합치면서 소비자가 사라졌다. 포트에는 남아 있으므로 이번에 함께
전환하되, **지우지는 않는다** (CLAUDE.md 2-3 — 원래부터 죽어 있던 코드는 요청받았을 때만 지운다).
결과 문서에 보고만 한다.

### 2-4. `userId` 는 이미 손에 있다 — 새로 부를 API 가 없다

```text
GET /auth/session  →  AuthUser { userId, nickname, walletAddress, role }
                             └─ AuthProvider 가 state 에 넣고 AuthContext 로 내려준다
```

- `AuthUser.userId` 는 **`string`** 이다. BE 도 `users.id`(BigInt)를 문자열로 넘긴다 — **캐스팅이 없다**
- **`/auth/session` 은 `-409` 의 전환 대상 밖이다.** 이 API 까지 옮겼다면 *"`userId` 를 알아야
  `userId` 를 받는"* 막다른 길이 됐다. 그대로 남았기 때문에 이 설계가 성립한다
- 그래서 **네트워크 요청이 한 건도 늘지 않는다**

### 2-5. 순서 문제가 없다 — 확인했다

- `AuthProvider` 자신은 `/auth/session`·`log-in`·`log-out` 만 부른다. **대상 7개를 부르지 않는다**
- 대상을 부르는 컴포넌트 9개는 **전부 `AuthRouteGuard` 아래**에 있다
  (`WalletHistory`·`MileageHistory` 는 `MyProfilePage` 안에 중첩되어 가드를 물려받는다)
- 그 가드는 `status === 'loading'` 동안 children 을 **렌더하지 않는다**(`-128`). 화면이 그려질
  때는 세션 조회가 이미 끝나 있다

> 결론: **`user` 가 `null` 인 채로 이 13곳이 불릴 경로는 없다.** `null` 이면 사용자 상태가 아니라
> **개발 실수**다. 이 사실이 §5-1 의 설계 근거다.

### 2-6. ⚠️ 라우트 경로는 대상이 아니다

`routePaths.ts` 의 `me: '/me'` · `myBets: '/me/bets'` 는 **브라우저 주소**지 API 경로가 아니다.
**바꾸면 화면 링크가 깨진다.** `WalletHistory.tsx:491` · `point-charge/model/types.ts:75` 의
`/me/bets` 언급도 같은 이유로 그대로 둔다.

---

## 3. 어떻게 바뀌는가 — 데이터가 흐르는 길

마일리지 적립 내역을 예로 든 현재 구조다. 나머지 6개도 같은 모양이다.

```text
① MileageHistory.tsx      mileageAdapter.getGrants({page,size}, signal)
        ↓
② mileageAdapterPort.ts   interface getGrants(query, signal)   ← 환경변수가 http/mock 을 꽂는다
        ↓
③ httpMileageAdapter.ts   → fetchMileageGrants(query, signal)
   mockMileageAdapter.ts   → 가짜 데이터 (서버 안 부름)
        ↓
④ mileageApi.ts           '/api/v1/me/mileage-grants' + apiRequest()
        ↓
⑤ app/api/client.ts       fetch + Authorization 헤더 + 응답 봉투 해체
```

`-409` 가 깨뜨리는 것은 **④의 경로 문자열 하나**다. 그런데 새 경로에 필요한 `userId` 는 ①에서만
꺼낼 수 있다. **(C)는 ①이 꺼내서 ②③을 거쳐 ④로 내려보내는 방식**이다.

---

## 4. 결정 — (C) 시그니처 전달

### 4-1. 검토한 세 가지

| | 방식 | 바뀌는 파일 |
|---|---|---|
| (A) | `app/api/` 에 **메모리 보관소**를 두고 ④가 직접 꺼내 쓴다 | 8 |
| (B) | 같은 자리에 **localStorage 보관소** (`-409` 계획서의 (가)) | 8 |
| **(C)** | **API 함수 시그니처에 `userId` 를 넣는다** (`-409` 계획서의 (나)) | **~35** |

### 4-2. (A)·(B) 를 버린 이유

**(B) 를 먼저 버렸다.** `userId` 는 새로고침을 견딜 필요가 없다 — `/auth/session` 이 매번 다시
준다. 저장은 순수한 중복이고, 로그아웃에서 지우기를 놓치면 **다음 사용자의 요청에 이전 사용자
ID 가 실린다.** 토큰이 `localStorage` 에 있는 것은 갱신 수단이 없어 **강제된** 것이지
(`authToken.ts` 주석) 저장이 더 나아서가 아니다.

**(A) 는 파일 8개로 가장 싸지만 네 가지 대가가 있다.**

1. **시그니처가 거짓말을 한다.** `fetchMileageGrants(query, signal)` 만 보면 로그인 의존이 안 보인다
2. 🔴 **개발 실수가 사용자 오류로 위장된다.** 보관소가 비었을 때 던져도, 그 예외는 `async` 함수
   안에서 나므로 rejected Promise 가 되고 화면의 `.catch` 가 잡아
   *"마일리지 적립 내역을 불러오지 못했습니다"* 로 바꾼다. **서버 장애처럼 보인다** — 7개 화면이
   동시에 그렇게 뜨는데 서버 로그에는 아무것도 없다
3. **진실이 두 곳에 산다.** `AuthContext.user.userId` 와 보관소를 `AuthProvider` 가 항상 같이
   갱신한다는 *약속*으로만 유지된다. 코드가 강제하지 않는다
4. **가드 전제(§2-5)에 앱이 매달린다.** 나중에 누가 공개 화면에서 이 API 를 부르면 죽는데,
   그 규칙이 주석에만 있다

3번은 이 저장소가 명시적으로 피해 온 것이다. `mileageAdapterPort.ts` 주석이 말한다 —
*"잔액도 여기 없다. **두 곳이 잔액을 말하면 한쪽만 갱신되는 순간이 생긴다**."*
(A) 는 정확히 그 반대를 한다.

### 4-3. 🔴 (C) 로 확정한 근거

**초안은 (A) 를 추천했다. 다음 세 가지로 뒤집었다.**

**① 설계 논거는 (C) 가 이긴다.** (A) 의 대가 1~4 가 전부 (C) 에는 없다. 인자를 빠뜨리면
**컴파일이 안 된다** — 런타임에 7개 화면이 조용히 죽는 (A) 의 실패 모드와 급이 다르다.

**② 미루기 비용이 평평하지 않다.** 초안에는 *"나중에 (A)→(C) 로 옮겨도 같은 작업량"* 이라고
적었는데 **정확하지 않다.** 파일 개수는 같아도, 그때는 응모 화면이 붙고 `/me/entries` 소비자가
생겨 대상이 늘어난다. **지금이 가장 싸다.**

**③ 지금이 타이밍상 유일하게 빈 창이다.** 응모 FE 티켓(`-373`·`-375`)이 아직 `해야 할 일`이다.
그것들이 시작되면 35파일 diff 가 남의 작업 위에 떨어진다.

**반대 논거도 남겨 둔다** — BE 는 타인 열람을 사지 않았다. `-409` 완료 기준이
*"관리자도 별도 권한 정책 없이 타인 조회를 허용하지 않는다 · 타인 ID 는 403"* 이다. 그래서
오늘 이 인자에 넣을 수 있는 값은 **내 ID 하나뿐**이고, 확장성은 아직 실현되지 않은 값이다.
그럼에도 (C) 를 고른 것은 ①의 실패 모드 차이와 ②③의 타이밍 때문이다.

**규모가 크다고 더 위험한 것은 아니다.** 35파일은 많지만 전부 컴파일러가 강제하는 기계적
변경이고, **빠뜨린 곳을 타입체크가 전부 짚어 준다.** (A) 는 파일 8개로 작지만 컴파일을 통과한
뒤 런타임에 터진다 — 규모와 위험이 반대 방향이다.

---

## 5. 무엇을 할 것인가

### 5-1. 새 훅 — `fe/src/features/auth/hooks/useCurrentUserId.ts`

컴포넌트 9곳에서 `user` 가 `AuthUser | null` 이라는 사실을 **각자 처리하게 두지 않는다.**
그냥 두면 9곳에 `if (user === null) return null`(절대 안 타는 죽은 분기)이나 `user!`(규칙이
피하라는 단언)가 흩어진다.

```ts
export function useCurrentUserId(): string {
  const { user } = useAuth()
  if (user === null) throw new Error('[개발 실수] useCurrentUserId 는 AuthRouteGuard 안에서만…')
  return user.userId
}
```

- **`null` 판정이 한 곳에 모인다.** §2-5 의 근거도 이 파일 주석에 한 번만 적는다
- 반환 타입이 `string` 이라 **호출부 9곳은 분기도 단언도 없다**
- `features/auth/index.ts` 에서 내보낸다. `useWalletBinding` 이 이미 `hooks/` 에 있어 자리가 있다
- ⚠️ **던지면 렌더 중 예외라 화면이 하얗게 된다** — 저장소에 ErrorBoundary 가 없다(확인함).
  대신 (A)와 달리 **네트워크 오류로 위장되지 않고** 스택에 훅 이름이 그대로 찍힌다.
  ErrorBoundary 도입은 이 티켓 범위가 아니다(§7)

### 5-2. api 모듈 6개 — 함수 7개에 `userId` 를 **첫 인자**로

```ts
// 전
export async function fetchMileageGrants(query, signal?) {
  const data = await apiRequest(`${MY_MILEAGE_GRANTS}?${params}`, { signal })

// 후
const usersBase = (userId: string) => `/api/v1/users/${encodeURIComponent(userId)}`
export async function fetchMileageGrants(userId: string, query, signal?) {
  const data = await apiRequest(`${usersBase(userId)}/mileage-grants?${params}`, { signal })
```

- **첫 인자로 통일한다.** 7개가 같은 자리에 있으면 호출부에서 헷갈리지 않는다
- `encodeURIComponent` 를 쓴다. 기존 단건 경로가 이미 그렇게 한다
- **파싱·매핑·에러 처리는 한 줄도 건드리지 않는다.** 이 티켓은 경로만 바꾼다 —
  그것이 회귀 없음의 증명이다

### 5-3. 포트 6개 · http 어댑터 6개 · 목 어댑터 6개

포트에 `userId: string` 을 첫 인자로 넣고, 두 구현이 따라간다.

```ts
// mockMileageAdapter — 쓰지 않지만 받는다
getGrants(_userId: string, query, signal?) { … }
```

- 목업이 **인자를 무시하는 이유를 한 줄 주석으로 남긴다.** 안 적으면 다음 사람이 버그로 읽는다
- 목 어댑터가 목업 데이터를 `userId` 로 거르도록 **바꾸지 않는다.** 목업은 계정 구분이 없고,
  그건 이 티켓의 일이 아니다

### 5-4. 컴포넌트 9개 — 13곳

```tsx
const userId = useCurrentUserId()
…
mileageAdapter.getGrants(userId, { page, size: PAGE_SIZE }, controller.signal)
```

- **`useEffect` 의존성 배열에 `userId` 를 넣는다.** 값은 세션 내내 안 바뀌지만, 빼면 lint 규칙과
  싸우게 되고 "왜 뺐는지"를 설명해야 한다
- 이미 `useAuth()` 를 쓰는 5개 컴포넌트도 **`useCurrentUserId()` 로 바꾸지 않는다.**
  그쪽은 `user` 를 다른 용도로도 쓰고 있어, 필요한 자리에만 `userId` 를 더한다
  (최소 변경 — 훅을 두 개 부르는 모양이 되어도 그게 diff 가 작다)

### 5-5. 작업 순서 — 아래에서 위로, feature 하나씩

**층별로 6개를 한꺼번에 고치지 말고, feature 하나를 끝까지 관통한 뒤 다음으로 간다.**
층별로 가면 중간 상태가 항상 컴파일 실패라 어디까지 했는지 알 수 없다.

```
0. useCurrentUserId 훅 + index.ts 내보내기
1. mileage    (가장 단순 — 메서드 1 · 컴포넌트 1)  ← 여기서 패턴을 확정한다
2. bets       (getMyBets)
3. claims     (getClaim)
4. point-charge (getPointTransactions)
5. point-withdrawal (getWithdrawal · getWithdrawals)
6. auth       (getMyProfile — 호출부 7곳으로 가장 넓다. 패턴이 굳은 뒤 마지막)
```

각 단계마다 `pnpm --filter fe typecheck` 로 **그 feature 가 깨끗해졌는지만** 확인한다.
(§6-6 의 "MR 직전 1회" 규칙은 **최종 검증** 이야기고, 작업 중 진행 확인과는 별개다.
다만 습관적 반복은 피하고 feature 경계에서만 돌린다.)

### 5-7. 🔵 주석에 남은 옛 경로 문자열 (구현 중 추가)

계획서를 쓸 때는 **호출 코드**만 셌는데, 저장소에는 `GET /me`·`GET /me/claims` 처럼 **주석이
설명으로 적어 둔 경로**가 15곳 더 있었다. `-409` 가 그 경로들을 지웠으므로 이 문장들은
**404 가 나는 주소를 정본이라고 가리키는 상태**가 된다.

- 검증 §6-1 이 요구하는 `grep -rn "/api/v1/me" fe/src` **0건**은 이 중 4곳을 포함한다.
  나머지 11곳은 `/api/v1` 접두사 없이 `GET /me` 형태라 그 grep 에 걸리지 않지만 같은 문제다
- **주석 문자열만 바꾼다.** 코드는 건드리지 않는다
- 늘어난 파일 6개: `auth/adapters/mockPointLedger.ts` · `bets/model/types.ts` ·
  `claims/model/types.ts` · `mileage/model/types.ts` · `point-charge/model/types.ts` ·
  `point-withdrawal/model/types.ts` (나머지 9곳은 어차피 고치는 파일 안에 있었다)
- ⚠️ **`/me/bets` 는 제외한다.** 브라우저 라우트다 (§2-6)

### 5-6. 문서

- `fe/docs/` 에 새 문서를 만들지 않는다. 결정 근거는 이 계획서와 결과 문서에 남는다
- `docs/api_convention.md` · `docs/ARCHITECTURE.md` 는 **`-409` 가 갱신한다.** 중복해서 고치지 않는다

---

## 6. 검증

| # | 단계 | 확인 방법 |
|---|---|---|
| 1 | 경로 잔재 | `grep -rn "/api/v1/me" fe/src` 가 **0건**. 라우트 경로(§2-6)는 대상 아님을 눈으로 재확인 |
| 2 | 타입 | `pnpm --filter fe typecheck` 통과 = **13곳을 빠짐없이 고쳤다는 증명** ((C)를 고른 이유) |
| 3 | 목업 회귀 | `mock` 으로 마이페이지·내 베팅·지갑(포인트/마일리지 탭)·수령·인출·베팅이 전과 같이 뜬다 |
| 4 | 세션 복원 | 새로고침 후에도 9개 화면이 정상 동작한다 |
| 5 | 로그아웃 | 로그아웃 → 재로그인 시 **다른 계정으로 들어가면 그 계정 데이터가 나온다** (계정 2개 교차) |
| 6 | 🔴 실연동 | `-409` 브랜치 BE 를 로컬 기동하고 `http` 어댑터로 7경로 호출. **본인 200 확인** |
| 7 | 🔴 타인 차단 | 개발자도구로 경로의 `userId` 를 남의 값으로 바꿔 **403** 이 오는지. BE 완료 기준의 짝 |
| 8 | 정적 검사 | MR 직전 `typecheck` · `lint` 각 1회. 라우트·번들 경계를 안 건드리므로 `fe:build` 는 생략 판단 |

> **6·7 은 이 티켓에서 반드시 한다.** `-399`·`-400` 은 BE 데이터가 없어 실연동을 못 했지만,
> 이번엔 경로 계약 하나만 보면 되고 `-409` 브랜치가 로컬에 있다. **여기서 안 맞으면 두 MR 이
> 같이 나가는 순간 전 화면이 404 다.**

---

## 7. 하지 않을 것

- **`routePaths.ts` 의 `/me`·`/me/bets`** — 브라우저 라우트다 (§2-6)
- **`GET /me/entries` 상수 추가** — FE 소비자가 없다. 응모 에픽이 만들 때 함께
- **`getWithdrawals` 삭제** — 소비자는 없지만 원래 죽어 있던 코드다. 보고만 한다 (§2-3)
- **제출·생성 경로** — `POST /bets` 등은 `/me` 하위가 아니다 (§2-1 ⚠️)
- **`client.ts` 수정** — 경로를 아는 계층이 아니다. `userId` 는 헤더가 아니라 경로에 들어간다
- **목 어댑터가 `userId` 로 데이터를 거르게 하기** — 목업에 계정 구분이 없다 (§5-3)
- **파싱·매핑·에러 처리 손보기** — 경로만 바꾸는 것이 회귀 없음의 증명이다 (§5-2)
- **ErrorBoundary 도입** — 필요해 보이지만(§5-1) 이 티켓 범위 밖이다. 별도 chore 로 제안한다
- **`formatPoint`/`formatMileage` 4중복 정리** — `-400` 이 남긴 별도 chore
- **`docs/api_convention.md` · `ARCHITECTURE.md`** — `-409` 소관
- **BE 코드** — 이 티켓은 FE 만이다

---

## 8. 열린 질문

### 8-1. 브랜치를 아직 못 만들었다 — 착수 전 해소 필요

`feature/S15P21A503-409-user-id-scoped-endpoints` 위에서 `origin/develop` 머지가 미완료 상태다
(`.git/MERGE_HEAD`, 충돌 4개 — `-356` 충전 소프트 적립과 겹침). **다른 세션에서 해소 중이며,
개발 착수 전에 정리하기로 했다.** 이 계획서는 그래서 브랜치 없이 먼저 썼다(untracked 라
브랜치를 옮겨도 남는다).

### 8-2. 브랜치 타입을 `feature/` 로 해도 되는가

`git-convention` 의 타입은 `feature`·`bugfix`·`hotfix`·`docs`·`chore` 뿐이고 `refactor` 가 없다.
신규 기능은 아니지만 설정·의존성도 아니라 **짝 티켓 `-409` 와 같은 `feature/`** 로 맞추려 한다.

### 8-3. 스토리 포인트

(C) 기준 **SP 3** 으로 본다 (`-409` 계획서가 (나) 안을 SP 3 으로 추정했다). 확정되면 Jira 에 넣는다.

### 8-4. 두 MR 을 어떻게 같이 내보내는가

완료 기준이 *"BE MR 과 같은 시점에 머지"* 다. **한쪽만 머지되면 전 화면이 404** 이므로 MR 본문에
서로를 링크하고 리뷰어에게 동시 머지를 명시할 계획이다. 35파일 diff 라 리뷰가 길어질 수 있어
**BE MR 보다 먼저 올려 두는 편**이 안전해 보인다. 팀에서 정한 절차가 있으면 알려 주면 좋겠다.

### 8-5. `-373`·`-375` 와의 순서

§4-3 ③의 근거가 *"응모 FE 가 아직 시작 안 됐다"* 이다. **이 티켓이 먼저 머지되는 것이 전제**다.
이현우가 곧 응모 FE 를 시작할 계획이면 미리 알려 주는 것이 좋겠다.
