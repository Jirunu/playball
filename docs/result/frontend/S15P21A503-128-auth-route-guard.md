# [S15P21A503-128] 인증 기반 라우트 접근 제어 작업 결과

- **티켓**: [S15P21A503-128](https://ssafy.atlassian.net/browse/S15P21A503-128) — `[FE] 인증 기반 라우트 접근 제어 구현`
- **브랜치**: `feature/S15P21A503-128-auth-route-guard`
- **계획서**: [`docs/plan/frontend/S15P21A503-128-auth-route-guard.md`](../../plan/frontend/S15P21A503-128-auth-route-guard.md)

**한 줄 결과**: `AdminRouteGuard` 의 임시 허용 플래그를 걷어내고 `-127` 의 세션 상태로
실제 판정하게 했다. 관리자 화면이 이제 실제로 보호된다.

**완료 기준 달성**

| 티켓 완료 기준 | 결과 |
|---|---|
| 1. 목록과 상세는 비로그인에서도 열린다 | ✅ 검증 2 |
| 2. `AdminRouteGuard` 의 임시 허용 플래그 제거 | ✅ §3-1 |
| 3. 401 을 전역 리다이렉트로 처리하지 않는다 | ✅ §3-3 (넣지 않음) |

이 티켓으로 **스토리 [S15P21A503-110](https://ssafy.atlassian.net/browse/S15P21A503-110)
`Slice 0.1.6` 이 닫힌다** (`-127` + `-128`).

---

## 0. 개념 정리

| 말 | 뜻 |
|---|---|
| **라우트 가드** | 특정 주소에 들어가기 전에 조건을 검사해서, 통과시키거나 다른 화면으로 돌려보내는 컴포넌트 |
| **세션 상태** | `-127` 이 만든 전역 값. `loading` / `authenticated` / `anonymous` 셋 중 하나 |
| **`replace`** | 주소를 바꾸되 **히스토리에 새 항목을 남기지 않는** 이동. 뒤로가기가 원래 자리로 돌아가지 않게 한다 |
| **전역 401 인터셉터** | 모든 API 응답을 가로채 401 이면 로그인 화면으로 보내는 코드. **이 티켓은 넣지 않았다** |

## 1. 왜 이 작업이 필요했나

관리자 화면이 **아무나 들어갈 수 있었다.**

```ts
const IS_ADMIN_TEMPORARILY_ALLOWED = true      // 이 상수 하나가 전부였다
```

`-127` 이 세션을 아는 주체(`AuthProvider`)를 만들었고, 이 티켓이 그 상태를 **처음으로
실제 판정에 쓰는** 소비자다.

## 2. 구조 — 무엇이 바뀌었나

```
fe/src/
├─ app/components/
│  └─ AdminRouteGuard.tsx                [수정] 상수 → useAuth() 실제 판정
└─ features/auth/components/
   ├─ LoginPage.tsx                      [수정] useAuth().logIn 경유 + 경로 상수
   └─ SignupFlow.tsx                     [수정] 경로 상수
```

**판정 흐름**

```
/admin/* 진입
   │
   ├─ status='loading'        → "확인 중" 문구      (판정을 미룬다)
   ├─ status='anonymous'      → /login 리다이렉트
   └─ status='authenticated'
        ├─ role='ADMIN'       → 통과
        └─ role='USER'        → "관리자만 접근할 수 있습니다"  (리다이렉트 아님)
```

**보호 범위**

| 경로 | 보호 |
|---|---|
| `/` · `/login` · `/signup` · `*` | ❌ 공개 |
| `/admin` · `/admin/events` · `/admin/events/new` | ✅ 가드 |

사용자용 배팅 목록·상세는 아직 없고, 생기더라도 **완료 기준 1번에 따라 공개**다.

## 3. 파일별로 무엇을 왜 그렇게 썼나

### 3-1. `app/components/AdminRouteGuard.tsx`

```tsx
const { status, user } = useAuth()

if (status === 'loading') {
  return <p className="text-sm text-slate-500">로그인 상태를 확인하는 중입니다…</p>
}
if (status === 'anonymous') {
  return <Navigate replace to={ROUTE_PATHS.login} />
}
if (user?.role !== 'ADMIN') {
  return <p className="text-sm text-slate-500">관리자만 접근할 수 있습니다.</p>
}
return children
```

**`loading` 을 반드시 따로 다룬다.** `-127` 이 상태를 셋으로 나눈 이유가 여기서 드러난다.
`user !== null` 로 판단하면 조회 중과 비로그인이 구분되지 않아,
**로그인한 관리자가 새로고침할 때마다 로그인 화면으로 튕겨 나간다.**

**로그인한 비관리자를 로그인 화면으로 보내지 않는다.** 이미 로그인했는데 로그인하라고
하면 무한 반복처럼 보인다. 권한이 없다는 사실을 그대로 알리는 편이 정직하다.

**`replace` 를 쓴다.** 안 쓰면 히스토리에 `/admin/events` 가 남아, 뒤로가기가 다시
가드로 들어와 제자리를 맴돈다.

### 3-2. `features/auth/components/LoginPage.tsx` — Provider 를 거치게

**고치기 전** (`-125`, 이현우)

```ts
const result = await authAdapter.logIn({ loginId, password })
setAccessToken(result.accessToken)
setAuthenticatedUser(result.user)
```

어댑터를 직접 불러서 **토큰은 저장되지만 전역 `status`·`user` 가 갱신되지 않았다.**
`useAuth()` 를 읽는 곳이 없던 `-127` 시점에는 드러나지 않았지만, 이 티켓에서 가드가
붙는 순간 이렇게 된다.

```
로그인 성공 → 토큰 저장 → status 는 여전히 'anonymous'
   → /admin/events 로 가면 가드가 로그인 화면으로 되돌려 보낸다
   → 새로고침해야 그제서야 들어가진다
```

**고친 뒤**

```ts
const { logIn } = useAuth()
...
const user = await logIn({ loginId, password })   // 어댑터 + 토큰 저장 + 상태 갱신
setAuthenticatedUser(user)
```

`AuthProvider.logIn` 이 세 가지를 한 묶음으로 처리하므로 `authAdapter` · `setAccessToken`
import 가 사라졌다.

**"로그인되었습니다" 화면은 그대로 뒀다.** `-125` 가 의도적으로 만든 흐름이라
이 티켓에서 바꾸지 않았다 (§5).

### 3-3. 전역 401 인터셉터를 **넣지 않았다**

완료 기준 3번이 금지한다. 이유가 명확하다.

```
전역 401 리다이렉트가 있으면
   → 비로그인 사용자가 목록을 보다가 401 을 한 번 받는 순간 로그인 화면으로 튕긴다
   → 완료 기준 1번(목록은 비로그인에서도 열린다)과 정면 충돌
```

그럼 세션 만료는 어떻게 감지되나 — **`-127` 의 세션 복원이 이미 처리한다.**

```
토큰 만료 → 앱 진입 → getSession() → 401 → null
   → AuthProvider 가 토큰 삭제 + status='anonymous'
   → 가드가 /login 으로 보냄
```

**인터셉터 없이 "만료 감지 → 로그인 화면" 이 성립한다.** 검증 7 이 이 경로다.

### 3-4. 하드코딩된 경로 두 개 정리 (Q3)

`-234` 에서 경로 문자열을 `app/routePaths.ts` 한 곳으로 모았는데, 그 뒤에 머지된
`-125` 가 하드코딩을 둘 남겼다.

| 파일 | 전 | 후 |
|---|---|---|
| `LoginPage.tsx` | `to="/signup"` | `to={ROUTE_PATHS.signup}` |
| `SignupFlow.tsx` | `to="/login"` | `to={ROUTE_PATHS.login}` |

계획서 Q3 은 `LoginPage` 만 물었으나, 구현 중 `SignupFlow` 에서 같은 것이 하나 더
발견되어 함께 고쳤다. **하나만 고치면 같은 위반이 하나 남는다.**

`grep` 으로 `to="/` 하드코딩이 **0건**임을 확인했다.

## 4. 검증 결과

목업 계정 (`mockAuthAdapter.ts`, 비밀번호 전부 `password1`)

| loginId | role |
|---|---|
| `yebin` | USER |
| `admin` | **ADMIN** |

| # | 확인 | 결과 |
|---|---|---|
| 1 | 비로그인으로 `/admin/events` | **`/login` 으로 이동** |
| 2 | `/` · `/login` · `/signup` · `/없는주소` | 비로그인에서 전부 정상 ✅ 완료 기준 1 |
| 3 | `admin` 로그인 후 **새로고침 없이** `/admin/events` | **들어가짐** (이벤트 5건) — LoginPage 수정 확인 |
| 4 | 그 상태로 새로고침 | 여전히 들어가짐 |
| 5 | `yebin`(USER) 으로 `/admin/events` | **"관리자만 접근할 수 있습니다"**, `/login` 으로 안 감, 토큰 유지 |
| 6 | 로그인 상태로 새로고침 | 새로고침 직후·안정 후 모두 `/admin/events`. **로그인 화면 깜빡임 없음** |
| 7 | 죽은 토큰 심고 `/admin/events` | `/login` + **토큰 자동 삭제** (만료 감지 경로) |
| 8 | `/admin` 단독 | `/admin/events` 로 리다이렉트 후 가드 통과 |
| 9 | 뒤로가기 | 가드 리다이렉트가 히스토리를 맴돌지 않음 (`replace` 확인) |
| 10 | 틀린 비밀번호로 로그인 | 기존 오류 문구, **토큰 저장 안 됨**, `/login` 유지 |
| 11 | 정적 검사 | `typecheck` ✅ · `oxlint` ✅ · `fe:build` ✅ · `prettier` ✅ |

**3번이 이 티켓의 핵심 확인이다.** `LoginPage` 를 안 고쳤다면 여기서 `/login` 으로
되돌려졌을 것이다.

**6번이 `-127` 의 세 상태 설계를 실증한다.** `loading` 을 따로 다루지 않았다면
새로고침 직후 한 프레임 동안 `/login` 이 찍혔을 것이다.

## 5. 아직 안 끝난 것 · 남은 위험

### 5-1. 탭을 열어 둔 채 만료되는 경우는 안 잡힌다 (Q1 → A안, 의도된 선택)

만료 감지는 **앱에 들어올 때** 일어난다. 탭을 계속 열어 둔 상태에서 토큰이 만료되면
API 는 401 을 주지만 전역 `status` 는 `authenticated` 로 남고, 사용자가 새로고침해야
로그인 화면으로 간다.

**토큰 만료가 7일**이라 탭을 켠 채 겪을 일이 드물고, 대안(`client.ts` 가 401 을 보고
전역 상태를 바꾸는 것)은 **도메인을 모르는 계층에 인증 관심사를 들여놓는다.**
필요해지면 별도 티켓으로 다룬다.

### 5-2. 튕겨 낸 뒤 원래 가려던 곳으로 되돌아가지 않는다 (Q2 → A안, 의도된 선택)

`/admin/events` → 튕김 → `/login` → 로그인 → **"로그인되었습니다" 화면에 머무름**.
사용자가 `/admin/events` 를 다시 눌러야 한다.

되돌리려면 `-125` 가 의도적으로 만든 성공 화면 흐름을 바꿔야 해서, 담당자(이현우)와
상의 없이 정할 일이 아니라고 판단했다.

### 5-3. `role` 이 목업 값이다

`VITE_AUTH_ADAPTER=mock` 이라 `role` 은 `mockAuthAdapter` 의 시드 값이다.
`GET /auth/session` 이 아직 없어([`-171`](https://ssafy.atlassian.net/browse/S15P21A503-171),
조은진) http 어댑터로는 검증하지 못했다.

**프론트의 가드는 UX 장치일 뿐 보안 경계가 아니다.** 실제 권한 차단은 백엔드 가드
(`-171`)가 해야 한다. 프론트 가드는 브라우저에서 우회할 수 있다.

### 5-4. 권한 없음 화면을 다듬지 않았다 (사용자 결정)

`USER` 가 `/admin/*` 에 들어오면 **"관리자만 접근할 수 있습니다." 한 줄**만 나온다.
제목도 홈으로 가는 링크도 없다. 검증 중에 확인하고 **일단 그대로 두기로 결정**했다
(2026-09-02). 로그아웃·마이페이지 같은 사용자용 화면이 붙을 때 함께 다듬는 편이 낫다.

### 5-5. 하지 않은 것 (계획대로)

- 전역 401 인터셉터 (완료 기준 3번이 금지)
- 로그인 후 자동 이동 · 원래 위치 복귀
- 탭 간 상태 동기화
- 오류 화면에 `requestId` 노출 — 별도 chore ([`-232`](https://ssafy.atlassian.net/browse/S15P21A503-232) 머지로 가능해짐)
- `VITE_AUTH_ADAPTER=http` 전환 — `-171` 대기
