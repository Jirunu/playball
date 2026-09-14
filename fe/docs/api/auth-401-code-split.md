# [FE→BE 요청] 로그인 실패와 미인증을 다른 `error.code` 로 — 지금 둘 다 `UNAUTHORIZED` 입니다

> 작성: 이현우 (FE) · 2026-09-11 · 발견 티켓 [S15P21A503-505](https://ssafy.atlassian.net/browse/S15P21A503-505) `[FE] 401 응답을 인증 상태에 반영`
> 받는 쪽: BE · 관련 파일 `be/src/modules/auth/auth.service.ts` (`invalidCredentials` · `unauthenticated` · `sessionExpired`)

---

## 1. 한 줄 요청

**로그인 실패**(`invalidCredentials`)에 `UNAUTHORIZED` 말고 **다른 코드**를 주세요.
지금은 *"비밀번호가 틀렸다"* 와 *"토큰이 없다/위조됐다"* 가 같은 코드로 옵니다.

**코드 이름은 BE 가 정해 주세요** — 프론트가 맞춥니다 (제안: `INVALID_CREDENTIALS`).

## 2. 먼저 — 만료는 이미 잘 나뉘어 있습니다 👍

확인해 보니 BE 는 **세 가지 상황을 세 팩토리로 이미 구분**하고 있습니다. 실서버로 직접
찍어 본 결과입니다 (로컬, `CHAIN_ADAPTER=mock`, 2026-09-11).

| # | 상황 | HTTP | `error.code` | `error.message` | 팩토리 |
|---|---|---|---|---|---|
| ① | 틀린 비밀번호로 로그인 | 401 | **`UNAUTHORIZED`** | 아이디 또는 비밀번호를 확인해 주세요. | `invalidCredentials()` |
| ② | 토큰 없이 보호 API 호출 | 401 | **`UNAUTHORIZED`** | 로그인이 필요합니다. | `unauthenticated()` |
| ③ | 위조·훼손된 토큰 | 401 | **`UNAUTHORIZED`** | 로그인이 필요합니다. | `unauthenticated()` |
| ④ | 만료·로그아웃된 토큰 | 401 | `TOKEN_EXPIRED` | 로그인이 만료되었습니다. 다시 로그인해 주세요. | `sessionExpired()` |

**④ 를 따로 뺀 것이 프론트에 큰 도움이 됩니다.** 가장 흔한 실제 경로라서요. 감사합니다.

**문제는 ① 과 ②③ 이 같은 코드라는 것뿐입니다.**

## 3. 왜 프론트에 문제가 되나

`S15P21A503-505` 에서 **401 을 받으면 로그인 상태를 내리는** 처리를 넣었습니다. 토큰이
만료됐는데 화면은 로그인된 것처럼 보이던 문제(전수 감사 `APP-06`)를 고친 것입니다.

②③④ 는 전부 *"세션이 끝났다"* 이므로 로그아웃하는 것이 맞습니다.
**① 만 아닙니다.** 로그인 시도가 실패한 것이지 기존 세션과 무관합니다.

그런데 `/login` 에 게스트 가드가 없어서 **이미 로그인한 사용자도 로그인 화면에 들어갈 수
있습니다**([S15P21A503-513](https://ssafy.atlassian.net/browse/S15P21A503-513) 로 등록했습니다).
그 사용자가 비밀번호를 한 번 틀리면 —

```text
① 401 UNAUTHORIZED  →  프론트가 ②③ 과 구분 못 함  →  "세션 끝났구나"  →  멀쩡한 세션 로그아웃
```

## 4. 지금은 이렇게 우회하고 있습니다

코드로 구분할 수 없어서 **"어떤 요청이었는지"** 로 갈랐습니다.

```ts
// fe/src/app/api/client.ts — 공용 HTTP 계층
skipUnauthorizedSignal?: boolean

// fe/src/features/auth/api/authApi.ts — 로그인 호출에만 켠다
apiRequest(`${AUTH}/log-in`, { method: 'POST', body: request, skipUnauthorizedSignal: true })
```

동작은 합니다. 다만 **호출 지점마다 사람이 기억해서 켜야 하는 종류의 방어**라, 앞으로
자격증명을 검사하는 엔드포인트가 늘면(비밀번호 재확인, 지갑 재바인딩 등) 같은 실수가
반복될 자리입니다. `error.code` 로 갈라지면 이 플래그 없이 프론트가 스스로 판단합니다.

## 5. `message` 로 구분하면 되지 않나요 — 안 됩니다

① 과 ②③ 의 `message` 는 다릅니다(*"아이디 또는 비밀번호를 확인해 주세요."* vs
*"로그인이 필요합니다."*). 하지만 프론트가 한국어 문장을 매칭하는 것은 —

- 문구를 다듬는 순간 조용히 깨집니다. **깨져도 화면은 멀쩡해 보입니다**
- 다국어를 넣으면 통째로 무너집니다
- `fe/src/app/api/client.ts` 는 **도메인을 모르는 공용 계층**이어야 하는데(`fe/AGENTS.md`),
  거기에 인증 도메인의 한국어 문구가 들어갑니다

같은 이유로 응모 409 도 코드 분리를 요청드렸습니다
([`raffle-entry-conflict-codes.md`](./raffle-entry-conflict-codes.md), `S15P21A503-432`).
**패턴이 같습니다** — 원인이 여럿인데 코드가 하나입니다.

## 6. 제안

| | 상황 | 지금 | 제안 |
|---|---|---|---|
| ① | 로그인 실패 | `UNAUTHORIZED` | **`INVALID_CREDENTIALS`** (이름은 BE 재량) |
| ②③ | 토큰 없음·위조 | `UNAUTHORIZED` | 그대로 |
| ④ | 만료·로그아웃 | `TOKEN_EXPIRED` | 그대로 |

- HTTP 상태는 **401 그대로**면 됩니다. 바꿔 달라는 것이 아닙니다
- `message` 도 지금 문구 그대로 좋습니다
- 바뀌는 곳은 `auth.service.ts` 의 `invalidCredentials()` 한 군데로 보입니다

**응답이 바뀌면 프론트가 맞추겠습니다.** `client.ts` 의 `ERROR_MESSAGES` 에 새 코드를
더하고 `skipUnauthorizedSignal` 을 걷어내는 일입니다.

## 7. 급하지는 않습니다

지금 우회로 **사용자에게 보이는 문제는 없습니다.** `-513`(게스트 가드)이 들어가면 ① 을
만날 경로도 크게 줄어듭니다.

다만 두 티켓 다 *"원래는 코드가 갈라져 있어야 하는데"* 를 우회하는 것이라, 여유 있을 때
정리해 두면 좋겠다는 요청입니다. 우선순위는 BE 쪽에서 판단해 주세요.

## 8. 재현

```bash
API=http://127.0.0.1:3000/api/v1

# ① 로그인 실패
curl -s -X POST "$API/auth/log-in" -H 'Content-Type: application/json' \
  -d '{"loginId":"user01","password":"wrong-password-1234!"}'
# {"success":false,"error":{"code":"UNAUTHORIZED","message":"아이디 또는 비밀번호를 확인해 주세요.",...}}

# ② 토큰 없음
curl -s "$API/auth/session"
# {"success":false,"error":{"code":"UNAUTHORIZED","message":"로그인이 필요합니다.",...}}

# ③ 위조 토큰  (정상 토큰 뒤에 아무 문자나 붙임)
curl -s "$API/auth/session" -H "Authorization: Bearer ${TOKEN}XXX"
# {"success":false,"error":{"code":"UNAUTHORIZED","message":"로그인이 필요합니다.",...}}

# ④ 로그아웃한 토큰
curl -s "$API/auth/session" -H "Authorization: Bearer $TOKEN"
# {"success":false,"error":{"code":"TOKEN_EXPIRED","message":"로그인이 만료되었습니다. 다시 로그인해 주세요.",...}}
```
