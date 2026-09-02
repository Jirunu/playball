# [S15P21A503-127] 세션 복원 기반 전역 인증 상태 작업 결과

- **티켓**: [S15P21A503-127](https://ssafy.atlassian.net/browse/S15P21A503-127) — `[FE] 세션 복원 기반 전역 인증 상태 구현`
- **브랜치**: `feature/S15P21A503-127-session-restore`
- **계획서**: [`docs/plan/frontend/S15P21A503-127-session-restore.md`](../../plan/frontend/S15P21A503-127-session-restore.md)

**한 줄 결과**: 액세스 토큰을 localStorage 로 옮기고, 앱 시작 시 세션을 복원해 전역에서
공유하는 `AuthProvider` 를 만들었다. 새로고침해도 로그인 상태가 유지된다.

**완료 기준 달성**

| 티켓 완료 기준 | 결과 |
|---|---|
| 1. 새로고침 후에도 유효한 세션이 유지된다 | ✅ 검증 3 |
| 2. 세션 조회 중 로딩 상태가 있고, 비로그인이 오류가 아니라 정상 상태로 처리된다 | ✅ 검증 4·5 |
| 3. 로그아웃하면 localStorage 의 토큰이 지워진다 | ✅ 검증 6 |
| (설명에 있던) `requestId` optional → required 전환 | ❌ **못 했다.** §6-1 |

---

## 0. 개념 정리 — 이 문서에 계속 나오는 말

| 말 | 뜻 |
|---|---|
| **액세스 토큰** | 로그인에 성공하면 서버가 주는 문자열. 이후 요청에 `Authorization: Bearer <토큰>` 으로 붙여 "나 로그인한 사람이야" 를 증명한다 |
| **리프레시 토큰** | 액세스 토큰이 만료됐을 때 재로그인 없이 새 토큰을 받는 수단. **이 프로젝트는 두지 않기로 확정했다** |
| **세션 복원** | 새로고침하면 자바스크립트 메모리가 다 날아간다. 저장해 둔 토큰으로 "나 누구였지" 를 서버에 다시 물어보는 것 |
| **어댑터** | 화면과 서버 사이의 경계. `mock` 과 `http` 두 벌이 있고 환경변수로 고른다. 화면은 어느 쪽인지 모른다 |
| **파서** | 서버가 준 JSON 이 약속한 모양인지 실행 시점에 확인하는 함수. 타입스크립트 타입은 실행 시점에 사라지므로 이게 없으면 이상한 값이 화면까지 흘러 들어간다 |
| **Context** | React 내장 기능. 값을 트리 위쪽에 두고 아래 어디서든 꺼내 쓴다. props 로 계속 내려보내지 않아도 된다 |

## 1. 왜 이 작업이 필요했나

앱에 **"내가 로그인했는지" 를 아는 곳이 없었다.**

토큰 보관소(`authToken.ts`)는 **메모리**였다. 새로고침하면 사라진다. 그래도 괜찮았던 이유는
아직 로그인 기능이 없어서 아무도 토큰을 저장한 적이 없었기 때문이다 —
`setAccessToken` 을 부르는 코드가 저장소 전체에 한 줄도 없었다.

백엔드가 **리프레시 토큰을 두지 않기로 확정**하면서 보관 위치가 결정됐다.

| | 리프레시 있음 | 리프레시 없음 (확정된 쪽) |
|---|---|---|
| 토큰 보관 | 메모리 | **localStorage** |
| 새로고침하면 | 리프레시로 다시 받음 | 메모리면 **매번 로그아웃** |

> ⚠️ localStorage 는 XSS 로 토큰이 새는 것을 막지 못한다. 그럼에도 선택지가 없다 —
> 갱신 수단이 없으니 메모리에 두면 새로고침마다 로그아웃되고, 그건 못 쓸 앱이다.
> 팀이 이미 내린 결정이고 이 티켓이 뒤집을 사안이 아니다.

## 2. 구조 — 무엇이 어디에 생겼나

```
fe/src/
├─ app/api/
│  └─ authToken.ts                      [수정] 메모리 → localStorage
├─ features/auth/
│  ├─ model/
│  │  └─ authContext.ts                 [신규] Context 정의 + useAuth 훅
│  ├─ components/
│  │  └─ AuthProvider.tsx               [신규] 세션 복원 + logIn/logOut
│  ├─ adapters/
│  │  └─ mockAuthAdapter.ts             [수정] 🔴 토큰으로 세션을 판단하게 고침
│  └─ index.ts                          [수정] AuthProvider · useAuth 공개
└─ main.tsx                             [수정] <AuthProvider> 배치
```

**값이 흐르는 방향**

```
   localStorage ── 토큰 ──┐
                          ▼
main.tsx  →  AuthProvider  →  authAdapter.getSession(토큰)
                 │                    │
                 │            ┌───────┴────────┐
                 │          mock              http
                 │       (토큰에서 유저)   (Bearer 헤더로 서버에)
                 ▼
            AuthContext  ──  useAuth()  ──  화면 어디서든
```

**앱이 켜질 때 일어나는 일**

```
마운트 → 토큰 있나?
          ├─ 없음 → status='anonymous'        (요청 자체를 안 보낸다)
          └─ 있음 → status='loading'
                     └─ getSession(signal)
                          ├─ 유저   → 'authenticated'
                          ├─ null   → 'anonymous' + 토큰 삭제
                          └─ 오류   → 'anonymous'  (토큰은 남긴다)
```

## 3. 파일별로 무엇을 왜 그렇게 썼나

### 3-1. `app/api/authToken.ts` — 세 함수의 실패 처리가 다르다

```ts
const STORAGE_KEY = 'playball:accessToken'

export function getAccessToken(): string | null {
  try { return window.localStorage.getItem(STORAGE_KEY) } catch { return null }
}

export function setAccessToken(token: string): void {
  window.localStorage.setItem(STORAGE_KEY, token)      // 감싸지 않는다
}

export function clearAccessToken(): void {
  try { window.localStorage.removeItem(STORAGE_KEY) } catch { /* 저장소를 못 쓰는 환경 */ }
}
```

**왜 셋의 처리가 다른가.** 사파리 프라이빗 모드와 "사이트 데이터 차단" 설정에서는
`localStorage` **접근 자체가 예외를 던진다.** 전부 감싸지 않으면 그 브라우저에서 앱이 통째로
죽는다. 하지만 전부 감싸도 안 된다.

| | 감싸나 | 이유 |
|---|---|---|
| `get` | ✅ 삼킨다 | 못 읽는 것은 "로그인 안 됨" 과 결과가 같다 |
| `set` | ❌ 던진다 | 저장이 실패했는데 로그인 성공처럼 두면 **새로고침 한 번에 세션이 사라지고 사용자는 이유를 모른다** |
| `clear` | ✅ 삼킨다 | 지우기가 실패하는 환경은 저장도 못 한 환경이라 **지울 토큰이 없다.** 여기서 던지면 로그아웃이 중단된다 |

메모리 캐시를 함께 두지 않았다. 같은 값을 두 곳에 두면 어긋날 수 있고, `localStorage` 읽기가
느려서 문제가 되는 상황이 아니다.

**키 이름에 `playball:` 접두사를 붙였다.** 검증 중에 Local Storage 에서 옛 프로젝트가 남긴
`gitden:*` 키들이 발견되어 알게 된 것이다. `localStorage` 는 **origin(프로토콜+호스트+포트)
단위**라 Vite 기본 포트 5173 에서 돌았던 모든 프로젝트가 **같은 저장 공간을 공유한다.**

`accessToken` 이라는 일반적인 이름을 그대로 두면, 5173 을 쓰는 다른 프로젝트가 같은 키에
자기 토큰을 넣었을 때 이런 일이 생긴다.

```
그 프로젝트가 accessToken 에 자기 토큰 저장
   → 우리 앱을 켠다 → 그 토큰을 "내 토큰" 으로 읽는다
   → 세션 조회 결과 null → 우리 앱이 남의 토큰을 지운다
```

반대도 성립한다. 배포 도메인에서는 안 일어나지만 **개발 중에는 "로그인이 자꾸 풀리는데
코드는 멀쩡" 이라는 증상으로 나타나 원인 찾기가 아주 어렵다.**

### 3-2. `features/auth/model/authContext.ts` — 상태가 왜 세 개인가

```ts
export type AuthStatus = 'loading' | 'authenticated' | 'anonymous'
```

**`user !== null` 로 대신할 수 없다.** 조회 중(`loading`)과 비로그인(`anonymous`)은 **둘 다
`user` 가 `null`** 이라 구분되지 않는다. 구분하지 못하면 라우트 가드(`-128`)가
**조회가 끝나기도 전에 로그인 화면으로 튕겨 낸다.** 로그인한 사용자가 새로고침할 때마다
로그인 화면을 보게 된다는 뜻이다.

```ts
export function useAuth(): AuthState {
  const value = useContext(AuthContext)
  if (value === null) throw new Error('useAuth 는 AuthProvider 안에서만 쓸 수 있습니다.')
  return value
}
```

Provider 밖에서 부르면 던진다. 기본값을 주면 **조용히 "비로그인" 으로 보여서**, 배치 실수를
화면이 이상해질 때까지 모른다.

**Context 를 왜 쓰나.** 세션은 헤더·가드·내 정보 화면이 동시에 봐야 하는 값이다. `useState`
로 App 에 두고 props 로 내리면 중간 컴포넌트가 전부 이 값을 들고 다녀야 한다. Context 는
React 내장이라 새 의존성이 아니고, 팀이 금지한 Redux·Zustand 같은 상태관리 라이브러리도
아니다. `useState` 로 만든 값을 Context 로 전달할 뿐이다.

**Provider 와 파일을 나눈 이유**: `.oxlintrc.json` 의 `react/only-export-components` 가
컴포넌트 파일에서 컴포넌트가 아닌 것(`useAuth`)을 export 하면 경고한다.

### 3-3. `features/auth/components/AuthProvider.tsx`

```ts
const [status, setStatus] = useState<AuthStatus>(() =>
  getAccessToken() === null ? 'anonymous' : 'loading',
)
```

**토큰이 없으면 `loading` 을 거치지 않는다.** 첫 방문자가 매번 401 을 한 번씩 받고
로딩을 한 번씩 볼 이유가 없다. effect 도 토큰이 없으면 바로 빠져나간다.

```ts
const controller = new AbortController()
...
if (controller.signal.aborted) return
```

**`AbortSignal` 을 쓰는 이유**: `main.tsx` 가 `<StrictMode>` 라 개발 모드에서 effect 가 두 번
돈다. 끊지 않으면 첫 번째 응답이 나중에 도착해 두 번째 결과를 덮어쓸 수 있다.

```ts
if (session === null) clearAccessToken()
```

`null` 은 **서버가 모르는 토큰**이라는 뜻이다. 남겨 두면 이후 모든 요청에 죽은 토큰이 실려
나가고, 매번 401 을 받는다.

```ts
} catch {
  if (controller.signal.aborted) return
  setStatus('anonymous')          // 토큰은 지우지 않는다
}
```

**조회 실패와 세션 없음을 다르게 다룬다.** 실패는 네트워크가 잠깐 끊긴 것일 수 있다.
그때 토큰을 지우면 **복구된 뒤에도 다시 로그인해야 한다.**

```ts
const result = await authAdapter.logIn(request)
setAccessToken(result.accessToken)   // 토큰 먼저
setUser(result.user)
setStatus('authenticated')
```

**토큰을 먼저 저장한다.** 상태가 먼저 바뀌면 그 렌더에서 나가는 요청에 토큰이 안 실린다.

```ts
try { await authAdapter.logOut() } catch { /* 삼킨다 */ }
clearAccessToken()
setUser(null)
setStatus('anonymous')
```

**서버 호출이 실패해도 로컬은 반드시 지운다.** 백엔드 `-170` 을 읽고 확인한 것인데,
`POST /auth/log-out` 은 **토큰이 만료됐으면 401 을 준다.** 그때 로그인 상태로 남으면
사용자는 로그아웃을 영원히 못 한다.

**로딩 중에도 `children` 을 그대로 그린다.** 앱 전체를 가로막지 않는다 — 이벤트 목록·상세는
비로그인에서도 열려야 하는데, 세션 조회를 기다리느라 화면이 멈추면 그 규칙이 깨진다.
기다릴지 말지는 `status` 를 보는 쪽(`-128` 의 가드)이 정한다.

### 3-4. 🔴 `mockAuthAdapter.ts` — 새로고침을 못 견디는 구멍이 있었다

**고치기 전**

```ts
private currentUserId: string | null = null      // 인메모리

async getSession() {
  const user = MOCK_USERS.find((c) => c.userId === this.currentUserId)
  ...
}
```

**목업이 토큰을 아예 보지 않았다.** 로그인하면 필드에 적어 두고 `getSession` 은 그것만 봤다.
새로고침하면 모듈이 다시 만들어져 `currentUserId` 가 `null` 이 되므로,
**토큰을 localStorage 에 아무리 잘 저장해도 목업에서는 세션이 항상 끊겼다.**

실제 서버는 `Authorization: Bearer` 를 읽어 사용자를 찾는다. 목업이 그 경로를 흉내 내지
않으면 **완료 기준 1번을 목업으로 검증할 방법이 아예 없다.**

**고친 뒤**

```ts
function findByAccessToken(): MockUser | undefined {
  const token = getAccessToken()
  if (token === null) return undefined

  const [prefix, userId] = token.split('.')
  if (prefix !== TOKEN_PREFIX || userId === undefined) return undefined

  return MOCK_USERS.find((user) => user.userId === userId)
}
```

목업 토큰은 원래부터 `mock-access-token.<userId>` 형식이었다. 실제 서버가 JWT 의 `sub` 를
읽는 자리와 같은 위치다. `getSession` · `getMyProfile` · `logOut` 이 모두 이걸 쓴다.

`logOut` 은 토큰이 없거나 이상하면 **401 을 던지게** 했다. 실제 서버가 그렇게 동작하는데
목업이 조용히 성공하면 "로그아웃이 실패해도 로컬은 지운다" 경로를 개발 중에 한 번도 못 만난다.

서버 쪽 무효화(`users.tokenVersion` 증가)는 흉내 내지 않았다. 목업에 저장소가 없다.

### 3-5. `main.tsx` — Provider 를 라우터 안쪽에 둔다

```tsx
<BrowserRouter>
  <AuthProvider>
    <App />
  </AuthProvider>
</BrowserRouter>
```

`-128` 에서 Provider 나 가드가 라우터 훅(`useNavigate` 등)을 쓰게 되는데, 바깥에 두면
그때 다시 옮겨야 한다.

## 4. 작업 도중 백엔드가 바뀌었다

계획서를 쓴 직후 코드를 최신화했더니 **`-170`(로그인·로그아웃 API)이 develop 에
머지돼 있었다** (`8180caa`).

```
POST /auth/log-in     ✅ 새로 생김
POST /auth/log-out    ✅ 새로 생김
GET  /auth/session    ❌ 아직 없음  ← S15P21A503-171 (조은진, 해야 할 일)
```

**응답 모양이 FE 가정과 정확히 일치한다.** 백엔드가 `fe/src/features/auth/api/authApi.ts` 의
파서를 읽고 맞췄다고 DTO 주석에 적어 두었다. `LogInResponseDto` 는 `{ user, accessToken }`,
`AuthUserDto` 는 `userId`(문자열) · `nickname` · `walletAddress`(소문자) · `role` 이다.

백엔드 결과 문서의 "다음 티켓에 넘기는 것" 표가 이 티켓을 지목하고 있었다.

> \| 액세스 토큰을 localStorage 에 보관하고 세션 복원 \| **FE 127** \|

**여기서 얻은 것 두 가지가 구현에 반영됐다.**

1. 로그아웃이 `users.tokenVersion` 을 올려 **계정 전체의 토큰을 무효화**한다. 다른 기기·탭도
   함께 끊긴다. (안내 문구는 스토리 `-111` 의 몫이라 이 티켓에서 쓰지 않았다.)
2. `POST /auth/log-out` 이 **만료된 토큰에 401 을 준다** → `logOut` 의 `catch` 가
   선택이 아니라 필수가 됐다 (§3-3).

## 5. 검증 결과

로그인 화면(`-125`)이 아직 없어 UI 로 토큰을 얻을 수 없다. **`AuthProvider` 에 임시 계측
(`window.__auth`, 렌더 상태 이력)을 넣어 확인하고, 확인이 끝난 뒤 지웠다.**

| # | 확인 | 결과 |
|---|---|---|
| 1 | 첫 방문 (토큰 없음) | `status='anonymous'`, **`/auth/session` 요청 없음**, 콘솔 오류 없음 |
| 2 | `logIn({loginId:'yebin', password:'password1'})` | `authenticated`, localStorage 에 `mock-access-token.user_001` |
| 3 | **새로고침** | **`authenticated` 유지, user='왕밤빵'** ✅ 완료 기준 1 |
| 4 | 렌더 상태 이력 | `['loading','loading','authenticated','authenticated']` ✅ 완료 기준 2 |
| 5 | 비로그인이 오류가 아님 | 콘솔 오류 0건, 화면 정상 ✅ 완료 기준 2 |
| 6 | `logOut()` | `anonymous`, **localStorage 키 자체가 사라짐** ✅ 완료 기준 3 |
| 7 | 죽은 토큰(`garbage-...`) 심고 새로고침 | `['loading','loading','anonymous','anonymous']`, **토큰 자동 삭제** |
| 8 | localStorage 접근이 던지는 환경 | 읽기 → `null`(안 던짐), 지우기 → 안 던짐, **저장 → 던짐**(의도대로) |
| 9 | StrictMode 이중 실행 | 상태가 뒤집히지 않음 (4·7 의 이력이 증거) |
| 10 | 기존 화면 | `/` · `/signup` · `/admin/events` · `/admin/events/new` 정상 |
| 11 | 정적 검사 | `typecheck` ✅ · `oxlint` ✅ · `fe:build` ✅ (266 modules) |

**4번 이력의 중복은 StrictMode 이중 렌더다.** 순서가 `loading → authenticated` 로만 가고
되돌아가지 않는 것이 확인 대상이었다.

계측 제거 후 다시 확인했다 — `grep` 으로 잔존 0건, `typeof window.__auth === 'undefined'`,
화면 정상, 콘솔 오류 없음.

## 6. 아직 안 끝난 것 · 남은 위험

### 6-1. ❌ `requestId` required 전환을 못 했다 (완료 기준 아님, 티켓 설명 항목)

티켓 설명의 세 번째 항목이었으나 **백엔드가 아직 `requestId` 를 보내지 않는다.**
담당 티켓까지 코드에 적혀 있다.

> `be/src/common/swagger/envelope.ts:20`
> *"`requestId` 는 아직 없다 — 요청 단위 식별자 생성과 로그 연동은 S15P21A503-232 가 맡는다."*

지금 required 로 바꾸면 **모든 에러 응답이 파서에서 거부된다.**
[`-232`](https://ssafy.atlassian.net/browse/S15P21A503-232) (이예준, 진행 중) 가 머지된 뒤
별도 chore 로 처리해야 한다.

### 6-2. http 어댑터로는 세션 복원을 검증하지 못했다

`GET /auth/session` 이 아직 없다([`-171`](https://ssafy.atlassian.net/browse/S15P21A503-171),
조은진, 해야 할 일). **이 티켓의 검증은 전부 목업이다.**

다만 이번에 목업이 실제 서버와 같은 방식(토큰으로 판단)으로 바뀌었으므로, 두 어댑터의 동작
차이는 줄었다. `-171` 이 나오면 `VITE_AUTH_ADAPTER=http` 한 줄로 붙는다.

### 6-3. 화면에 보이는 변화가 없다

로그인 폼(`-125`) · 로그아웃 버튼(`-129`) · 내 정보(`-130`)가 모두 이현우 담당이라,
이 티켓은 **그들이 올라탈 바닥만 만든다.** 사용자에게 보이는 변화는 `-128`(라우트 접근 제어)
에서 처음 나타난다.

### 6-4. 다른 탭과 상태가 동기화되지 않는다

탭 A 에서 로그아웃해도 탭 B 는 자기 메모리의 `authenticated` 를 그대로 들고 있다.
`storage` 이벤트를 구독하면 맞출 수 있지만 **이 티켓 범위 밖이라 하지 않았다.**

백엔드가 로그아웃 시 계정 전체를 무효화하므로 **탭 B 의 토큰은 이미 죽어 있다** —
요청을 보내면 401 이 온다. 즉 보안 문제는 아니고, 401 을 받았을 때의 처리(`-128`)가
붙으면 자연스럽게 정리된다.

### 6-5. 하지 않은 것 (계획대로)

- 로그인 화면 `-125` · 로그아웃 버튼 `-129` · 내 정보 `-130` · 지갑 상태 표시 `-126`
- `AdminRouteGuard` 임시 플래그 제거 · 만료 시 리다이렉트 → `-128`
- JWT 를 뜯어 `exp` 를 프론트가 해석하는 것 — 만료 판정의 원본은 서버의 401 이다
