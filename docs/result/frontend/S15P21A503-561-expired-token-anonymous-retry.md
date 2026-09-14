# [S15P21A503-561] 만료 토큰으로 공개 조회 시 로그아웃 후 익명 재시도 — 결과

| 항목 | 내용 |
|---|---|
| **티켓** | [S15P21A503-561](https://ssafy.atlassian.net/browse/S15P21A503-561) |
| **브랜치** | `fix/S15P21A503-561-expired-token-anonymous-retry` (`develop` `ca88d45` 기준) |
| **계획서** | [`S15P21A503-561-expired-token-anonymous-retry.md`](../../plan/frontend/S15P21A503-561-expired-token-anonymous-retry.md) |
| **담당** | 이현우 |
| **관련** | [S15P21A503-517](https://ssafy.atlassian.net/browse/S15P21A503-517) — 401 신호와 계층 규칙을 세운 티켓 |

**한 줄 결과**: 만료 토큰으로 응모 목록·상세에 들어가면 *"로그인이 만료되었습니다"* 가 뜬 채
멈추던 것을, **세션을 내린 뒤 토큰 없이 한 번 더 물어** 비로그인 화면으로 이어지게 했다.
바뀐 파일은 둘, 켜진 곳은 셋이다.

---

## §0. 왜 응모에서만 났나 — 데코레이터 하나 차이

같은 공개 화면인데 베팅 이벤트 목록은 멀쩡했다. **BE 가 서로 다른 데코레이터를 쓴다.**

```ts
// betting-events.controller.ts:22
@Public()          // 헤더를 읽기도 전에 통과. 만료 토큰이 실려도 200

// raffle-events.controller.ts:29
@OptionalAuth()    // 토큰이 **없을 때만** 익명 통과. 있으면 검증하고, 만료면 401
```

가드가 그 차이를 만든다.

```ts
// jwt-auth.guard.ts:50
if (isPublic === true) return true;        // ← @Public 은 여기서 끝

// :61-69
if (!hasBearer) {
  if (isOptional === true) return true;    // ← @OptionalAuth 는 "토큰 없음" 만 통과
  throw …
}
request.user = await this.authService.authenticate(…)   // ← 만료 토큰은 여기서 401
```

### 0-1. 🔴 BE 의 401 은 버그가 아니다

가드 주석이 이유를 적어 두었다.

> 잘못된 토큰까지 익명으로 떨어뜨리지 않는 이유 — 만료된 세션을 가진 사용자가 개인 필드만
> 빈 화면을 보게 되어 *"내 기록이 사라졌다"* 로 읽힌다.

그리고 응모 조회는 **실제로 사용자를 쓴다.**

| 화면 | 사용자별 값 | 위치 |
|---|---|---|
| 목록 | 내 응모 수량 · 내 마일리지 잔액 | `raffle-events.service.ts:132-133` |
| 상세 | 내 응모 수량 | `:182` |
| 결과 | 내 응모 · 당첨 여부 | `:244` · `:251` |

**그래서 `@Public()` 으로 바꾸는 선택지는 없었다.** `@Public()` 은 유효한 토큰이어도
`request.user` 를 채우지 않아 위 값이 전부 `null` 이 된다 — 기능 후퇴다.

### 0-2. 화면에 "남은" 이유

401 이 나면 세션은 이미 내려간다(`-505`·`-517`).

```
401 → notifyUnauthorized → AuthProvider.dropSession() → status='anonymous'
```

보호된 화면이면 `AuthRouteGuard` 가 `/login` 으로 보내 문구가 스치고 끝난다. 그런데 **응모
목록·상세는 공개 라우트라 가드가 없다.** 화면은 그대로 있고 조회가 실패했으니 오류 영역만
남는다.

**로그아웃은 이미 되는데 그 화면을 다시 그릴 방법이 없는 것**이 문제였다.

---

## §1. 구조 — 바뀐 것

| 파일 | 변경 |
|---|---|
| `fe/src/app/api/client.ts` | `anonymousFallback` 옵션 + 401 뒤 1 회 익명 재시도 |
| `fe/src/features/raffle-events/api/raffleEventsApi.ts` | GET 3 곳에서 옵션을 켠다 |

**화면 컴포넌트는 건드리지 않았다.**

```
요청(토큰 실림) → 401 → notifyUnauthorized (기존 그대로)
                      → anonymousFallback && GET && 토큰을 실었음 && 첫 시도
                         → Authorization 없이 1 회 재전송
                            · 200 → 반환. 화면이 비로그인 데이터를 그린다
                            · 401 → 기존대로 ApiError 를 던진다
                      → 옵션이 꺼져 있으면 기존과 완전히 동일
```

---

## §2. 코드 — 왜 이렇게 썼나

### 2-1. 🔴 재시도를 어댑터가 켠다 — 전역 동작이 아니다

첫 설계는 *"401 인 GET 이면 무조건 재시도"* 였다. 그러면 **인증이 필수인 화면까지 헛요청이
한 번씩 더** 나간다(`/raffles/:id/entry` 등). 결과는 같지만 낭비다.

**"이 조회는 비로그인으로도 볼 수 있다" 를 아는 것은 도메인 어댑터다.** `client.ts` 는
도메인을 몰라야 하므로(`fe/AGENTS.md`) 그 지식을 가질 수 없고, 가지려면 경로 목록을 들고
있어야 한다. 그래서 **호출부가 선언**한다.

BE 의 `@OptionalAuth()` 와 **한 쌍**이 된다 — 서버가 그 데코레이터를 붙인 경로에 프론트가 이
옵션을 붙인다. 대응이 눈에 보이므로 엔드포인트가 늘어도 무엇을 해야 하는지가 분명하다.

### 2-2. 🔴 토큰을 실었는지는 **보내기 전에** 기록한다

```ts
// 보내기 전에 기록한다. 401 신호를 받은 AuthProvider 가 그 자리에서 토큰을 지우므로
// 나중에 읽으면 늘 null 이고, 그러면 아래 조건이 무의미해진다.
const sentWithToken = getAccessToken() !== null
```

`notifyUnauthorized` 는 `dispatchEvent` 라 **동기**다. 리스너(`AuthProvider`)가 그 자리에서
`clearAccessToken()` 을 부르므로, 401 을 받은 뒤에 `getAccessToken()` 을 읽으면 **항상 `null`**
이다. 그러면 *"애초에 토큰을 실었을 때만 재시도"* 라는 조건이 죽는다.

### 2-3. 🔴 재시도는 헤더를 명시적으로 뺀다 — 토큰 삭제에 기대지 않는다

```ts
function buildHeaders(body: unknown, withAuth: boolean) {
  const token = withAuth ? getAccessToken() : null
  …
}
```

*"재시도 시점에는 토큰이 이미 지워져 있을 것"* 에 기댈 수도 있었다. 기대지 않았다. 그 전제는
**`AuthProvider` 가 마운트돼 있어야만 참**이고, 깨지면 만료 토큰을 그대로 다시 실어 보내
**아무것도 달라지지 않은 채 401 만 두 번** 난다.

### 2-4. 방어 다섯 겹

| 규칙 | 왜 |
|---|---|
| **호출부가 켤 때만** | 켜지 않은 경로는 동작이 그대로다. 인증 필수 경로에 헛요청이 없다 |
| 🔴 **GET 만** | 쓰기를 익명으로 다시 보내면 **의도하지 않은 동작이 실행될 수 있다.** 옵션을 실수로 POST 에 붙여도 여기서 막힌다 — 이중 방어 |
| **1 회만** | 두 번째 401 은 진짜 거절이다. 무한 루프를 막는다 |
| **토큰을 실었을 때만** | 애초에 익명으로 보낸 요청의 401 은 다시 보내도 같다 |
| **상태 코드만 본다** | `client.ts` 는 인증을 몰라야 한다(`-517`). 옵션은 호출부가 준 **사실**이지 이 계층의 판정이 아니다 |

### 2-5. 켜는 곳은 셋, 켜지 않는 곳은 명시했다

```
getRaffleEvents        GET /raffle-events              ✅
getRaffleEvent         GET /raffle-events/:id          ✅
getRaffleEventResult   GET /raffle-events/:id/result   ✅
createRaffleEntry      POST /raffle-events/:id/entries ❌
adminRaffleEventsApi   전부                            ❌
```

`createRaffleEntry` 에는 **왜 안 켰는지**를 주석으로 남겼다 — 쓰기라서 다시 보내면 투입이
한 번 더 실행될 수 있고, BE 에서도 인증 필수 경로다.

관리자 API 는 `AdminGuard` 라 익명으로 다시 불러도 401 이다.

---

## §3. 검증 결과

### 3-1. ✅ 증상을 정확히 재현했다

서명이 유효하면서 `exp` 가 지난 JWT 를 만들어(`JWT_SECRET` 으로 HS256 서명) 실제로 물었다.

```
$ curl -H "Authorization: Bearer <만료 토큰>" .../api/v1/raffle-events?page=1&size=5
{"success":false,"error":{"code":"TOKEN_EXPIRED",
 "message":"로그인이 만료되었습니다. 다시 로그인해 주세요."}}   ← 사용자가 본 그 문구
  status=401

$ curl .../api/v1/raffle-events?page=1&size=5        # 토큰 없이
  status=200
```

**이 두 줄이 이 수정의 전부다** — 401 을 받은 뒤 토큰을 빼고 다시 물으면 200 이 된다.

> 📌 **계획서의 오류 정정**: 계획서에 *"BE 는 401 봉투에 `message` 를 싣지 않아
> `ERROR_MESSAGES` 가 채워진다"* 고 적었는데 **틀렸다.** 서버가 문구를 직접 준다. 문구가
> 동일해 결과는 같지만 경로가 다르다.

### 3-2. ✅ 화면 동작

계획서 §4 의 항목을 브라우저에서 확인했다(사용자 검증). 만료 토큰은 DevTools 에서
`localStorage` 의 `playball:accessToken` 을 위 토큰으로 바꿔 만들었다.

| # | 확인 | 결과 |
|---|---|---|
| 1 | `/raffles` 진입 | 오류 문구 없이 목록이 보인다 |
| 2 | `/raffles/:id` | 상세도 같다 |
| 3 | 헤더 | 로그아웃 상태 — 세션이 끝났음이 사용자에게 보인다 |
| 4 | 네트워크 | 목록 요청 두 번, 두 번째에 `Authorization` 없음 |
| 5 | `/raffles/:id/entry` | `/login` 으로 이동. **요청 한 번** — 옵션 안 켠 경로 |
| 6 | 응모 제출 | POST 는 재시도되지 않는다 |
| 7 | 로그인 실패 | 기존대로. 재시도로 달라지지 않는다 |

### 3-3. ✅ 린트·타입체크

```
pnpm lint                 be · @app/shared · fe  전부 통과
pnpm --filter fe lint     oxlint 통과
pnpm --filter fe typecheck  tsc -b 통과
```

### 3-4. 단위 테스트는 쓰지 않았다

`fe/` 에 테스트가 **0 개**이고 `package.json` 에 `test` 스크립트도 러너도 없다
(`dev`·`build`·`lint`·`preview`·`typecheck`·`format` 뿐). 이 티켓에서 러너를 들이는 것은
`CLAUDE.md` §2-2·§3 에 어긋난다.

---

## §4. 아직 안 끝난 것 · 남은 위험

### 4-1. 🔴 재시도 조건 넷을 지켜 줄 장치가 주석뿐이다

조건이 넷(호출부 옵션 · GET · 토큰 있었음 · 첫 시도)인데 FE 에 테스트가 없어 회귀를 잡을
방법이 없다.

**특히 `method === 'GET'` 을 푸는 변경은 쓰기 요청을 익명으로 재전송하게 만든다.** 그 위험을
🔴 표시로 코드에 박아 두었지만, 주석은 강제력이 없다. FE 테스트 도입은 별도 안건이다.

### 4-2. `@OptionalAuth()` 가 늘면 옵션도 함께 켜야 한다

지금은 `raffle-events.controller.ts` 하나뿐이고 전부 GET 이다. BE 가 다른 경로에 그 데코레이터를
붙이면 FE 어댑터에서도 켜야 하는데, **연결해 주는 장치가 없다.** 양쪽 주석에 *"한 쌍"* 이라고
적은 것이 전부다.

🔴 **BE 가 `@OptionalAuth()` 를 POST 에 붙이면** 이 설계의 전제가 깨진다. 그때는 익명 재시도가
막히므로(GET 제한) 동작이 조용히 예전으로 돌아간다 — 화면에 오류가 남는다.

### 4-3. 공유하지 않기로 했다

*"`@OptionalAuth()` 경로는 만료 토큰에 401 을 주고 FE 는 익명 재시도로 받는다"* 는 계약을 BE 와
공유하는 방안을 검토했으나 **하지 않기로 결정**했다(사용자 판단). 대신 그 대응 관계를 양쪽
파일 주석에 남겼다.

### 4-4. 다른 `@OptionalAuth()` 화면은 확인하지 않았다

지금 그런 경로가 응모 셋뿐이라 확인할 것이 없었다. 늘어나면 §4-2 가 적용된다.
