# S15P21A503-415 — 본인 조회 API 호출 경로를 사용자 ID 기반으로 전환 (결과)

| 항목 | 값 |
|---|---|
| 티켓 | [S15P21A503-415](https://ssafy.atlassian.net/browse/S15P21A503-415) `[FE] 본인 조회 API 호출 경로를 사용자 ID 기반으로 전환` |
| 유형 · 우선순위 | 작업 · **High** |
| 상위 에픽 | [S15P21A503-104](https://ssafy.atlassian.net/browse/S15P21A503-104) `[DEV] 3.1 사용자는 자신의 정보를 확인할 수 있다` |
| 선행 티켓 | [S15P21A503-409](https://ssafy.atlassian.net/browse/S15P21A503-409) (BE) — **is blocked by** |
| 브랜치 | `feature/S15P21A503-415-user-id-scoped-api-calls` ← `develop` (`df3c911`) |
| 계획서 | [`docs/plan/frontend/S15P21A503-415-user-id-scoped-api-calls.md`](../../plan/frontend/S15P21A503-415-user-id-scoped-api-calls.md) |
| 담당 | 조은진 |

**한 줄 결과** — 프론트의 본인 조회 API 7개를 `/api/v1/me*` 에서 `/api/v1/users/{userId}*` 로
옮겼다. `userId` 는 **새 훅 `useCurrentUserId()` 로 화면에서 꺼내 API 함수 인자로 내려보낸다**.
로컬에서 `-409` 백엔드를 띄워 **7경로 본인 200 · 타인 403** 을 실제로 확인했다.

---

## 0. 이 문서를 읽기 위한 용어

이 저장소를 처음 보는 사람을 위해 세 가지만 먼저 잡는다.

| 용어 | 뜻 |
|---|---|
| **api 모듈** | `features/<도메인>/api/*.ts`. URL 문자열을 만들고 `fetch` 를 부르는 **평범한 함수**다. React 컴포넌트가 아니라서 **훅을 부를 수 없다** |
| **포트 / 어댑터** | 화면은 `getGrants(...)` 같은 **인터페이스(포트)** 만 안다. 환경변수 `VITE_*_ADAPTER` 가 실제 서버를 부르는 `http*Adapter` 나 가짜 데이터를 주는 `mock*Adapter` 를 꽂는다 |
| **`AuthContext`** | 로그인한 사용자(`AuthUser`)를 담은 React Context. `useAuth()` 로 읽는다. **`userId` 는 여기에만 있다** |

이 티켓의 문제는 한 문장으로 줄어든다 —
**`userId` 가 있는 곳(React 안)과 `userId` 가 필요한 곳(React 밖)이 어긋나 있다.**

---

## 1. 왜 했는가

`-409` 가 백엔드의 본인 조회 경로를 옮기면서 **옛 경로를 남기지 않았다.**

```
GET /api/v1/me                     →  GET /api/v1/users/{userId}
GET /api/v1/me/claims              →  GET /api/v1/users/{userId}/claims
GET /api/v1/me/claims/{eventId}    →  GET /api/v1/users/{userId}/claims/{eventId}
GET /api/v1/me/mileage-grants      →  GET /api/v1/users/{userId}/mileage-grants
GET /api/v1/me/point-transactions  →  GET /api/v1/users/{userId}/point-transactions
GET /api/v1/me/withdrawals         →  GET /api/v1/users/{userId}/withdrawals
GET /api/v1/me/withdrawals/{id}    →  GET /api/v1/users/{userId}/withdrawals/{id}
```

프론트를 그대로 두면 **마이페이지 · 내 베팅 · 지갑 내역 · 마일리지 · 수령 · 인출 · 베팅 화면이
전부 404** 가 된다. 이 티켓은 그 짝이다. **두 MR 은 같은 시점에 머지되어야 한다.**

---

## 2. 구조 — 무엇이 어디에 생겼는가

### 2-1. 값이 흐르는 길 (마일리지 예시, 나머지 6개도 같은 모양)

```text
                      ┌──────────────────────────── React 안 ────────────────────────────┐
  AuthContext         │  useCurrentUserId()  ──►  userId: string                          │
  (userId 보관)        │        │                                                          │
                      │        ▼                                                          │
① MileageHistory.tsx  │  mileageAdapter.getGrants(userId, {page,size}, signal)            │
                      └────────│──────────────────────────────────────────────────────────┘
                               ▼
② mileageAdapterPort.ts   getGrants(userId, query, signal)      ← 인터페이스(계약)
                               ▼
③ httpMileageAdapter.ts   fetchMileageGrants(userId, query, signal)
   mockMileageAdapter.ts  _userId 를 받고 무시 (목업엔 계정 구분이 없다)
                               ▼            ┌──────────────── React 밖 ────────────────┐
④ mileageApi.ts           `${usersBase(userId)}/mileage-grants?…` + apiRequest()
                               ▼
⑤ app/api/client.ts       fetch + Authorization 헤더 + 응답 봉투 해체   ← 안 건드렸다
```

**바뀐 것은 ①에서 ④까지 `userId` 를 손으로 넘기는 것뿐이다.** ⑤ `client.ts` 는 경로를 모르는
공용 계층이라 그대로 뒀다 (`userId` 는 헤더가 아니라 경로에 들어간다).

### 2-2. 파일 지도

```
fe/src/features/
├── auth/
│   ├── hooks/useCurrentUserId.ts        🆕 새 파일 — userId 를 꺼내는 유일한 자리
│   ├── index.ts                            └ 내보내기 한 줄 추가
│   ├── api/authApi.ts                   ✏️ ME 상수 → usersBase(userId)
│   ├── adapters/{authAdapterPort,httpAuthAdapter,mockAuthAdapter}.ts
│   └── components/MyProfilePage.tsx
├── bets/            api · adapters ×3 · components ×2 (MyBetsPage, PlaceBetPage)
├── claims/          api · adapters ×3 · components ×1 (ClaimPage)
├── mileage/         api · adapters ×3 · components ×1 (MileageHistory)
├── point-charge/    api · adapters ×3 · components ×2 (WalletHistory, ChargeConfirmPage)
└── point-withdrawal/api · adapters ×3 · components ×2 (WithdrawPage, WithdrawConfirmPage)
```

**총 41개 파일 (신규 1 · 수정 40), `+228 −103`.**

| 층 | 개수 | 무엇이 바뀌었나 |
|---|---|---|
| 훅 | 1 (신규) | `useCurrentUserId()` |
| api 모듈 | 6 | 함수 7개에 `userId` 를 **첫 인자**로 추가 · 경로 문자열 교체 |
| 포트 | 6 | 메서드 7개 시그니처 |
| http 어댑터 | 6 | 인자 전달 |
| mock 어댑터 | 6 | `_userId` 로 받고 무시 |
| 화면 컴포넌트 | 9 | 호출부 13곳 + `useEffect` 의존성 |
| 주석만 | 6 | 옛 경로 문자열 (§4-3) |
| 배럴 | 1 | `auth/index.ts` |

> develop 머지 뒤 **파일 2개가 더 붙었다** — `betting-events/components/PublicEventDetail.tsx`
> (새 호출부)와 `bets/hooks/useBetSubmission.ts`(주석). 둘 다 `-411` 이 만든 파일이다 (§6-2).

---

## 3. 🔴 핵심 결정 — `userId` 를 어디서 가져오는가

티켓의 완료 기준이 *"세션 `userId` 접근 방식을 정하고 근거를 결과 문서에 남긴다"* 였다.

### 3-1. 검토한 세 가지

| | 방식 | 파일 수 | 결과 |
|---|---|---|---|
| (A) | `app/api/` 에 **메모리 보관소**를 두고 api 모듈이 직접 꺼내 쓴다 | 8 | ✗ |
| (B) | 같은 자리에 **localStorage 보관소** | 8 | ✗ |
| **(C)** | **API 함수 시그니처에 `userId` 를 넣는다** | **41** | ✅ **채택** |

### 3-2. (B) 를 버린 이유 — 저장할 이유가 없다

`userId` 는 새로고침을 견딜 필요가 없다. `GET /auth/session` 이 매번 다시 준다. 저장은 순수한
중복이고, **로그아웃에서 지우기를 놓치면 다음 사용자의 요청에 이전 사용자 ID 가 실린다.**
토큰이 `localStorage` 에 있는 것은 갱신 수단이 없어 강제된 것이지 저장이 더 나아서가 아니다.

### 3-3. (A) 를 버린 이유 — 실패가 사용자 오류로 위장된다

(A) 가 파일 8개로 제일 싸다. 그런데 **보관소가 비어 있을 때 무슨 일이 일어나는지**가 다르다.

```
(A)  보관소가 비었다 → api 함수가 던진다 → async 함수 안이라 rejected Promise
     → 화면의 .catch 가 잡는다 → "마일리지 적립 내역을 불러오지 못했습니다"
     → 7개 화면이 동시에 그렇게 뜨는데 서버 로그에는 아무것도 없다   ← 서버 장애로 보인다

(C)  인자를 빠뜨렸다 → 컴파일이 안 된다                              ← 배포되지 않는다
```

여기에 더해 (A) 는 **진실을 두 곳에 둔다.** `AuthContext.user.userId` 와 보관소를
`AuthProvider` 가 항상 같이 갱신한다는 *약속*으로만 유지된다. 이 저장소는 그 패턴을 명시적으로
피해 왔다 — `mileageAdapterPort.ts` 주석이 *"잔액도 여기 없다. 두 곳이 잔액을 말하면 한쪽만
갱신되는 순간이 생긴다"* 고 적어 둔 그것이다.

### 3-4. 규모와 위험은 반대 방향이다

41파일은 많지만 **전부 컴파일러가 강제하는 기계적 변경**이고, 빠뜨린 곳은 `typecheck` 가 전부
짚어 준다. (A) 는 8파일로 작지만 **컴파일을 통과한 뒤 런타임에 터진다.**

### 3-5. 남겨 두는 반대 논거

BE 는 **타인 열람을 사지 않았다.** `-409` 의 `SelfOnlyGuard` 는 관리자에게도 타인 조회를
허용하지 않는다(§5 에서 403 확인). 그래서 오늘 이 인자에 넣을 수 있는 값은 **내 ID 하나뿐**이고,
"확장성" 은 아직 실현되지 않은 값이다. 그럼에도 (C) 를 고른 것은 §3-3 의 실패 모드 차이 때문이고,
지금이 응모 FE(`-373`·`-375`)가 시작되기 전 **41파일 diff 가 남의 작업과 겹치지 않는 유일한
창**이기 때문이다.

---

## 4. 코드 — 파일별로 무엇을 왜

### 4-1. 새 훅 `fe/src/features/auth/hooks/useCurrentUserId.ts`

```ts
export function useCurrentUserId(): string {
  const { user } = useAuth()
  if (user === null) {
    throw new Error(
      'useCurrentUserId 는 로그인 상태에서만 쓸 수 있습니다. AuthRouteGuard 안에서 부르세요.',
    )
  }
  return user.userId
}
```

**반환 타입이 `string` 인 것이 핵심이다.** `useAuth().user` 를 그대로 쓰면 호출부 9곳마다
절대 타지 않는 `if (user === null) return null` 분기나 `user!` 단언이 하나씩 생긴다. 판정을
여기 한 곳에 모으면 **호출부에는 분기도 단언도 없다.**

**`null` 인 채로 불릴 경로가 없다는 근거** (이 훅 주석에 한 번만 적었다):

- `AuthProvider` 자신은 `/auth/session`·`log-in`·`log-out` 만 부른다 — 대상 7개를 부르지 않는다
- 부르는 자리는 두 종류뿐이고 둘 다 앞이 막혀 있다
  1. **`AuthRouteGuard` 아래 화면** — 그 가드는 `status === 'loading'` 동안 children 을
     **렌더하지 않는다**(`-128`). `WalletHistory`·`MileageHistory` 는 `MyProfilePage` 안에
     중첩되어 가드를 물려받는다
  2. **공개 화면 안의 로그인 전용 조각** — 부모가 `status === 'loading'` 과 `user === null` 을
     먼저 걸러낸 뒤에만 렌더한다 (`PublicEventDetail` → `BettingSection` → `AuthedBetting`)

> 2번은 **develop 을 머지하면서 생겼다** (§6-1). 처음에는 *"전부 `AuthRouteGuard` 아래"* 라고
> 단정해 두었는데, `-411` 이 공개 라우트에 로그인 전용 조각을 만들면서 그 전제가 좁아졌다.
> 주석과 오류 메시지를 함께 넓혔다 — **틀린 불변식을 주석에 남겨 두는 것이 더 나쁘다.**

⚠️ **던지면 렌더 중 예외라 화면이 하얗게 된다** — 저장소에 ErrorBoundary 가 없다(확인함).
대신 (A)와 달리 **네트워크 오류로 위장되지 않고** 스택에 훅 이름이 그대로 찍힌다.
ErrorBoundary 도입은 이 티켓 범위 밖이다 (§7-5).

### 4-2. api 모듈 6개 — 같은 한 줄이 6번

기존에는 도메인마다 SCREAMING_CASE 상수 하나였다. 그 자리를 **같은 모양의 함수 하나**로 바꿨다.

```ts
// 전
const MY_MILEAGE_GRANTS = '/api/v1/me/mileage-grants'
export async function fetchMileageGrants(query, signal?) {
  const data = await apiRequest(`${MY_MILEAGE_GRANTS}?${params}`, { signal })

// 후
/** 본인 조회 경로의 뿌리. `userId` 는 경로 조각이라 인코딩한다 (S15P21A503-415). */
const usersBase = (userId: string) => `/api/v1/users/${encodeURIComponent(userId)}`
export async function fetchMileageGrants(userId: string, query, signal?) {
  const data = await apiRequest(`${usersBase(userId)}/mileage-grants?${params}`, { signal })
```

- **`userId` 는 항상 첫 인자다.** 7개가 같은 자리에 있으면 호출부에서 헷갈리지 않는다
- `encodeURIComponent` 를 쓴다. 기존 단건 경로(`{eventId}`·`{id}`)가 이미 그렇게 한다
- **`usersBase` 를 공용 모듈로 빼지 않았다.** 도메인마다 경로 상수를 자기 api 모듈에 두는 것이
  이 저장소의 기존 모양이고, 한 줄짜리 헬퍼를 위해 새 층을 만들 이유가 없다
- 🔴 **파싱·매핑·에러 처리는 한 줄도 건드리지 않았다.** 경로만 바꾼 것이 회귀 없음의 증명이다

⚠️ 같은 파일의 **제출·생성 경로는 대상이 아니라 그대로다** — `POST /bets` · `POST /claims` ·
`POST /point-transactions/charges|withdrawals` · `GET /point-transactions/charges/{id}` 는
`/me` 하위가 아니었다.

### 4-3. 목 어댑터 6개 — 받고 무시한다

```ts
// `userId` 는 포트가 요구해서 받을 뿐 쓰지 않는다. 목업에는 계정 구분이 없다 (S15P21A503-415).
async getGrants(_userId: string, query: MileageGrantsQuery): Promise<MileageGrantsPage> { … }
```

**이유를 주석으로 남긴 것이 중요하다.** 안 적으면 다음 사람이 "인자를 안 쓰는 버그" 로 읽는다.
목업 데이터를 `userId` 로 거르도록 바꾸지 않았다 — 목업에 계정 구분이 없고, 그건 이 티켓 일이
아니다.

### 4-4. 화면 컴포넌트 9개 — 13곳

```tsx
const userId = useCurrentUserId()
…
mileageAdapter.getGrants(userId, { page, size: PAGE_SIZE }, controller.signal)
…
}, [userId, page, retryCount])
```

- **`useEffect` 의존성 배열에 `userId` 를 넣었다.** 값은 세션 내내 안 바뀌지만, 빼면 lint 규칙과
  싸우게 되고 "왜 뺐는지" 를 설명해야 한다
- **이미 `useAuth()` 를 쓰는 5개 컴포넌트도 `useCurrentUserId()` 로 바꾸지 않았다.** 그쪽은
  `user` 를 다른 용도(지갑 주소 등)로도 쓰고 있어, 필요한 자리에만 `userId` 를 더했다 — 훅을
  두 개 부르는 모양이 되어도 그게 diff 가 작다 (최소 변경)
- `ClaimPage`·`WithdrawConfirmPage`·`PlaceBetPage` 는 바깥 컴포넌트가 `useAuth()` 로 가드하고
  **안쪽 컴포넌트에서 실제 호출이 일어난다.** 그래서 훅을 안쪽(`ClaimView`·`WithdrawResultView`·
  `PlaceBetContent` 등)에서 불렀다

### 4-5. 🔵 계획에 없던 것 — 주석에 남은 옛 경로 15곳

계획서를 쓸 때는 **호출 코드**만 셌는데, 저장소에는 `GET /me`·`GET /me/claims` 처럼 **주석이
설명으로 적어 둔 경로**가 15곳 더 있었다. `-409` 가 그 경로들을 지웠으므로 이 문장들은
**404 가 나는 주소를 "정본" 이라고 가리키는 상태**가 된다.

- 티켓 완료 기준의 `grep -rn "/api/v1/me" fe/src` **0건**이 이 중 4곳을 포함한다.
  나머지 11곳은 `/api/v1` 접두사 없이 `GET /me` 형태라 그 grep 에는 안 걸리지만 같은 문제다
- **주석 문자열만 바꿨다. 코드는 건드리지 않았다**
- 이것 때문에 계획서에 없던 파일 6개가 늘었다 (`*/model/types.ts` 5개 + `mockPointLedger.ts`).
  계획서에 §5-7 로 기록했다

⚠️ **`/me/bets` 는 제외했다.** 브라우저 라우트지 API 경로가 아니다 (§7).

---

## 5. 검증 결과

### 5-1. 정적 검사

| # | 명령 | 결과 |
|---|---|---|
| 1 | `pnpm typecheck` (루트, `fe`·`be`·`contracts`·`shared` 전부) | ✅ 통과 |
| 2 | `pnpm lint` (루트 — `be`·`@app/shared` eslint) | ✅ 통과 |
| 3 | `pnpm --filter fe lint` (oxlint) | ✅ 통과 |
| 4 | `pnpm fe:build` | ✅ 통과 (340 modules · 473.68 kB, gzip 134 kB) |
| 5 | `grep -rn "/api/v1/me" fe/src` | ✅ **0건** |
| 6 | `grep -rn "GET /me\|/me/claims\|/me/entries\|/me/mileage\|/me/point-transactions\|/me/withdrawals" fe/src` | ✅ **0건** |
| 7 | `routePaths.ts` 의 `/me`·`/me/bets` 와 화면 링크 | ✅ 그대로 (건드리지 않음) |

> **루트 `pnpm lint` 는 fe 를 린트하지 않는다** — 스크립트가 `--filter be --filter @app/shared`
> 로 한정돼 있다. 그래서 3번을 따로 실행했다. **CI 는 `run-ci.sh` 의 `fe)` 분기에서 같은
> `pnpm --filter fe lint` 를 돌리므로 파이프라인에는 구멍이 없다** (§7-2).

**1번(typecheck)이 이 설계를 고른 이유의 증명이다** — 호출부 13곳 중 하나라도 빠뜨렸으면
여기서 멈춘다.

> 계획서 §6-8 은 `fe:build` 를 생략해도 된다고 판단했는데, MR 템플릿에 "빌드 통과" 칸이 있어
> 그냥 돌렸다. 미확인으로 남기는 것보다 싸다.

### 5-2. 🔴 실연동 — `-409` 백엔드를 실제로 띄웠다

`-409` 브랜치를 **git worktree** 로 따로 체크아웃해 백엔드를 기동하고(`CHAIN_ADAPTER=mock` —
체인 없이 API 만 보는 설정, `be/.env` 주석이 안내하는 값), 프론트는 이 브랜치 그대로
`VITE_*_ADAPTER=http` 로 붙였다. 시드 계정 `user01`(id=2) · `user02`(id=3).

**① 본인 조회 7경로 — `user01` 토큰**

| 경로 | 결과 |
|---|---|
| `GET /api/v1/users/2` | **200** |
| `GET /api/v1/users/2/claims?page=1&size=5` | **200** |
| `GET /api/v1/users/2/claims/3` | **200** (화면 경유) |
| `GET /api/v1/users/2/mileage-grants?page=1&size=5` | **200** |
| `GET /api/v1/users/2/point-transactions?page=1&size=5` | **200** |
| `GET /api/v1/users/2/withdrawals?page=1&size=5` | **200** |
| `GET /api/v1/users/2/withdrawals/1` | 404 — **도메인 404**(`"인출 건을 찾을 수 없습니다"`)라 핸들러가 돌았다. 없는 라우트는 메시지 없는 `NOT_FOUND` 로 온다(대조 확인함) |

**② 옛 경로는 정말로 사라졌다** — `/api/v1/me`·`/me/claims`·`/me/mileage-grants`·
`/me/point-transactions`·`/me/withdrawals` 전부 **404**. 이 티켓이 없으면 화면이 깨진다는 것이
말이 아니라 관측이다.

**③ 화면에서 확인 (`http` 어댑터, 로그인 → 브라우저 네트워크 탭)**

| 화면 | 나간 요청 | 결과 |
|---|---|---|
| 마이페이지 `/me` | `/users/2`, `/users/2/point-transactions?page=1&size=5` | 200 · 잔액 50,000 P / 500 M 표시 |
| 마이페이지 마일리지 탭 | `/users/2/mileage-grants?page=1&size=5` | 200 · 총 2건 |
| 내 베팅 `/me/bets` | `/users/2/claims?page=1&size=20` | 200 · 정산 결과 렌더 |
| 수령 `/me/bets/3/claim` | `/users/2/claims/3` | 200 |
| 인출 `/withdraw` | `/users/2` | 200 · 인출 가능액 50,000 P |
| 베팅 `/events/1/bet` | `/users/2` + `/betting-events/1` | 200 |

**④ 타인 차단 (완료 기준의 짝)** — `user01` 토큰으로 `userId` 만 남의 값으로 바꿔 호출

| | 결과 |
|---|---|
| `/users/3` 및 그 하위 6경로 전부 | **403** |
| `/users/999` (없는 사용자) | **403** — 존재 여부를 흘리지 않는다 |
| 토큰 없이 `/users/2` | **401** |

앱 안에서 앱의 토큰으로 직접 `fetch` 해도 같았다 (`/users/3`→200, `/users/2`→403).

**⑤ 세션 복원** — `/me` 에서 새로고침(F5) 후에도 `/users/2` 계열 호출이 그대로 나가고 화면이
정상 렌더된다.

**⑥ 계정 교차** — 로그아웃 → `user02` 로 재로그인하면 요청이 **`/users/3` 로 바뀌고** 그 계정의
값(12,000 P / 300 M)이 나온다. 이전 사용자 ID 가 남지 않는다.

### 5-3. 목업 회귀

`fe/.env.local` 로 임시 `mock` 전환 후 확인하고 **파일을 지웠다**(`.env.local` 은 gitignore 대상).

| 화면 | 결과 |
|---|---|
| 마이페이지 (프로필 · 지갑 내역) | ✅ 전과 같이 렌더 (12,000 P / 1,200 M, 인출 5건 · 5쪽) |
| 마이페이지 마일리지 탭 | ✅ 총 10건 · 쪽 나누기 정상 |
| 내 베팅 | ✅ 접수됨/확정/거절 4건 · 정산 근거 렌더 |
| 수령 `/me/bets/2/claim` | ✅ "아직 결과를 기다리는 중입니다" |
| 인출 `/withdraw` · 충전 `/charge` | ✅ 정상 |

목 어댑터는 `_userId` 를 무시하므로 동작이 바뀌지 않는 것이 기대값이고, 그대로였다.

### 5-4. 환경 원복

검증을 위해 만든 것은 전부 되돌렸다.

- `-409` worktree → `git worktree remove` 로 제거 (`git worktree list` 로 확인)
- `fe/.env.local` → 삭제 · `fe/.env` 는 **바뀌지 않았다** (`http` 그대로)
- `be/.env` → **바뀌지 않았다** (백업과 `diff` 일치). `CHAIN_ADAPTER=mock` 은 worktree 사본에만
- 띄웠던 BE · FE 서버 → 종료
- `contracts/deployments/31337.json` 의 수정은 **이 세션 이전부터 있던 것**이고 건드리지 않았다

---

## 6. develop 머지 (MR 올린 뒤)

### 6-1. 무엇이 부딪혔나

MR 을 올린 뒤 `develop` 이 5커밋 움직였고, 그중 **`-411`(이벤트 상세 인라인 베팅)과
`-391`(충전·인출 리뷰 반영)이 이 티켓과 같은 화면 파일을 건드려** 충돌 4곳이 났다.

| 파일 | develop 이 한 것 | 해결 |
|---|---|---|
| `MyProfilePage.tsx` | `retryCount` → `reloadCount` 개명 | develop 이름 + `userId` 의존성 |
| `PlaceBetPage.tsx` | 제출 절차를 `useBetSubmission` 훅으로 분리, `useWalletBinding` import 제거 | develop import 목록에 `useCurrentUserId` 만 추가 |
| `WalletHistory.tsx` | `onSettled` prop · 폴링 타이머 정리 · `refreshCount` 의존성 | develop 것 전부 유지 + `userId` |
| `WithdrawConfirmPage.tsx` | "실패도 잔액을 읽는다" 문단 추가 | develop 문단 유지, 경로 문자열만 정정 |

**한 곳도 develop 쪽 변경을 버리지 않았다.** `git diff origin/develop` 으로 확인했고, 이 브랜치가
develop 위에 얹는 것은 `userId` 배선뿐이다.

### 6-2. 🔴 충돌보다 중요했던 것 — 새 호출부

`-411` 이 **`getMyProfile` 을 부르는 자리를 하나 더 만들었다.** 충돌로 표시되지 않는다
(새 파일·새 함수라 자동 병합된다). 타입체크가 잡았다.

```
fe/src/features/betting-events/components/PublicEventDetail.tsx
  └ AuthedBetting  →  authAdapter.getMyProfile(controller.signal)   ← 인자가 없다
```

여기가 **공개 라우트(`/events/:id`)** 라서 §4-1 의 전제를 확인해야 했다. 확인 결과 안전하다 —
`BettingSection` 이 `status === 'loading'` 과 `user === null` 을 각각 early return 으로 걸러낸
뒤에만 `AuthedBetting` 을 렌더한다. 그래서 훅을 그대로 썼고, **훅 주석의 전제를 넓혔다.**

`-411` 이 옮겨 간 `useBetSubmission.ts` 주석에도 옛 경로가 딸려가 있어 함께 정정했다.

> **이것이 (C) 를 고른 이유가 실제로 값을 한 사례다.** 메모리 보관소 안이었다면 `-411` 의 새
> 호출부는 **컴파일을 그대로 통과하고**, 이벤트 상세에서 잔액만 조용히 안 뜨는 형태로 남았을
> 것이다. 시그니처가 강제하니 머지하는 그 자리에서 막혔다.

### 6-3. 머지 후 재검증

| 명령 | 결과 |
|---|---|
| `pnpm --filter fe typecheck` | ✅ 통과 (새 호출부 배선 전에는 실패했다) |
| `pnpm --filter fe lint` (oxlint) | ✅ 통과 |
| `pnpm fe:build` | ✅ 통과 (341 modules · 483.50 kB) |
| `grep -rn "/api/v1/me\|GET /me" fe/src` | ✅ **0건** (`-411` 이 새로 들여온 2곳 포함해 정리) |

⚠️ **머지 후 실연동은 다시 돌리지 않았다.** §5-2 의 확인은 머지 전 코드 기준이다. 경로를 만드는
코드(`usersBase()`)와 7개 함수 시그니처는 머지로 바뀌지 않았고, 바뀐 것은 호출부 배선이라
타입체크가 덮는 범위다. 다만 **`PublicEventDetail` 의 새 호출부는 화면으로 확인하지 못했다.**

---

## 7. 아직 안 끝난 것 / 남은 위험

### 7-1. 🔴 두 MR 을 같이 머지해야 한다

완료 기준이 *"BE MR 과 같은 시점에 머지"* 다. **한쪽만 머지되면 전 화면이 404** 다.

- `-409`(BE) 가 먼저 머지되면 → 프론트가 `/me` 를 불러 404
- 이 MR 이 먼저 머지되면 → 프론트가 `/users/{id}` 를 불러 404

MR 본문에 서로를 링크하고 리뷰어에게 동시 머지를 명시할 계획이다. **41파일 diff 라 리뷰가
길어질 수 있어 BE MR 보다 먼저 올려 두는 편이 안전해 보인다.** 팀에서 정한 절차가 있으면 그쪽을
따른다.

### 7-2. 루트 `pnpm lint` 와 FE — 위험은 아니고 안내 문구 문제다

`package.json` 의 `lint` 는 `pnpm --filter be --filter @app/shared lint` 라 **FE 를 린트하지
않는다.** 처음에는 이것을 파이프라인 구멍으로 적었는데, 확인해 보니 아니다 —
`infra/jenkins/run-ci.sh` 의 `fe)` 분기가 `pnpm --filter fe lint`·`typecheck`·`build` 를 돌린다.
**CI 에서는 반드시 걸린다.**

남는 것은 로컬 안내뿐이다. CLAUDE.md §5 가 "MR 직전 `pnpm lint`" 라고만 적어 두어서, FE 만
바꾼 사람이 그대로 따르면 **로컬에서는 oxlint 가 안 돌고 CI 에서 한 바퀴 늦게 알게 된다.**
이번에는 `pnpm --filter fe lint` 를 따로 돌려 통과를 확인했다. 조치할 위험이 아니라 기록만
남긴다.

### 7-3. 실행하지 못한 검증

| 대상 | 왜 못 했나 |
|---|---|
| `getWithdrawal` (`/users/{id}/withdrawals/{id}`) 의 **화면 경유** 확인 | 인출 결과 화면은 **인출을 실제로 접수해야** 도달한다. 접수에는 MetaMask 서명이 필요하고 이 환경에 지갑이 없다. **API 레벨로는 확인했고**(§5-2 ①), URL 을 만드는 코드는 나머지 6개와 같은 `usersBase()` 한 줄이다 |
| 충전·인출 **완료 후 잔액 재조회**(`ChargeResultView`·`WithdrawResultView` 의 `getMyProfile`) | 같은 이유. 부르는 함수는 마이페이지·인출 화면에서 200 을 확인한 그 `getMyProfile` 이다 |
| **`PublicEventDetail` 의 새 호출부** | develop 머지로 생겼다(§6-2). 타입체크·빌드는 통과했지만 **화면으로는 확인하지 못했다** — 실연동 확인(§5-2)을 머지 전에 마쳤기 때문이다 |
| `pnpm test` (BE 단위·e2e) | FE 만 바뀐 티켓이라 대상이 아니다. `-409` 가 자기 e2e(`user-scoped-paths.e2e-spec.ts` 등)를 갖고 있다 |

### 7-4. 소비자 없는 포트 메서드 — `getWithdrawals`

`WithdrawalAdapter.getWithdrawals` 는 **호출하는 컴포넌트가 없다.** `-401` 이 지갑 내역을
`/point-transactions` 하나로 합치면서 소비자가 사라졌다. 이번에 경로는 함께 전환했지만
**지우지 않았다** — 원래부터 죽어 있던 코드는 요청받았을 때만 지운다(CLAUDE.md 2-3).
**보고만 한다.**

### 7-5. 만들지 않은 것

- **`GET /users/{userId}/entries`(응모 이력) 상수** — FE 소비자가 없다. 응모 에픽(`-373`~`-380`)이
  그 화면을 만들 때 함께 추가한다. BE 에는 이미 라우트가 있다(확인함)
- **`GET /users/{userId}/balance`** — 위와 같다. BE 에 있고 FE 소비자가 없다
- **ErrorBoundary** — `useCurrentUserId()` 가 던지면 화면이 하얗게 된다(§4-1). 필요해 보이지만
  이 티켓 범위 밖이라 **별도 chore 로 제안한다**
- **`formatPoint`/`formatMileage` 4중복 정리** — `-400` 이 남긴 별도 chore. 그대로 둔다

### 7-6. 순서 — `-373`·`-375` 보다 먼저 머지되는 것이 전제

이 설계를 지금 하기로 한 근거 중 하나가 *"응모 FE 가 아직 시작 안 됐다"* 였다. 응모 FE 가
먼저 시작되면 41파일 diff 가 남의 작업 위에 떨어진다.
