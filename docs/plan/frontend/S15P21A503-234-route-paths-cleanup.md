# [S15P21A503-234] 라우트 경로 상수화와 잔여 정리 작업 계획

- **티켓**: [S15P21A503-234](https://ssafy.atlassian.net/browse/S15P21A503-234) — `[FE] 라우트 경로 상수화와 잔여 정리`
- **브랜치**: `feature/S15P21A503-234-route-paths-cleanup`
- **담당**: 임지영
- **상위 에픽**: [S15P21A503-84](https://ssafy.atlassian.net/browse/S15P21A503-84) `[DEV] 1.2 사용자가 배팅 목록을 조회한다.`

**완료 기준**

1. 라우트 경로 문자열이 `app/routePaths.ts` 한 곳에만 있다
2. 어댑터 환경변수에 오타를 넣으면 앱이 뜨지 않는다

---

## 1. 왜 이 작업이 필요한가

[`-233`](https://ssafy.atlassian.net/browse/S15P21A503-233) 과 같은 파일 계열을 건드리는
정리 작업이다. **급하지 않지만 미루면 같은 파일을 두 번 건드리게 된다.**

`-233` 이 넘긴 항목과, 백엔드 `-230` 이 추가한 에러 코드가 여기 모인다.

## 2. 고칠 것

### 2-1. 라우트 경로가 세 곳에 흩어져 있다

```
app/routes.tsx                                path="/admin"  ·  path="events"     ← 상대경로
betting-events/components/AdminEventCreate.tsx  to="/admin/events"   (2곳)        ← 절대경로
betting-events/components/AdminEventList.tsx    to="/admin/events/new"            ← 절대경로
```

**정의는 상대경로인데 링크는 절대경로라 grep 으로도 대응이 안 보인다.**
`/admin/events` 를 바꾸려면 `routes.tsx` 에서 `"events"` 를 찾아야 하는데, 그 문자열만 보고는
어느 링크와 짝인지 알 수 없다.

`SIGNUP_PATH` 만 상수인데 **쓰는 곳이 자기 파일뿐**이라 일관성도 없다.

### 2-2. 라우트 구멍 세 개

| 경로 | 지금 | 문제 |
|---|---|---|
| `/` | 매칭되는 라우트 없음 | **빈 화면.** 주소창에 도메인만 치면 아무것도 안 나온다 |
| `*` | 매칭되는 라우트 없음 | 오타로 들어와도 **빈 화면.** 404 인지 알 수 없다 |
| `/admin` | 빈 `<Outlet />` | 자식 라우트가 없어 **아무것도 안 그린다** |

셋 다 **오류도 안 나고 아무것도 안 보인다.** 사용자는 앱이 죽었다고 생각한다.

### 2-3. 어댑터가 env 오타를 삼킨다

```ts
const adapterName: string = import.meta.env.VITE_PREDICTION_EVENTS_ADAPTER ?? 'mock'

export const adminBettingEventsAdapter =
  adapterName === 'http' ? new HttpBettingEventsAdapter() : new MockBettingEventsAdapter()
```

`htpp` 라고 오타를 내면 `'http'` 가 아니므로 **조용히 목업으로 떨어진다.**
백엔드를 붙였는데 가짜 데이터가 나오는 상황을 한나절 헤맨다.

`authAdapter` 는 이미 `throw` 로 막고 있다. 같은 방식으로 맞춘다.

### 2-4. 주석 두 개가 사실과 다르다 (백엔드가 지적)

- `auth/model/types.ts:3` — *"`packages/shared` 가 나오면 이 파일을 지운다"*
  → **패키지는 나왔지만 인증 DTO 는 거기 없다.** 이 주석을 믿고 지우면 전부 깨진다
- `wallet/model/types.ts:2` — `packages/contracts` 는 옛 이름이다

### 2-5. `.env.example` 의 낡은 설명 두 줄

- *"contracts 에는 DemoEmitter 와 Ping 뿐"* → `PredictionMarket` · `PointToken` 이 생겼다
- *"백엔드는 `CHAIN_CONTRACT_ADDRESS` 로 부른다"* → 그 이름은 삭제됐고 **주소가 두 개다**

### 2-6. 공통 에러 코드 3종이 빠져 있다 (`-233` 에서 넘김)

백엔드 `-230` 이 추가했다.

| BE `ERROR_CODES` | FE `CommonErrorCode` |
|---|---|
| `INVALID_REQUEST` · `VALIDATION_FAILED` · `UNAUTHORIZED` · `FORBIDDEN` · `NOT_FOUND` · `INTERNAL_ERROR` | ✅ 있음 |
| **`CONFLICT`** · **`UNPROCESSABLE_ENTITY`** · **`TOO_MANY_REQUESTS`** | ❌ 없음 |

백엔드가 주석으로 명시적으로 요청했다.

> `fe/src/app/types.ts` 의 `CommonErrorCode` 와 맞춘다

**터지지는 않는다.** `ERROR_MESSAGES` 가 `Record<string, string>` 이라 모르는 코드는 폴백으로
떨어진다. 다만 **중복 가입 같은 `CONFLICT` 상황에 "요청을 처리하지 못했습니다. 잠시 후 다시
시도해 주세요" 라는 엉뚱한 문구**가 나간다. 다시 시도해도 될 리가 없다.

## 3. 무엇을 할 것인가

### 3-1. `app/routePaths.ts` [신규]

```ts
const ADMIN = '/admin'

export const ROUTE_PATHS = {
  home: '/',
  signup: '/signup',
  admin: ADMIN,
  adminEvents: `${ADMIN}/events`,
  adminEventCreate: `${ADMIN}/events/new`,
} as const
```

**중첩 라우트에도 절대경로를 쓴다.** react-router 는 부모 경로로 시작하는 절대경로 자식을
허용한다. 상대경로를 쓰면 `"events"` 라는 조각이 다시 생겨 상수와 링크가 갈라진다.

`routes.tsx` 의 `SIGNUP_PATH` 는 제거하고 `ROUTE_PATHS.signup` 으로 대체한다.

### 3-2. 라우트 구멍 메우기

| 경로 | 할 것 |
|---|---|
| `/` | 지금 있는 화면으로 가는 링크를 둔 **최소 홈** |
| `/admin` | `index` 라우트로 `/admin/events` 에 **리다이렉트** |
| `*` | **404 화면** + 홈으로 가는 링크 |

**홈을 리다이렉트로 때우지 않는다.** `/admin/events` 로 보내면 일반 사용자에게 관리자 화면이
첫 화면이 된다. 회원가입과 관리자 두 갈래를 보여주는 편이 정직하다.

지금 화면이 셋뿐이라 홈은 **링크 두 개짜리**다. 사용자 화면이 늘면 그때 바꾼다.

### 3-3. 어댑터 env — 이름 변경 + `throw`

```ts
VITE_PREDICTION_EVENTS_ADAPTER  →  VITE_BETTING_EVENTS_ADAPTER
```

⚠️ **기본값(`?? 'mock'`)을 없앤다.**

이름만 바꾸고 기본값을 남기면, 팀원의 기존 `.env` 에는 **새 이름이 아예 없어서** `undefined`
→ `'mock'` 으로 **조용히 떨어진다.** 오타를 막으려고 `throw` 를 넣는 티켓에서 같은 구멍을
새로 만드는 셈이다.

값이 없으면 던지게 하면 스테일한 `.env` 가 **첫 실행에서 시끄럽게 실패**하고, 고치는 데는
한 줄이면 된다. `VITE_CHAIN_ID` 가 이미 같은 방식이다.

> `authAdapter` 는 `?? 'mock'` 기본값을 유지한다. 이름이 안 바뀌어서 스테일해질 일이 없고,
> 이 티켓 범위 밖이다. **두 어댑터가 달라지는 것은 6번에 기록한다.**

`.env` 와 `.env.example` 도 함께 고친다.

### 3-4. 주석 · `.env.example` 정정

2-4 · 2-5 대로.

### 3-5. 에러 코드 3종 추가

```ts
export type CommonErrorCode =
  | 'INVALID_REQUEST' | 'VALIDATION_FAILED' | 'UNAUTHORIZED' | 'FORBIDDEN'
  | 'NOT_FOUND' | 'CONFLICT' | 'UNPROCESSABLE_ENTITY' | 'TOO_MANY_REQUESTS'
  | 'INTERNAL_ERROR'
```

`ERROR_MESSAGES` 에도 문구를 넣는다.

| 코드 | 문구 |
|---|---|
| `CONFLICT` | 현재 상태에서는 처리할 수 없는 요청입니다. |
| `UNPROCESSABLE_ENTITY` | 요청 내용을 처리할 수 없습니다. |
| `TOO_MANY_REQUESTS` | 요청이 너무 많습니다. 잠시 후 다시 시도해 주세요. |

**`CONFLICT` 는 "다시 시도" 를 권하지 않는다.** 다시 눌러도 같은 결과가 나오는 상황이라
재시도를 권하면 사용자가 헛수고한다.

> 중복 가입은 `CONFLICT` 가 아니라 전용 코드(`USER_LOGIN_ID_DUPLICATED` 등)를 쓴다 —
> S15P21A503-169 가 확정했고 FE 에 이미 있다. `CONFLICT` 는 그 밖의 상태 충돌용이라
> 문구도 일반적이어야 한다.

## 4. 검증

| 단계 | 확인 방법 |
|---|---|
| 1. `/` | 홈이 뜨고 회원가입 · 관리자 링크가 동작 |
| 2. `/admin` | `/admin/events` 로 이동 |
| 3. `/없는경로` | 404 화면 + 홈 링크 |
| 4. 기존 라우트 | `/signup` · `/admin/events` · `/admin/events/new` 정상 |
| 5. 목록 ↔ 생성 이동 | 링크가 상수를 쓰고도 정상 동작 |
| 6. env 오타 | `VITE_BETTING_EVENTS_ADAPTER=htpp` → **앱이 안 뜬다** |
| 7. env 누락 | 값을 지우면 → **앱이 안 뜬다** (조용히 목업으로 안 떨어진다) |
| 8. 경로 문자열 잔존 | `grep` 으로 `'/admin` 하드코딩이 없는지 |
| 9. 에러 문구 | `CONFLICT` 를 던져 문구가 폴백이 아닌지 |
| 10. 정적 검사 | `typecheck` · `lint` · `fe:build` |

**7번이 이 티켓에서 새로 생기는 위험을 막는 확인이다.**

## 5. 하지 않을 것

- **`authAdapter` 의 기본값 제거** — 이름이 안 바뀌어 스테일해질 일이 없다. 범위 밖
- **홈 화면 디자인** — 링크 두 개짜리 최소 화면. 사용자 화면이 늘면 그때 다시 짠다
- **`AdminRouteGuard` 의 임시 플래그** — 로그인이 붙는 티켓의 몫
- **컨트랙트 주소 환경변수를 코드가 읽게 하는 것** — 배포 주소는 나왔지만 쓰는 화면이 아직
  없다. `.env.example` 에 이름만 적어 둔다

## 6. 기록해 둘 것

**두 어댑터의 env 처리가 달라진다.**

| | 기본값 | 오타 | 누락 |
|---|---|---|---|
| `authAdapter` | `'mock'` | throw | 조용히 mock |
| `adminBettingEventsAdapter` | 없음 | throw | **throw** |

betting-events 쪽만 이름이 바뀌어서 누락을 잡아야 하기 때문이다. **나중에 auth 쪽도 기본값을
없애 맞추는 것이 낫다** — 다만 그건 별도 판단이라 이 티켓에서 하지 않는다.

## 7. 열린 질문

없다.
