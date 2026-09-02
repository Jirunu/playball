# [S15P21A503-127] 세션 복원 기반 전역 인증 상태 작업 계획

- **티켓**: [S15P21A503-127](https://ssafy.atlassian.net/browse/S15P21A503-127) — `[FE] 세션 복원 기반 전역 인증 상태 구현`
- **브랜치**: `feature/S15P21A503-127-session-restore`
- **담당**: 임지영
- **상위 에픽**: [S15P21A503-91](https://ssafy.atlassian.net/browse/S15P21A503-91) `[DEV] 0.1 유저가 회원가입한다.`
- **스토리**: [S15P21A503-110](https://ssafy.atlassian.net/browse/S15P21A503-110) `Slice 0.1.6 세션을 유지하고 인증 상태를 복원한다`
- **스토리 포인트**: 3

**완료 기준 (티켓 원문)**

1. 새로고침 후에도 유효한 세션이 유지된다
2. 세션 조회 중 로딩 상태가 있고, 비로그인이 오류가 아니라 정상 상태로 처리된다
3. 로그아웃하면 localStorage 의 토큰이 지워진다

---

## 1. 왜 이 작업이 필요한가

지금 앱에는 **"내가 로그인했는지"를 아는 곳이 없다.**

`AdminRouteGuard` 는 `IS_ADMIN_TEMPORARILY_ALLOWED = true` 라는 상수 하나로 아무나 통과시키고
있고, 이 상수를 진짜 판정으로 바꾸려면 먼저 **세션을 아는 주체**가 있어야 한다.
그것을 만드는 것이 이 티켓이고, 상수를 실제로 걷어내는 것은 `-128` 이다.

또 하나. 백엔드가 **리프레시 토큰을 두지 않기로 확정**했다. 액세스 토큰 하나만 쓰고 만료는
7일이며 만료되면 재로그인한다. 이 결정이 토큰 보관 위치를 강제한다.

| | 리프레시 있음 | 리프레시 없음 (확정된 쪽) |
|---|---|---|
| 토큰 보관 | 메모리 | **localStorage** |
| 새로고침하면 | 리프레시로 다시 받음 | 메모리면 **매번 로그아웃** |

`authToken.ts` 는 이 결정이 나기 전에 쓰여서 **메모리에 보관**하고 있다. 파일 주석에도
"S15P21A503-127 에서 다룬다" 고 적혀 있다. 그 차례가 왔다.

> ⚠️ localStorage 는 XSS 로 토큰이 새는 것을 막지 못한다. 그럼에도 이 선택지밖에 없다 —
> 리프레시 토큰이 없으니 메모리에 두면 새로고침마다 로그아웃되고, 그건 못 쓸 앱이다.
> 이건 팀이 이미 내린 결정(`-128` 티켓 설명에도 명시)이고 이 티켓이 뒤집을 사안이 아니다.

## 2. 현재 상태

### 있는 것

```
fe/src/app/api/authToken.ts          토큰 보관소 — 메모리
fe/src/app/api/client.ts             getAccessToken() 을 읽어 Authorization 헤더를 붙임
fe/src/features/auth/adapters/authAdapterPort.ts
   ├─ logIn(request)      → { user, accessToken }
   ├─ logOut()
   └─ getSession(signal)  → AuthUser | null      ← 이미 선언돼 있다
fe/src/features/auth/api/authApi.ts  getSession 이 401 을 null 로 바꿔 돌려줌
fe/src/features/auth/adapters/mockAuthAdapter.ts / httpAuthAdapter.ts
```

**포트와 API 계층은 이미 다 있다.** 부르는 사람이 없을 뿐이다.

### 없는 것

- `setAccessToken` 을 **부르는 곳이 하나도 없다** (`grep` 결과 선언부뿐)
- 세션을 들고 있는 전역 상태
- 앱 시작 시 세션을 조회하는 코드

### 🔴 목업 어댑터에 새로고침을 못 견디는 구멍이 있다

```ts
export class MockAuthAdapter implements AuthAdapter {
  private currentUserId: string | null = null      // ← 인메모리

  async getSession() {
    const user = MOCK_USERS.find((c) => c.userId === this.currentUserId)
    return user ? parseAuthUser(toWireUser(user)) : null
  }
}
```

**목업이 토큰을 아예 보지 않는다.** 로그인하면 `currentUserId` 에 적어 두고, `getSession` 은
그 필드만 본다. 새로고침하면 모듈이 다시 만들어져 `currentUserId` 가 `null` 이 되므로
**토큰을 localStorage 에 아무리 잘 저장해도 목업에서는 세션이 항상 끊긴다.**

실제 서버는 `Authorization: Bearer <token>` 을 읽어 사용자를 찾는다. 목업이 그 경로를
흉내 내지 않으면 **완료 기준 1번을 목업으로 검증할 방법이 없다.** 이 티켓에서 고친다.

### 백엔드 상태 (2026-09-01 최신화 후 직접 확인)

**작업 도중 `-170`(로그인·로그아웃 API)이 develop 에 머지됐다** (`8180caa`).

```
GET  /auth/availability      ✅
POST /auth/wallet-nonce      ✅
POST /auth/sign-up           ✅
POST /auth/log-in            ✅ 새로 생김  ← S15P21A503-170 (머지됨)
POST /auth/log-out           ✅ 새로 생김  ← S15P21A503-170 (머지됨)
GET  /auth/session           ❌ 아직 없음  ← S15P21A503-171 (조은진, 해야 할 일)
```

**응답 모양이 FE 가정과 정확히 일치한다.** BE 가 `fe/src/features/auth/api/authApi.ts` 의
파서를 읽고 맞췄다고 DTO 주석에 적어 두었다 — `LogInResponseDto` 는 `{ user, accessToken }`,
`AuthUserDto` 는 `userId`(문자열) · `nickname` · `walletAddress`(소문자) · `role` 네 필드다.

**BE 결과 문서가 이 티켓을 명시적으로 지목했다.**

> | 액세스 토큰을 localStorage 에 보관하고 세션 복원 | **FE 127** |

즉 **백엔드가 이 티켓을 기다리고 있다.**

세션 조회(`GET /auth/session`)만 아직 없으므로 **검증은 목업으로 한다.** `authApi.ts` 는
이미 그 경로를 가정해 짜여 있어, `-171` 이 나오면 `VITE_AUTH_ADAPTER=http` 한 줄로 붙는다.

#### `-170` 에서 새로 알게 된 두 가지

1. **로그아웃은 계정 전체를 끊는다.** `users.tokenVersion` 을 올리는 방식이라 다른 기기·탭의
   토큰도 함께 죽는다. 스테이트리스 JWT 라 발급된 토큰을 회수할 다른 방법이 없다.
   (안내 문구는 스토리 `-111` 의 몫이라 이 티켓에서 쓰지 않는다.)
2. **`POST /auth/log-out` 은 토큰이 만료됐으면 401 을 준다.** 그래서 `logOut` 이 서버 호출
   실패와 무관하게 로컬 토큰·상태를 지워야 한다는 계획(3-3)이 **선택이 아니라 필수**가 됐다.
   만료된 토큰으로 로그아웃을 누르면 401 이 나는데, 그때 로그인 상태로 남으면 사용자는
   로그아웃을 영원히 못 한다.

## 3. 무엇을 할 것인가

### 3-1. `app/api/authToken.ts` — 메모리 → localStorage

```ts
const STORAGE_KEY = 'playball:accessToken'   // 접두사로 다른 로컬 프로젝트와 충돌 방지

export function getAccessToken(): string | null {
  try {
    return window.localStorage.getItem(STORAGE_KEY)
  } catch {
    return null
  }
}
```

**`try/catch` 를 두르는 이유**: 사파리 프라이빗 모드와 "사이트 데이터 차단" 설정에서
`localStorage` 접근 자체가 예외를 던진다. 감싸지 않으면 그 브라우저에서 **앱이 통째로 죽는다.**
읽기 실패는 "로그인 안 됨" 과 같은 상태라 `null` 로 떨어뜨리는 것이 맞다.

쓰기 실패는 삼키지 않는다 — 로그인은 됐는데 새로고침하면 풀리는 상태가 되므로,
`setAccessToken` 은 실패를 던져 로그인 흐름이 알게 한다.

메모리 캐시를 함께 두지 않는다. 같은 값을 두 곳에 두면 어긋날 수 있고, `localStorage` 읽기가
느려서 문제가 되는 상황이 아니다.

### 3-2. `features/auth/model/authContext.ts` [신규] — Context 정의와 훅

```ts
export type AuthStatus = 'loading' | 'authenticated' | 'anonymous'

export type AuthState = {
  status: AuthStatus
  user: AuthUser | null
  logIn(request: LogInRequest): Promise<AuthUser>
  logOut(): Promise<void>
}

export const AuthContext = createContext<AuthState | null>(null)

export function useAuth(): AuthState {
  const value = useContext(AuthContext)
  if (value === null) throw new Error('useAuth 는 AuthProvider 안에서만 쓸 수 있습니다.')
  return value
}
```

**React Context 를 왜 쓰는가.** 세션은 헤더·가드·내 정보 화면이 **동시에** 봐야 하는 값이다.
`useState` 로 App 에 두고 props 로 내리면 중간 컴포넌트가 전부 이 값을 들고 다녀야 한다.
Context 는 React 내장이라 **새 의존성이 아니고**, 팀이 금지한 Redux·Zustand 같은
상태관리 라이브러리도 아니다. `.claude/CLAUDE.md` 의 "useState + 커스텀 훅" 방침 그대로,
`useState` 로 만든 값을 Context 로 전달하고 `useAuth` 훅으로 꺼내 쓴다.

**Provider 와 파일을 나누는 이유**: `.oxlintrc.json` 에 `react/only-export-components` 가
켜져 있다. 컴포넌트 파일에서 훅을 함께 export 하면 경고가 난다.

`status` 를 `user !== null` 로 대신하지 않는다. **세션 조회 중(`loading`)과 비로그인
(`anonymous`)은 다른 상태**인데 `user` 는 둘 다 `null` 이다. 이걸 구분 못 하면 `-128` 의
가드가 **조회가 끝나기도 전에 로그인 화면으로 튕겨 낸다.**

### 3-3. `features/auth/components/AuthProvider.tsx` [신규]

앱 시작 시 한 번 세션을 조회하고, 결과를 Context 로 내려준다.

```
마운트 → 토큰 있나?
          ├─ 없음 → status='anonymous'  (요청 자체를 안 보낸다)
          └─ 있음 → adapter.getSession(signal)
                      ├─ user  → status='authenticated'
                      ├─ null  → status='anonymous' + 토큰 삭제
                      └─ 오류  → status='anonymous'
```

**토큰이 없으면 요청을 보내지 않는다.** 첫 방문자가 매번 401 을 한 번씩 받을 이유가 없다.

**`getSession` 이 `null` 이면 토큰을 지운다.** 서버가 모르는 토큰이라는 뜻이라 들고 있어야
할 이유가 없고, 남겨 두면 이후 모든 요청에 죽은 토큰이 실려 나간다.

**`AbortSignal` 을 쓴다.** `main.tsx` 가 `<StrictMode>` 라 개발 모드에서 effect 가 두 번
돈다. cleanup 에서 끊지 않으면 첫 번째 응답이 나중에 도착해 상태를 덮어쓸 수 있다.

**로딩 중에도 `children` 을 그대로 렌더한다.** 앱 전체를 가로막지 않는다 — 이벤트 목록·상세는
비로그인에서도 열려야 하는데, 세션 조회를 기다리느라 화면 전체가 멈추면 그 규칙이 깨진다.
기다릴지 말지는 `status` 를 보는 쪽(`-128` 의 가드)이 정한다.

`logIn` 은 어댑터를 부르고 → 토큰 저장 → 상태 갱신까지 한 묶음으로 처리한다.
`logOut` 은 서버 호출이 실패해도 **토큰과 상태를 반드시 지운다.** 사용자가 로그아웃을
눌렀는데 네트워크 오류로 로그인 상태가 남아 있으면 안 된다.

### 3-4. `main.tsx` 에 `<AuthProvider>` 배치

```tsx
<BrowserRouter>
  <AuthProvider>
    <App />
  </AuthProvider>
</BrowserRouter>
```

`BrowserRouter` 안쪽에 둔다. `-128` 에서 Provider 나 가드가 라우터 훅을 쓰게 될 텐데,
바깥에 두면 그때 다시 옮겨야 한다.

### 3-5. 🔴 목업 어댑터가 토큰으로 세션을 판단하게 고친다

```ts
// 전
private currentUserId: string | null = null

// 후 — 토큰에서 사용자를 찾는다. 실제 서버가 Bearer 토큰으로 하는 일과 같다.
async getSession(signal?: AbortSignal): Promise<AuthUser | null> {
  const user = findByAccessToken(getAccessToken())
  return user ? parseAuthUser(toWireUser(user)) : null
}
```

목업 토큰은 이미 `mock-access-token.${userId}` 형식이라 뒷부분으로 사용자를 찾을 수 있다.
`getMyProfile` 도 같은 방식으로 바꾼다.

**이걸 안 고치면 완료 기준 1번을 목업으로 검증할 수 없다.** 그리고 목업과 실제 서버의
동작이 갈린 채로 남아, 붙이는 날 "목업에선 됐는데" 가 된다.

### 3-6. `features/auth/index.ts` 에 공개 API 추가

`AuthProvider` · `useAuth` · `AuthState` · `AuthStatus` 를 내보낸다. feature 밖(`app/`)에서
쓰는 것은 배럴을 통해서만 부른다.

## 4. 검증

세션 화면(`-125` 로그인 폼)이 아직 없어서 **UI 로 토큰을 얻을 방법이 없다.** 목업 어댑터를
콘솔에서 직접 불러 확인한다.

| 단계 | 확인 방법 | 기대 |
|---|---|---|
| 1. 첫 방문 | 토큰 없는 상태로 `/` 접속 | `status='anonymous'`, `/auth/session` 요청 없음 |
| 2. 로그인 | 콘솔에서 `logIn({loginId:'yebin', password:'password1'})` | `status='authenticated'`, localStorage 에 토큰 |
| 3. **새로고침** | F5 | **로그인 상태 유지** (완료 기준 1) |
| 4. 로딩 상태 | 목업에 지연을 주고 초기 `status` 관찰 | `loading` → `authenticated` (완료 기준 2) |
| 5. 비로그인이 오류가 아님 | 토큰 없이 접속 | 콘솔 오류 없음, 화면 정상 (완료 기준 2) |
| 6. 로그아웃 | `logOut()` 후 localStorage 확인 | 키가 **사라짐** (완료 기준 3) |
| 7. 죽은 토큰 | localStorage 에 쓰레기 값 넣고 새로고침 | `anonymous` + 토큰 **자동 삭제** |
| 8. localStorage 차단 | 시크릿/차단 환경 흉내 | 앱이 죽지 않고 `anonymous` |
| 9. StrictMode 이중 실행 | 콘솔에서 세션 조회 횟수 확인 | 상태가 뒤집히지 않음 |
| 10. 기존 화면 | `/signup` · `/admin/events` · `/admin/events/new` | 그대로 동작 |
| 11. 정적 검사 | `typecheck` · `lint` · `fe:build` | 통과 |

## 5. 하지 않을 것

- **로그인 화면** — `-125` (이현우)
- **로그아웃 버튼** — `-129` (이현우)
- **내 정보 화면** — `-130` (이현우)
- **로그인 후 지갑 상태 표시** — `-126` (이현우)
- **`AdminRouteGuard` 의 임시 플래그 제거 · 만료 시 리다이렉트** — `-128`.
  이 티켓은 판정에 쓸 상태를 만들기만 하고 **판정하지 않는다**
- **`VITE_AUTH_ADAPTER=http` 전환** — `log-in`·`log-out` 은 생겼지만 `GET /auth/session` 이
  없어서(`-171`) 세션 복원이 http 로는 아직 안 돈다. 스위치는 `-171` 이 나온 뒤
- **토큰 만료 시각을 프론트가 해석하는 것** — JWT 를 뜯어 `exp` 를 보지 않는다.
  만료 판정은 서버가 401 로 알려주는 것이 원본이고, 프론트가 자기 시계로 판단하면
  시계 차이만큼 어긋난다

## 6. 열린 질문 — 결정이 필요합니다

### Q1. `requestId` required 전환은 **못 합니다** — 물어볼 필요도 없어졌습니다

티켓 설명에 *"응답 봉투의 requestId 를 optional 에서 required 로 전환한다"* 가 있는데,
**백엔드가 아직 `requestId` 를 안 보냅니다.** 코드 최신화 후 확인해 보니 담당 티켓까지
적혀 있습니다.

> `be/src/common/swagger/envelope.ts:20`
> *"`requestId` 는 아직 없다 — 요청 단위 식별자 생성과 로그 연동은 S15P21A503-232 가 맡는다."*

`-232`(이예준, **진행 중**)가 끝나기 전에 required 로 바꾸면 **모든 에러 응답이 파서에서
거부됩니다.**

→ **이 항목은 이 티켓에서 빼고 `-232` 머지 후 별도 chore 로 처리**할 것을 권합니다.
백엔드에 따로 물어볼 것은 없습니다 — 코드에 답이 적혀 있습니다.

### Q2. 이 티켓의 결과가 화면에 보이지 않아도 괜찮습니까?

계획대로면 **눈에 보이는 변화가 0** 입니다. 로그인 폼도 로그아웃 버튼도 다른 사람 티켓이라,
검증이 전부 콘솔·devtools 로 갑니다.

| 안 | 내용 | 대가 |
|---|---|---|
| **A** | 화면 변화 없음. 콘솔로만 검증 | 티켓 범위에 정확히 맞음. 대신 리뷰어가 눈으로 확인할 게 없음 |
| **B** | `App.tsx` 헤더에 로그인 상태 한 줄 (`로그인: 왕밤빵` / 비로그인 시 없음) | 눈으로 검증됨. 대신 `-126`(로그인 후 상태 표시)과 겹칠 소지 |

**A 를 권합니다.** B 의 한 줄은 결국 `-126` 이 다시 만들 자리라 두 번 건드리게 되고,
헤더는 현우님 티켓 세 개가 모두 손댈 파일이라 충돌 지점이 됩니다.
다만 "MR 에서 눈으로 볼 게 있어야 한다" 가 더 중요하면 B 로 갑니다.

### Q3. 다른 파트 파일을 건드리지 않는지

건드리는 파일은 전부 FE 이고, 그중 `main.tsx` 와 `app/api/authToken.ts` 는 현우님 티켓들이
읽기만 하는 파일입니다. `mockAuthAdapter.ts` 는 `-124`(가입 완료 제출, 현우님)가 같이 볼
가능성이 있습니다 — **`-124` 가 아직 시작 전이라 지금 고치는 편이 충돌이 적습니다.**
