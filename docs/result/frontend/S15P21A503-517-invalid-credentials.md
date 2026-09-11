# [S15P21A503-517] 로그인 실패 전용 코드 반영과 401 신호 옵트아웃 제거 — 결과

| 항목 | 내용 |
|---|---|
| **티켓** | [S15P21A503-517](https://ssafy.atlassian.net/browse/S15P21A503-517) |
| **브랜치** | `fix/S15P21A503-517-invalid-credentials` (`develop` `1a500db` 기준) |
| **계획서** | [`S15P21A503-517-invalid-credentials.md`](../../plan/frontend/S15P21A503-517-invalid-credentials.md) |
| **담당** | 이현우 |
| **선행** | [S15P21A503-514](https://ssafy.atlassian.net/browse/S15P21A503-514) (BE) · 앞 작업 [S15P21A503-505](https://ssafy.atlassian.net/browse/S15P21A503-505) |

**한 줄 결과**: `-505` 가 넣었던 우회(`skipUnauthorizedSignal`)를 걷어내고 **세션 만료 판정을
`error.code` 로 옮겼다.** 판정 위치를 공용 HTTP 계층이 아니라 인증 쪽에 두어, 계층 규칙을
지키면서 플래그를 없앴다. 코드는 오히려 줄었다.

---

## §0. 개념 — 이 문서에 계속 나오는 것

| 말 | 뜻 |
|---|---|
| **세션 만료 신호** | 401 을 받았을 때 "로그인 상태를 내려라" 고 알리는 앱 내부 이벤트 (`-505` 가 만듦) |
| **옵트아웃 플래그** | `skipUnauthorizedSignal` — 특정 요청만 그 신호에서 빼던 장치 |
| **정본(canonical)** | 어느 쪽 저장소의 목록이 원본인지. `api_convention` §9-1 이 **인증 코드는 프론트**로 정했다 |
| **차단 목록** | "이 코드만 빼고 전부 로그아웃". 반대는 허용 목록("이 코드들만 로그아웃") |

---

## §1. 왜 필요했나

`-505` 는 401 을 받으면 로그인 상태를 내리게 만들었다. 그런데 **백엔드가 로그인 실패에도
401 `UNAUTHORIZED` 를 줬다.** 코드가 같아 구분할 수 없었고, `/login` 에는 게스트 가드가 없어
이미 로그인한 사용자도 들어갈 수 있다 — 그대로 두면 **비밀번호를 한 번 틀릴 때 멀쩡한
세션이 로그아웃됐다.**

그래서 `client.ts` 에 플래그를 두고 로그인 호출만 신호에서 뺐다. 동작은 했지만 **호출
지점마다 사람이 기억해서 켜야 하는 방어**였다.

`-514` 가 로그인 실패에 `INVALID_CREDENTIALS` 를 부여했다. 이제 코드로 갈린다.

**그리고 정본이 비어 있었다.** `api_convention` §9-1 은 인증 코드의 원본을
`fe/.../auth/model/types.ts` 로 정했는데, 백엔드가 먼저 넣어 프론트 목록에 그 코드가 없었다.

---

## §2. 구조 — 판정을 어디에 둘 것인가

### 2-1. 순진하게 고치면 더 나빠진다

```ts
// ❌ client.ts 가 인증 코드를 알게 된다
if (status === 401 && payload?.error.code !== 'INVALID_CREDENTIALS') notifyUnauthorized()
```

플래그는 없어지지만 **공용 HTTP 계층이 인증 도메인을 알게 된다.** `-505` 의 완료 기준 3과
`fe/AGENTS.md`(*"`client.ts` 는 도메인을 모르는 공용 HTTP 계층으로 유지한다"*)를 어긴다.

### 2-2. 그래서 코드를 실어 보내고 해석은 인증이 한다

```text
client.ts     401 이 왔다 + 서버가 준 코드는 이것이다     ← 사실만. 여전히 도메인 모름
     │
     ▼
unauthorizedSignal     CustomEvent 로 코드를 그대로 전달   ← 판단 없음
     │
     ▼
AuthProvider  INVALID_CREDENTIALS 면 무시, 아니면 세션 내림  ← 해석은 여기
     │
     ▼
AuthRouteGuard         보호된 화면만 로그인 화면으로
```

이러면 **플래그가 필요 없어진다** — 로그인 호출도 신호를 쏘지만 `AuthProvider` 가 그 코드를
보고 아무것도 하지 않는다.

### 2-3. 파일

| 파일 | 변경 | 역할 |
|---|---|---|
| `app/api/unauthorizedSignal.ts` | +30/−13 | 코드를 싣는다 (해석 안 함) |
| `app/api/client.ts` | +9/−14 | **플래그 제거**, 401 이면 무조건 코드와 함께 신호 |
| `features/auth/model/types.ts` | +8 | **정본 공백 메움** |
| `features/auth/components/AuthProvider.tsx` | +15/−1 | 코드로 판정 |
| `features/auth/api/authApi.ts` | +3/−7 | **우회 제거** |

합계 **+55 / −32**. 기능이 늘었는데 `client.ts` 와 `authApi.ts` 는 줄었다 — 우회가 정식
경로로 바뀌었기 때문이다.

---

## §3. 코드 — 파일별로 무엇을 왜

### 3-1. `unauthorizedSignal.ts`

```ts
export function notifyUnauthorized(code: string | undefined): void
export function onUnauthorized(listener: (code: string | undefined) => void): () => void
```

`Event` → `CustomEvent<string | undefined>`. **`code` 가 없을 수 있다** — 게이트웨이 오류처럼
서버가 응답 봉투를 만들지 못한 401 이다. 그때 무엇으로 볼지도 인증의 판단이라 이 파일이
채워 넣지 않는다.

### 3-2. `client.ts`

```ts
if (response.status === 401) {
  notifyUnauthorized(payload?.success === false ? payload.error.code : undefined)
}
```

두 `throw` 갈래보다 앞에서 한 번만 부르므로 **봉투 유무와 상관없이 신호는 정확히 한 번**이다.
`RequestOptions` 에서 `skipUnauthorizedSignal` 과 그 주석 8줄이 사라졌다.

### 3-3. `auth/model/types.ts`

`AUTH_ERROR_CODES` 맨 앞에 `INVALID_CREDENTIALS` 를 넣고, **미인증과 뜻이 다르다**는 것을
주석으로 남겼다. 이 목록이 정본이므로 설명이 여기 있어야 한다.

### 3-4. `AuthProvider.tsx` — 차단 목록

```ts
onUnauthorized((code) => {
  if (code === AUTH_ERROR_CODES.INVALID_CREDENTIALS) return
  dropSession()
})
```

**차단 목록(모르는 코드는 로그아웃)을 골랐다.** 허용 목록과 비교하면:

| | 실패했을 때 |
|---|---|
| **차단 목록 (채택)** | 새 *자격증명* 코드가 생기면 불필요하게 로그아웃 → 다시 로그인하면 됨 |
| 허용 목록 | 새 *세션 만료* 코드가 생기면 로그아웃이 조용히 멈춤 → **`APP-06` 재발**, 새로고침해야 회복 |

실패 방향이 안전한 쪽을 택했다. 덤으로 **봉투 없는 401**(코드 `undefined`)도 자연스럽게
로그아웃된다 — 세션 상태를 알 수 없을 때는 내리는 쪽이 안전하다.

### 3-5. `authApi.ts`

`logIn` 이 원래 한 줄로 돌아갔다. 왜 여기서 막을 것이 없는지는 주석으로 남겼다.

---

## §4. 검증 결과

### 4-1. 정적 검사

| 명령 | 결과 |
|---|---|
| `pnpm --filter fe lint` | ✅ 통과 (oxlint) |
| `pnpm --filter fe typecheck` | ✅ 통과 (`tsc -b`) |
| `grep -rn "skipUnauthorizedSignal" fe/src` | ✅ **0건** (완전히 제거됨) |

### 4-2. 실서버 API — 401 네 갈래가 코드로 갈린다

로컬 백엔드(`CHAIN_ADAPTER=mock`, 인증만 보므로 체인 불필요)로 직접 찍은 결과다.

| # | 요청 | `error.code` | 이 변경에서의 처리 |
|---|---|---|---|
| ① | 틀린 비밀번호로 로그인 | **`INVALID_CREDENTIALS`** | **세션 유지** (차단 목록) |
| ② | 토큰 없이 세션 조회 | `UNAUTHORIZED` | 세션 내림 |
| ③ | 위조 토큰으로 세션 조회 | `UNAUTHORIZED` | 세션 내림 |
| ④ | 로그아웃된 토큰으로 세션 조회 | `TOKEN_EXPIRED` | 세션 내림 |

**① 이 나머지 셋과 코드로 갈리는 것이 이 티켓의 전제**였고 실서버에서 확인됐다.

### 4-3. 🔴 브라우저 확인을 하지 못했다

**이 티켓은 화면 동작 확인 없이 마무리됐다.** 환경은 준비했으나(BE :3000 · FE :5173 ·
`VITE_AUTH_ADAPTER=http`) 다음 단계를 **실행하지 않았다.**

| # | 확인했어야 할 것 |
|---|---|
| **2** | **로그인한 채 `/login` 에서 틀린 비밀번호 → 로그아웃되지 않음** ← 이 티켓의 핵심 |
| 3 | 토큰 훼손 → `/me` → 로그인 화면 (`-505` 회귀) |
| 4 | `/events` 공개 화면은 그대로 열림 |
| 5 | 다른 탭 로그아웃 반영 (`AUTH-03` 회귀) |
| 6 | 정상 로그인 → 로그아웃 |

**근거로 갈음한 것**: §4-2 가 네 코드를 실측했고, 타입체크가 신호 시그니처 변경을 전 호출부에
강제했으며, 판정 로직은 `AuthProvider` 의 조건문 한 줄이다. 그래도 **화면에서 실제로
확인한 것은 아니다.** §5 에 위험으로 남긴다.

---

## §5. 아직 안 끝난 것 / 남은 위험

* 🔴 **브라우저 회귀 확인이 비어 있다**(§4-3). 특히 2번(로그인 실패 시 세션 유지)은 이 티켓의
  존재 이유인데 화면으로 보지 못했다. **머지 전 또는 직후에 한 번 밟기를 권한다** —
  `-505` 결과 문서 §4-3 의 7단계를 그대로 쓰면 된다
* **`-513`(게스트 가드)이 남아 있다.** 그것이 들어가면 `/login` 에 로그인한 사용자가 들어갈
  수 없게 되어 이 티켓이 막은 경로 자체가 줄어든다. 다만 **이 변경은 그대로 유지해야 한다** —
  가드는 화면 진입만 막고 API 호출을 막지 않으며, *"로그인 실패의 401 은 세션 만료가
  아니다"* 는 라우팅과 무관하게 참이다
* **`api_convention.md` §9-3 이 낡은 채로 남는다.** *"백엔드는 `TOKEN_EXPIRED` 를 보내지
  않는다. 지금은 프론트에 죽은 분기다"* 라고 적혀 있으나 §4-2 ④ 가 실제로 받았다.
  **고치지 않기로 했다**(사용자 판단, `-516` 계획서 §7). 알려진 드리프트다
* **자동화 테스트가 없다.** FE 에 테스트 스크립트가 없고(`fe/AGENTS.md`) 팀 합의 없이
  프레임워크를 추가하지 않았다
