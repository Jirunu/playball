# [S15P21A503-517] 로그인 실패 전용 코드 반영과 401 신호 옵트아웃 제거 — 계획서

| 항목 | 내용 |
|---|---|
| **티켓** | [S15P21A503-517](https://ssafy.atlassian.net/browse/S15P21A503-517) |
| **브랜치** | `fix/S15P21A503-517-invalid-credentials` (`develop` `1a500db` 기준) |
| **담당** | 이현우 |
| **상위 에픽** | [S15P21A503-2](https://ssafy.atlassian.net/browse/S15P21A503-2) `[DEV] 개발 관련 기본 세팅 준비` |
| **선행** | [S15P21A503-514](https://ssafy.atlassian.net/browse/S15P21A503-514) (BE, 머지 완료) |
| **앞 작업** | [S15P21A503-505](https://ssafy.atlassian.net/browse/S15P21A503-505) — 이 티켓이 걷어낼 우회를 넣은 곳 |

**완료 기준**

1. `AUTH_ERROR_CODES` 에 `INVALID_CREDENTIALS` 를 추가한다
2. 세션 만료 신호를 `error.code` 기준으로 판정하고 `skipUnauthorizedSignal` 을 제거한다
3. 로그인한 사용자가 로그인에 실패해도 기존 세션이 유지된다 (`-505` §4-3 6번 회귀)
4. 토큰 없음·위조(`UNAUTHORIZED`)와 만료(`TOKEN_EXPIRED`)는 그대로 로그아웃시킨다

---

## 1. 왜 이 작업이 필요한가

`-505` 에서 401 을 받으면 로그인 상태를 내리게 만들었다. 그런데 **백엔드가 로그인 실패에도
401 `UNAUTHORIZED` 를 줬다.** 코드가 같아 구분할 수 없었고, `/login` 에는 게스트 가드가 없어
이미 로그인한 사용자도 들어갈 수 있다 — 그대로 두면 **비밀번호를 한 번 틀릴 때 멀쩡한 세션이
로그아웃됐다.**

그래서 `client.ts` 에 `skipUnauthorizedSignal` 플래그를 두고 로그인 호출만 신호에서 뺐다.
동작은 했지만 **호출 지점마다 사람이 기억해서 켜야 하는 방어**였다.

`-514` 가 로그인 실패에 `INVALID_CREDENTIALS` 를 부여했으므로 이제 코드로 갈린다.

### 1-1. 정본이 비어 있다

`docs/api_convention.md` §9-1 이 못박는다.

> **인증 도메인 코드의 정본은 프론트다.** `codes.ts` 주석이 소유권을 정해 두었다 —
> *"인증 도메인의 이름은 `fe/.../auth/model/types.ts` 의 `AUTH_ERROR_CODES` 가 원본이다"*

백엔드가 먼저 넣었으므로 **지금 정본에 그 코드가 없다.** 채워야 한다.

---

## 2. 현재 상태

### 2-1. 백엔드가 내는 401 네 갈래 (실측, `-505`·`-514` 검증)

| 상황 | `error.code` | 뜻 | 로그아웃해야 하나 |
|---|---|---|---|
| 토큰 없음 | `UNAUTHORIZED` | 미인증 | ✅ |
| 토큰 위조·훼손 | `UNAUTHORIZED` | 미인증 | ✅ |
| 만료·로그아웃된 토큰 | `TOKEN_EXPIRED` | 세션 끝남 | ✅ |
| **틀린 비밀번호** | **`INVALID_CREDENTIALS`** | 로그인 시도 실패 | ❌ |

### 2-2. 프론트가 지금 하는 일

```ts
// app/api/client.ts
if (response.status === 401 && !skipUnauthorizedSignal) notifyUnauthorized()

// features/auth/api/authApi.ts — logIn 만
apiRequest(`${AUTH}/log-in`, { ..., skipUnauthorizedSignal: true })
```

`AUTH_ERROR_CODES` 에는 `INVALID_CREDENTIALS` 가 **없다**(다섯 개뿐).

---

## 3. 무엇을 할 것인가

### 3-1. 🔴 설계 — 판정을 `client.ts` 가 아니라 `AuthProvider` 가 한다

**가장 중요한 지점이다.** 순진하게 고치면 이렇게 된다.

```ts
// ❌ client.ts 가 인증 코드를 알게 된다
if (response.status === 401 && payload?.error.code !== 'INVALID_CREDENTIALS') notifyUnauthorized()
```

이건 `-505` 의 완료 기준 3(*"`client.ts` 가 도메인을 모르는 공용 계층으로 남는다"*)과
`fe/AGENTS.md` 를 어긴다. 플래그를 없애는 대신 **더 나쁜 것**을 넣는 셈이다.

**대신 신호에 코드를 실어 보내고 해석은 인증이 한다.**

```text
client.ts   : 401 이 왔다 + 코드는 이것이다        ← 사실만. 여전히 도메인 모름
     ↓
AuthProvider: INVALID_CREDENTIALS 면 무시, 아니면 세션 내림   ← 해석은 여기
```

이러면 `skipUnauthorizedSignal` 이 **필요 없어진다** — 로그인 호출도 신호를 쏘지만
`AuthProvider` 가 그 코드를 보고 아무것도 하지 않는다.

### 3-2. 파일별 변경

**① `fe/src/app/api/unauthorizedSignal.ts`**

이벤트에 코드를 싣는다. `Event` → `CustomEvent<string | undefined>` 로 바꾼다.

```ts
export function notifyUnauthorized(code: string | undefined): void
export function onUnauthorized(listener: (code: string | undefined) => void): () => void
```

`code` 가 `undefined` 인 경우가 있다 — **봉투를 못 만든 401**(게이트웨이 오류 등)이다.
이 계층은 그것도 그대로 넘긴다.

**② `fe/src/app/api/client.ts`**

- `RequestOptions` 에서 `skipUnauthorizedSignal` **제거**
- 401 이면 **무조건** 신호. 코드가 있으면 함께 싣는다

```ts
if (response.status === 401) notifyUnauthorized(payload?.success === false ? payload.error.code : undefined)
```

**③ `fe/src/features/auth/model/types.ts`**

`AUTH_ERROR_CODES` 에 `INVALID_CREDENTIALS` 추가 (정본 채우기).

**④ `fe/src/features/auth/components/AuthProvider.tsx`**

구독 콜백이 코드를 받아 판정한다.

```ts
const onSignal = (code: string | undefined) => {
  if (code === AUTH_ERROR_CODES.INVALID_CREDENTIALS) return   // 로그인 실패는 세션과 무관
  dropSession()
}
```

**⑤ `fe/src/features/auth/api/authApi.ts`**

`logIn` 의 `skipUnauthorizedSignal: true` 와 그 주석 **제거**.

### 3-3. 열린 선택 — 차단 목록이냐 허용 목록이냐

`AuthProvider` 의 판정을 두 가지로 쓸 수 있다.

| | 방식 | 백엔드가 코드를 늘리면 |
|---|---|---|
| **(a) 차단 목록** | `INVALID_CREDENTIALS` 만 무시, 나머지는 전부 로그아웃 | 새 **자격증명** 코드(비밀번호 재확인 등)가 생기면 **잘못 로그아웃** |
| (b) 허용 목록 | `UNAUTHORIZED`·`TOKEN_EXPIRED` 일 때만 로그아웃 | 새 **세션 만료** 코드가 생기면 **로그아웃 안 됨** → `-505` 가 고친 버그 재발 |

**(a) 를 제안한다.** 이유 둘이다.

1. **실패 방향이 안전하다.** (a) 의 실패는 "불필요하게 로그아웃"이고 사용자가 다시 로그인하면
   된다. (b) 의 실패는 "로그아웃이 안 돼 화면이 계속 깨짐"이고 새로고침해야 회복된다 —
   `APP-06` 이 바로 그 증상이었다
2. **봉투 없는 401 을 자연스럽게 덮는다.** `code` 가 `undefined` 면 (a) 는 로그아웃하고
   (b) 는 안 한다. 세션 상태를 알 수 없을 때는 내리는 쪽이 안전하다

---

## 4. 검증

FE 전용 테스트 스크립트가 없다. **브라우저에서 확인**한다.
`CHAIN_ADAPTER=mock` 으로 충분하다 (인증만 본다).

| # | 단계 | 기대 |
|---|---|---|
| 1 | 로그인 | 헤더에 사용자 표시 |
| 2 | **로그인한 채로 `/login` 에서 틀린 비밀번호** | 🔴 **로그아웃되지 않는다** ← 핵심 회귀 |
| 3 | `localStorage` 토큰 훼손 → `/me` | 로그인 화면으로 이동 (`UNAUTHORIZED`) |
| 4 | 로그아웃한 토큰을 되돌려 넣고 `/me` | 로그인 화면으로 이동 (`TOKEN_EXPIRED`) |
| 5 | `/events` (공개 화면) | 그대로 열린다 |
| 6 | 탭 둘, 한쪽 로그아웃 | 다른 탭도 반영 (`AUTH-03` 회귀) |
| 7 | 정상 로그인 → 로그아웃 | 기존과 동일 |

2번이 이 티켓의 존재 이유이고, 3·4번은 완료 기준 4다.

**API 로 먼저 확인할 것** — 네 갈래가 실제로 그 코드로 오는지 curl 로 찍는다(`-505` 에서 쓴
방법 그대로).

MR 직전 `pnpm --filter fe lint` · `typecheck` 를 각각 한 번.

---

## 5. 하지 않을 것

- **`client.ts` 가 코드를 판정하게 만들지 않는다.** 플래그를 없애려다 더 큰 위반을 만드는 일이다(§3-1)
- **게스트 가드(`-513`)를 함께 하지 않는다.** 별도 티켓이고, 그것이 생겨도 이 변경은 유지된다 —
  가드는 화면 진입만 막고 API 호출을 막지 않는다
- **`TOKEN_EXPIRED` 문구·라우팅을 손대지 않는다.** 이미 `client.ts` 의 `ERROR_MESSAGES` 에 있고
  동작한다
- **`api_convention.md` §9-3 을 고치지 않는다.** *"백엔드는 `TOKEN_EXPIRED` 를 보내지 않는다"* 가
  실제와 다르지만 **고치지 않기로 사용자가 정했다**(`-516` 계획서 §7). 알려진 드리프트로 남는다
- **자동 재로그인·토큰 갱신을 넣지 않는다.** 리프레시 토큰을 두지 않기로 확정됐다(`-128`·`-170`)

---

## 6. 열린 질문

**Q. §3-3 의 (a) 차단 목록으로 갈까?** 위 근거로 (a) 를 제안한다. (b) 허용 목록을 원하시면
`AuthProvider` 한 줄만 바뀐다.
