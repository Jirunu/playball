# [S15P21A503-128] 인증 기반 라우트 접근 제어 작업 계획

- **티켓**: [S15P21A503-128](https://ssafy.atlassian.net/browse/S15P21A503-128) — `[FE] 인증 기반 라우트 접근 제어 구현`
- **브랜치**: `feature/S15P21A503-128-auth-route-guard`
- **담당**: 임지영
- **상위 에픽**: [S15P21A503-91](https://ssafy.atlassian.net/browse/S15P21A503-91) `[DEV] 0.1 유저가 회원가입한다.`
- **스토리**: [S15P21A503-110](https://ssafy.atlassian.net/browse/S15P21A503-110) `Slice 0.1.6 세션을 유지하고 인증 상태를 복원한다`
- **스토리 포인트**: 3

**완료 기준 (티켓 원문)**

1. 목록과 상세는 비로그인에서도 열린다
2. `AdminRouteGuard` 의 임시 허용 플래그가 제거된다
3. 401 을 전역 리다이렉트로 처리하지 않는다

---

## 1. 왜 이 작업이 필요한가

`-127` 이 **세션을 아는 주체**(`AuthProvider`)를 만들었다. 이 티켓은 그 상태를 **실제 판정에
쓰는** 첫 소비자다. 둘이 합쳐져야 스토리 `-110` 이 닫힌다.

지금 관리자 화면은 **아무나 들어간다.**

```ts
// fe/src/app/components/AdminRouteGuard.tsx
const IS_ADMIN_TEMPORARILY_ALLOWED = true      // ← 이 상수 하나가 전부다
```

주석에도 *"로그인은 별도 Story 에서 붙이고, 그때 이 상수만 실제 세션 조회로 교체한다"* 고
적혀 있다. 그 차례다.

## 2. 현재 상태

### `-127` 이 남긴 것 (그대로 쓴다)

```
features/auth/model/authContext.ts
   AuthStatus = 'loading' | 'authenticated' | 'anonymous'
   useAuth() → { status, user, logIn, logOut }
features/auth/components/AuthProvider.tsx
   앱 시작 시 세션 복원. main.tsx 에서 BrowserRouter 안쪽에 배치됨
```

`AuthUser` 에 `role: 'USER' | 'ADMIN'` 이 있다. 관리자 판정 근거가 이미 있다.

### 🔴 `LoginPage` 가 `AuthProvider` 를 우회한다

`-125`(이현우)가 어댑터를 직접 부른다.

```ts
// fe/src/features/auth/components/LoginPage.tsx:25-26
const result = await authAdapter.logIn({ loginId, password })
setAccessToken(result.accessToken)
```

토큰은 저장되지만 **전역 `status`·`user` 가 갱신되지 않는다.** 지금은 `useAuth()` 를 읽는
곳이 없어 드러나지 않지만, **이 티켓에서 가드가 붙는 순간 터진다.**

```
로그인 성공 → 토큰 저장됨 → status 는 여전히 'anonymous'
   → /admin/events 로 가면 가드가 로그인 화면으로 되돌려 보낸다
   → 새로고침하면 그제서야 들어가진다
```

**"로그인은 됐는데 관리자 페이지에 못 들어간다"** 는 증상이다.
사용자 합의로 이 티켓에서 함께 고친다 (Jira 댓글에 기록함).

### 라우트 현황

```
/                  Home              공개
/login             LoginPage         공개
/signup            SignupFlow        공개
/admin             → /admin/events   ← AdminRouteGuard 안쪽
/admin/events      AdminEventList    ← 보호 대상
/admin/events/new  AdminEventCreate  ← 보호 대상
*                  NotFound          공개
```

**보호가 필요한 것은 `/admin/*` 뿐이다.** 사용자용 배팅 목록·상세는 아직 없고,
생기더라도 완료 기준 1번에 따라 **공개**여야 한다.

## 3. 무엇을 할 것인가

### 3-1. `app/components/AdminRouteGuard.tsx` — 상수를 실제 판정으로

`status` 세 값에 따라 세 갈래로 나뉜다.

| `status` | `role` | 화면 |
|---|---|---|
| `loading` | — | **"확인 중" 문구** (판정을 미룬다) |
| `anonymous` | — | `/login` 으로 **리다이렉트** |
| `authenticated` | `ADMIN` | children |
| `authenticated` | `USER` | **"관리자만 접근할 수 있습니다"** (리다이렉트 아님) |

**`loading` 을 반드시 따로 다룬다.** 이게 `-127` 이 상태를 셋으로 나눈 이유다.
`user !== null` 로 판단하면 **세션 조회가 끝나기도 전에 로그인 화면으로 튕겨 낸다** —
로그인한 관리자가 새로고침할 때마다 로그인 화면을 보게 된다.

**로그인한 비관리자를 로그인 화면으로 보내지 않는다.** 이미 로그인했는데 로그인하라고
하면 무한 반복처럼 보인다. 권한이 없다는 사실을 그대로 알린다.

**리다이렉트에 `replace` 를 쓴다.** 안 쓰면 히스토리에 `/admin/events` 가 남아
뒤로가기가 다시 가드로 들어가 제자리를 맴돈다.

### 3-2. `features/auth/components/LoginPage.tsx` — Provider 를 거치게

```ts
// 전
const result = await authAdapter.logIn({ loginId, password })
setAccessToken(result.accessToken)
setAuthenticatedUser(result.user)

// 후
const { logIn } = useAuth()
...
const user = await logIn({ loginId, password })   // 어댑터 + 토큰 저장 + 상태 갱신
setAuthenticatedUser(user)
```

`AuthProvider.logIn` 이 세 가지를 한 묶음으로 처리하므로 `authAdapter` · `setAccessToken`
import 가 사라진다.

**로그인 성공 화면은 그대로 둔다.** `-125` 가 만든 "로그인되었습니다" 화면을 유지한다.
자동 이동은 이 티켓 범위가 아니다 (열린 질문 Q2).

### 3-3. 하지 않는 것 — 전역 401 리다이렉트

완료 기준 3번이 금지한다. `client.ts` 에 401 을 가로채 로그인 화면으로 보내는 코드를
**넣지 않는다.**

넣으면 안 되는 이유가 명확하다. 목록·상세는 비로그인에서도 열려야 하는데, 전역 401
리다이렉트가 있으면 **비로그인 사용자가 목록을 보다가 로그인 화면으로 튕긴다.**
완료 기준 1번과 정면으로 충돌한다.

그럼 만료는 어떻게 감지되나 — **`-127` 의 세션 복원이 이미 처리한다.**

```
토큰 만료 → 앱 진입 → getSession() → 401 → null
   → AuthProvider 가 토큰 삭제 + status='anonymous'
   → 가드가 /login 으로 보냄                      ← 만료 감지 → 로그인 화면
```

**전역 인터셉터 없이 완료 기준을 만족한다.** 남는 빈틈은 열린 질문 Q1 에 적었다.

## 4. 검증

`-127` 과 달리 **눈에 보인다.** 목업 어댑터 + 실제 로그인 화면으로 확인한다.

목업 계정 (`mockAuthAdapter.ts`): 비밀번호는 셋 다 `password1`

| loginId | role |
|---|---|
| `yebin` | USER |
| `admin` | **ADMIN** |

| # | 단계 | 기대 |
|---|---|---|
| 1 | 비로그인으로 `/admin/events` | `/login` 으로 이동 |
| 2 | `/` · `/login` · `/signup` · `/없는주소` | 비로그인에서 정상 (완료 기준 1) |
| 3 | `admin` 으로 로그인 → `/admin/events` | **새로고침 없이** 들어가진다 (LoginPage 수정 확인) |
| 4 | 그 상태로 새로고침 | 여전히 들어가진다 |
| 5 | `yebin`(USER) 으로 로그인 → `/admin/events` | "관리자만 접근할 수 있습니다". **로그인 화면으로 안 감** |
| 6 | 로딩 구간 | 로그인 상태로 새로고침 시 로그인 화면이 **깜빡이지 않는다** |
| 7 | 죽은 토큰 심고 `/admin/events` | 토큰 삭제 + `/login` (만료 감지) |
| 8 | `/admin` 단독 | `/admin/events` 리다이렉트 유지 |
| 9 | 뒤로가기 | 가드 리다이렉트가 히스토리를 맴돌지 않는다 |
| 10 | 로그인 실패 | 기존 오류 문구 그대로 |
| 11 | 정적 검사 | `typecheck` · `lint` · `fe:build` |

**6번이 `-127` 의 세 상태 설계를 실증하는 확인이다.**

## 5. 하지 않을 것

- **전역 401 인터셉터** — 완료 기준 3번이 금지 (3-3)
- **로그인 후 원래 가려던 곳으로 되돌리기** — 열린 질문 Q2
- **로그인 후 자동 이동** — `-125` 의 성공 화면을 유지한다
- **탭 간 상태 동기화** — BE 가 계정 전체 토큰을 무효화하므로 다른 탭 토큰은 이미 죽어 있다
- **오류 화면에 `requestId` 노출** — 별도 chore (`-232` 머지로 가능해짐)
- **`VITE_AUTH_ADAPTER=http` 전환** — `GET /auth/session` 이 아직 없다 (`-171`)
- **사용자용 화면에 가드 추가** — 보호 대상은 `/admin/*` 뿐이다

## 6. 열린 질문 — 모두 결정됨 (2026-09-02)

> **Q1 → A** (탭 열린 채 만료는 그대로 둔다) · **Q2 → A** (되돌리기 안 한다) ·
> **Q3 → 같이 고친다** (`/signup` 하드코딩 제거). 사용자 결정.

### Q1. 탭을 열어 둔 채 만료되는 경우는 안 잡힙니다 — 그대로 둘까요?

3-3 의 흐름은 **앱에 들어올 때** 만료를 잡습니다. 탭을 계속 열어 둔 상태에서 토큰이
만료되면, API 가 401 을 주지만 **전역 `status` 는 `authenticated` 로 남습니다.**
화면에는 기존 오류 문구가 뜨고, 사용자가 새로고침해야 로그인 화면으로 갑니다.

| 안 | 내용 | 대가 |
|---|---|---|
| **A (권장)** | 그대로 둔다 | 토큰 만료가 **7일**이라 탭을 켠 채 겪을 일이 드물다. 완료 기준은 이미 만족 |
| B | `client.ts` 가 401 을 만나면 전역 상태를 `anonymous` 로 (리다이렉트는 안 함) | 도메인을 모르는 계층에 인증 관심사가 들어온다. 완료 기준 3번의 경계도 애매해진다 |

**A 를 권합니다.** 7일짜리 토큰이고, B 는 `client.ts` 를 도메인에 물들입니다.
필요해지면 그때 별도 티켓으로 하는 편이 낫습니다.

### Q2. 가드가 튕겨 낸 뒤, 로그인하면 원래 가려던 곳으로 되돌릴까요?

지금 계획은 `/admin/events` → (튕김) → `/login` → 로그인 → **"로그인되었습니다" 화면에
머무름**입니다. 사용자가 `/admin/events` 를 다시 눌러야 합니다.

| 안 | 내용 | 대가 |
|---|---|---|
| **A (권장)** | 이 티켓에서 안 한다 | `-125` 의 성공 화면 설계를 건드리지 않는다. 범위가 작다 |
| B | 가드가 `state={{ from }}` 을 넘기고 로그인 후 그리로 이동 | `LoginPage` 의 화면 흐름을 바꿔야 한다 — 현우님 티켓 설계 변경 |

**A 를 권합니다.** B 는 `-125` 가 의도적으로 만든 "로그인되었습니다" 화면을 없애는
변경이라, 제가 임의로 정할 일이 아닙니다. 필요하면 현우님과 상의 후 별도 티켓으로.

### Q3. `LoginPage` 의 하드코딩된 `/signup` 도 같이 고칠까요?

```tsx
// fe/src/features/auth/components/LoginPage.tsx
<Link to="/signup">회원가입</Link>      // ROUTE_PATHS.signup 이어야 한다
```

`-234` 에서 경로 문자열을 `app/routePaths.ts` 한 곳으로 모았는데, `-125` 가 그 뒤에
머지되면서 하드코딩이 하나 생겼습니다. **어차피 이 파일을 고치는 김에 한 줄** 같이
바꾸는 것을 제안합니다.

안 하면 `-234` 가 세운 규칙에 예외가 하나 남습니다. 하면 "최소 변경" 원칙에서 한 줄
벗어납니다. **저는 같이 고치는 쪽을 권하지만, 범위를 엄격히 지키자면 빼겠습니다.**
