# [S15P21A503-513] 로그인한 사용자의 로그인·가입 화면 진입 차단 — 계획서

| 항목 | 내용 |
|---|---|
| **티켓** | [S15P21A503-513](https://ssafy.atlassian.net/browse/S15P21A503-513) |
| **브랜치** | `fix/S15P21A503-513-guest-route-guard` (`develop` `0511d17` 기준) |
| **담당** | 이현우 |
| **상위 에픽** | [S15P21A503-2](https://ssafy.atlassian.net/browse/S15P21A503-2) |
| **발견** | [S15P21A503-505](https://ssafy.atlassian.net/browse/S15P21A503-505) 작업 중 |

**완료 기준**

1. 로그인 상태로 `/login` · `/signup` 에 직접 진입하면 지정한 곳으로 이동한다
2. 조회 중(`loading`)에는 튕기지 않는다 — `AuthRouteGuard` 와 같은 이유다
3. 비로그인 사용자의 두 화면 이용은 그대로다
4. ~~`-505` 의 `skipUnauthorizedSignal` 은 제거하지 않는다~~ → **아래 §5-1 참고 (티켓 기준이 낡았다)**

---

## 1. 왜 필요한가

`/login` 과 `/signup` 에 게스트 가드가 없어 **이미 로그인한 사용자도 들어갈 수 있다.**

- 로그인한 사람에게 로그인 폼은 할 일이 없는 화면이다
- 실수로 다른 계정으로 갈아타기 쉽다
- `/signup` 은 **지갑 연결·서명까지 타는 4단계 흐름**이라 더 껄끄럽다

그리고 실제로 문제를 하나 만들었다. `-505` 에서 401 을 세션 만료로 다루게 했는데, 백엔드가
로그인 실패에도 401 을 주고 `/login` 에 가드가 없어 **로그인한 사용자가 비밀번호를 틀리면
멀쩡한 세션이 끊길 뻔했다.** `-517` 이 코드 기반 판정으로 정식 해결했지만, **애초에 그
경로가 열려 있지 않았으면 생기지 않았을 문제**다.

---

## 2. 현재 상태

### 2-1. 라우트

```tsx
<Route path={ROUTE_PATHS.login} element={<LoginPage />} />     // 가드 없음
<Route path={ROUTE_PATHS.signup} element={<SignupFlow />} />   // 가드 없음
```

### 2-2. 이미 있어서 활용할 것 — 조사해서 확인한 세 가지

| 확인한 것 | 결과 | 이 작업에 주는 의미 |
|---|---|---|
| `LoginPage` 의 로그인 성공 처리 | `navigate(ROUTE_PATHS.home, { replace: true })` | **홈이 이미 확립된 목적지다.** 가드도 홈으로 보내면 동작이 일관된다 |
| `SignupFlow` 의 가입 성공 처리 | **자동 로그인 없음.** `/login` 링크를 보여줄 뿐 | 가입 성공 순간 상태가 바뀌지 않으므로 **가드가 흐름 도중 사용자를 끌어낼 위험이 없다** |
| `AppHeader` 의 로그아웃 | 홈으로 이동 (`/login` 아님) | 로그아웃과 이 가드는 서로 간섭하지 않는다 |

### 2-3. 미러링할 대상

`AuthRouteGuard` 가 세 상태를 이렇게 다룬다.

```tsx
if (status === 'loading')   return <p>로그인 상태를 확인하는 중입니다…</p>
if (status === 'anonymous') return <Navigate replace to={ROUTE_PATHS.login} />
return children
```

게스트 가드는 `anonymous` ↔ `authenticated` 가 뒤집힌 같은 모양이다.

---

## 3. 무엇을 할 것인가

### 3-1. `fe/src/app/components/GuestRouteGuard.tsx` (신규, ~25줄)

```tsx
export default function GuestRouteGuard({ children }: { children: ReactNode }) {
  const { status } = useAuth()

  if (status === 'loading') return <p className="text-body text-n-400">로그인 상태를 확인하는 중입니다…</p>
  if (status === 'authenticated') return <Navigate replace to={ROUTE_PATHS.home} />

  return children
}
```

`AuthRouteGuard` 와 같은 파일에 두지 않고 **형제 파일로 만든다** — 라우트 선언이 이름으로
의도를 드러내는 편이 읽기 쉽고, 기존 가드도 파일 하나에 하나씩이다.

**`loading` 에 문구를 보여주는 이유.** `AuthProvider` 는 토큰이 없으면 초기값부터
`anonymous` 라, **처음 오는 사용자는 loading 을 거치지 않고 폼을 바로 본다.** `loading` 은
토큰이 있는 사람에게만 잠깐 스치므로 폼이 늦게 뜨는 일이 사실상 없다. 반대로 `loading` 에
children 을 그리면 로그인된 사용자에게 **폼이 한 번 번쩍였다가 사라진다.**

### 3-2. 돌려보낼 곳 — 홈

티켓이 *"홈 / 직전 경로"* 를 판단거리로 남겼다. **홈을 택한다.**

- `LoginPage` 가 성공 시 이미 홈으로 `replace` 이동한다(§2-2). 가드가 다른 곳으로 보내면
  **같은 상황에서 목적지가 둘**이 된다
- 직전 경로로 보내려면 `returnTo` 를 어딘가에 저장해야 하는데 **저장소에 그런 장치가 없다.**
  `-505` 계획서도 *"returnTo 를 만들지 않는다"* 로 범위를 그었다. 이 티켓에서 새로 만들면
  라우팅 정책 변경이 커진다
- `replace` 를 쓴다. 안 쓰면 뒤로가기가 다시 가드로 들어와 제자리를 맴돈다

### 3-3. `fe/src/app/routes.tsx` — 두 줄 감싸기

```diff
-<Route path={ROUTE_PATHS.login} element={<LoginPage />} />
-<Route path={ROUTE_PATHS.signup} element={<SignupFlow />} />
+<Route path={ROUTE_PATHS.login} element={<GuestRouteGuard><LoginPage /></GuestRouteGuard>} />
+<Route path={ROUTE_PATHS.signup} element={<GuestRouteGuard><SignupFlow /></GuestRouteGuard>} />
```

---

## 4. 검증

FE 전용 테스트 스크립트가 없다. **브라우저에서 확인**한다. `VITE_AUTH_ADAPTER=http`, BE 필요.

| # | 단계 | 기대 |
|---|---|---|
| 1 | 비로그인으로 `/login` · `/signup` | ✅ **그대로 열린다** (완료 기준 3) |
| 2 | 로그인 후 주소창에 `/login` 직접 입력 | 🔴 **홈으로 이동** ← 핵심 |
| 3 | 로그인 후 주소창에 `/signup` 직접 입력 | 🔴 **홈으로 이동** |
| 4 | 2·3 직후 뒤로가기 | 로그인·가입으로 되돌아가지 않는다 (`replace`) |
| 5 | 로그인한 채 새로고침 후 `/login` | 조회 중 문구가 잠깐 뜨고 홈으로 (완료 기준 2) |
| 6 | 로그아웃 → `/login` | ✅ 열린다 |
| 7 | 정상 로그인 → 홈 이동 | 기존과 동일 (회귀) |
| 8 | 가입 완료 → `/login` 링크 | 열린다 (가입은 자동 로그인 안 함) |

MR 직전 `pnpm --filter fe lint` · `typecheck` 각각 한 번.

---

## 5. 하지 않을 것

- **`returnTo`(직전 경로 복귀)를 만들지 않는다.** §3-2 참고. 별도 기능이다
- **`AuthRouteGuard` 를 건드리지 않는다.** 반대편 가드일 뿐 공통화하지 않는다 —
  두 가드의 `loading` 처리가 우연히 같을 뿐 의미가 다르고, 묶으면 한쪽 정책을 바꿀 때
  다른 쪽이 끌려온다
- **`-517` 의 코드 기반 401 판정을 제거하지 않는다** (§5-1)
- **`/me` 같은 다른 라우트의 가드 구성을 바꾸지 않는다**

### 5-1. ⚠️ 티켓의 완료 기준 4 가 낡았다

티켓은 *"`-505` 의 `skipUnauthorizedSignal` 은 제거하지 않는다"* 라고 적었다. 그런데
**`-517` 이 그 플래그를 이미 제거했고**, 대신 `AuthProvider` 가 `INVALID_CREDENTIALS` 를
보고 판정한다.

기준의 **의도는 그대로 유효하다** — 다만 대상 이름이 바뀌었다. 이 티켓에서는 이렇게 읽는다:

> **`-517` 의 코드 기반 판정을 제거하지 않는다.** 가드는 화면 진입만 막고 API 호출을 막지
> 않으며, *"로그인 실패의 401 은 세션 만료가 아니다"* 는 라우팅과 무관하게 참이다.
> (예: 다른 탭에서 로그아웃한 뒤 이 탭이 로그인 요청을 보내는 경우)

결과 문서에 이 해석을 기록한다.

---

## 6. 열린 질문

**Q. 돌려보낼 곳을 홈으로 확정해도 되나?** §3-2 의 근거로 홈을 제안한다. 직전 경로를 원하시면
`returnTo` 저장 장치가 필요해 범위가 커지므로 별도 티켓이 맞다.
