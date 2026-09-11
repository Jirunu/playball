# [BE] 원인이 뭉친 401·409 응답에 원인별 error.code 부여 — 계획서

| | |
|---|---|
| 티켓 | [S15P21A503-514](https://ssafy.atlassian.net/browse/S15P21A503-514) |
| 제목 | [BE] 원인이 뭉친 401·409 응답에 원인별 error.code 부여 |
| 브랜치 | `feature/S15P21A503-514-error-code-split` |
| 담당 | 이예준 (BE) |
| 상위 에픽 | [S15P21A503-2](https://ssafy.atlassian.net/browse/S15P21A503-2) `[DEV] 개발 관련 기본 세팅 준비` |
| 관련 | [S15P21A503-432](https://ssafy.atlassian.net/browse/S15P21A503-432) · [S15P21A503-505](https://ssafy.atlassian.net/browse/S15P21A503-505) (FE 요청 원본) |

**완료 기준**

1. 로그인 실패에 전용 코드가 붙고, **계정 열거 방지**(없는 아이디 · 틀린 비밀번호의 `code`·`message` 동일)가 유지된다
2. 응모 투입 5개 · 관리자 추첨 3개 · 결과 조회 1개 원인이 각각 구분되는 코드로 나간다
3. HTTP 상태 코드와 `message` 문구는 **하나도 바뀌지 않는다**
4. 기존 테스트가 새 코드로 갱신되고, 지금 테스트가 없는 동시 요청 경로에 테스트가 생긴다

---

## 1. 왜 이 작업이 필요한가

프론트가 **오류의 원인을 `error.code` 로 알 수 없어서**, 원인을 되짚는 우회 코드를 두 군데에 두고 있다. 두 우회 모두 동작은 하지만 각각 다른 방식으로 취약하다.

### 1-1. 인증 — 로그인 실패가 세션 만료로 읽힌다

[S15P21A503-505](https://ssafy.atlassian.net/browse/S15P21A503-505)에서 프론트는 401 응답을 받으면 로그인 상태를 내린다. 토큰이 만료됐는데 화면만 로그인된 것처럼 보이던 문제를 고친 것이다.

문제는 **로그인 실패도 401 `UNAUTHORIZED`** 라는 것이다. `/login` 에 게스트 가드가 없어([S15P21A503-513](https://ssafy.atlassian.net/browse/S15P21A503-513)) 이미 로그인한 사용자가 로그인 화면에서 비밀번호를 한 번 틀리면, 프론트가 그것을 "세션이 끝났다"로 읽고 **멀쩡한 세션을 로그아웃시킨다.**

프론트는 지금 `skipUnauthorizedSignal` 플래그를 로그인 호출에만 켜서 막고 있다([client.ts:90](../../../fe/src/app/api/client.ts#L90) · [authApi.ts:161](../../../fe/src/features/auth/api/authApi.ts#L161)). 호출 지점마다 사람이 기억해서 켜야 하는 방어라, 자격증명을 검사하는 엔드포인트가 늘면 같은 실수가 반복될 자리다.

### 1-2. 응모 — 409 하나에 원인이 다섯

[raffle-entries.service.ts](../../../be/src/modules/raffle-events/raffle-entries.service.ts) 의 `POST /raffle-events/{id}/entries` 는 409 를 다섯 가지 이유로 던지는데 전부 `CONFLICT` 다. 사용자가 할 행동은 다섯 다 다르다 — 기다린다 / 결과 화면으로 간다 / 화면을 새로 연다 / 잠시 뒤 재시도한다.

프론트는 409 를 받으면 `GET /raffle-events/{id}` 를 다시 읽어 단계를 되짚는 소거법을 쓴다([RaffleEntryPage.tsx:513](../../../fe/src/features/raffle-events/components/RaffleEntryPage.tsx#L513)). 409 마다 왕복이 한 번 더 나가고, 재조회가 실패하면 원인을 말하지 못한다.

**그리고 이 소거법은 지금 틀린 안내를 내보내고 있다** — 아래 3-2 참조.

### 1-3. `message` 문자열 매칭은 답이 아니다

`api_convention` §3 이 못 박았다 — *"프론트가 `message` 문자열로 분기하는 것 금지."* 문구를 다듬는 순간 조용히 깨지고, 깨져도 화면은 멀쩡해 보인다. 프론트도 같은 이유로 쓰지 않았다.

---

## 2. 현재 상태 — 무엇이 있고 무엇이 없는가

### 2-1. 인증 401 (사실확인 완료)

| # | 상황 | HTTP | `error.code` | 던지는 곳 |
|---|---|---|---|---|
| ① | 아이디 없음 · 비밀번호 틀림 | 401 | `UNAUTHORIZED` | [auth.service.ts:343](../../../be/src/modules/auth/auth.service.ts#L343) `invalidCredentials()` |
| ② | Bearer 헤더 없음 | 401 | `UNAUTHORIZED` | [jwt-auth.guard.ts:72](../../../be/src/modules/auth/guards/jwt-auth.guard.ts#L72) |
| ③ | 서명 위조 · 페이로드 규격 위반 | 401 | `UNAUTHORIZED` | [auth.service.ts:354](../../../be/src/modules/auth/auth.service.ts#L354) `unauthenticated()` |
| ③' | 토큰은 유효한데 DB 행이 사라짐 | 401 | `UNAUTHORIZED` | [users.service.ts:69](../../../be/src/modules/users/users.service.ts#L69) · [:135](../../../be/src/modules/users/users.service.ts#L135) |
| ④ | 만료 · 로그아웃(tokenVersion 불일치) | 401 | `TOKEN_EXPIRED` | [auth.service.ts:365](../../../be/src/modules/auth/auth.service.ts#L365) `sessionExpired()` |

**④ 는 이미 잘 갈려 있다.** ②③③' 은 전부 "세션이 무효"라 프론트의 로그아웃 처리가 맞다. **① 만 성격이 다르다.**

> FE 요청 문서는 ③' 을 몰랐다. 결론은 바뀌지 않는다 — ③' 도 로그아웃이 맞는 상황이라 `unauthenticated()` 쪽에 남는다.

### 2-2. 응모 409 — FE 표에 없던 다섯째가 있다

| # | 원인 | 던지는 곳 | 현재 `message` |
|---|---|---|---|
| ⓐ | 추첨 완료 | [:287](../../../be/src/modules/raffle-events/raffle-entries.service.ts#L287) `assertOpen` | 이미 추첨이 끝난 이벤트입니다. |
| ⓑ | 시작 전 | [:295](../../../be/src/modules/raffle-events/raffle-entries.service.ts#L295) `assertOpen` | 아직 응모가 시작되지 않았습니다. |
| ⓒ | 마감 | [:303](../../../be/src/modules/raffle-events/raffle-entries.service.ts#L303) `assertOpen` | 응모가 마감된 이벤트입니다. |
| ⓓ | 멱등키가 **다른 내용**의 요청에 이미 쓰임 | [:335](../../../be/src/modules/raffle-events/raffle-entries.service.ts#L335) `assertSameRequest` | 이미 사용된 요청 식별자입니다. |
| **ⓔ** | **같은 요청을 동시에 두 번 보냄 (P2002)** | [:226](../../../be/src/modules/raffle-events/raffle-entries.service.ts#L226) | 이미 처리 중인 요청입니다. |

**ⓔ 는 FE 요청 문서에 없다. 그리고 지금 테스트도 없다** — `raffle-entries.service.spec.ts` · `raffle-entry.e2e-spec.ts` 어느 쪽에도 P2002 경로를 타는 케이스가 없다.

### 2-3. 같은 문제가 있는 나머지 두 경로

| 경로 | 원인 수 | 던지는 곳 |
|---|---|---|
| `POST /admin/raffle-events/{id}/draw` | **3** (FE 는 2 로 알고 있었다) | [raffle-draw.service.ts:268](../../../be/src/modules/raffle-events/raffle-draw.service.ts#L268) 추첨 완료 · [:276](../../../be/src/modules/raffle-events/raffle-draw.service.ts#L276) 마감 전 · [:192](../../../be/src/modules/raffle-events/raffle-draw.service.ts#L192) 동시 추첨 경합 |
| `GET /raffle-events/{id}/result` | 1 | [raffle-events.service.ts:219](../../../be/src/modules/raffle-events/raffle-events.service.ts#L219) 추첨 전 |

### 2-4. 컨벤션이 정해 둔 것

- `api_convention` §4 — **"HTTP 상태에서 역산하지 않고, 예외를 던지는 쪽이 직접 명시한다."** 지금 응모가 정확히 역산 상태다.
- §4 — **"아무도 던지지 않는 코드를 미리 넣지 않는다."** [envelope.ts:18](../../../be/src/common/swagger/envelope.ts#L18) 이 `enum: Object.values(ERROR_CODES)` 로 Swagger enum 을 만들고 **전 엔드포인트가 그것을 공유**하기 때문이다.
- §4 — **"인증 도메인의 이름은 `fe/src/features/auth/model/types.ts` 의 `AUTH_ERROR_CODES` 가 원본이다. 백엔드가 거기에 맞춘다."**
- §4 — **"다른 도메인은 그 도메인의 첫 티켓이 프론트와 맞춰서 정한다."** `ERROR_CODES` 에 `RAFFLE_*` 가 하나도 없으므로 이 티켓이 응모 도메인의 첫 코드다.
- §4 — 트랙별 접두사 규약은 **폐기됐다.** 접두사는 강제가 아니다.
- §4 — **"한번 배포한 코드는 의미 변경·재사용 금지."**

---

## 3. 무엇을 할 것인가

### 3-1. 새 코드 — 총 7개

**인증 도메인 (1)**

| 코드 | HTTP | 대체 대상 |
|---|---|---|
| `INVALID_CREDENTIALS` | 401 | ① `invalidCredentials()` 의 `UNAUTHORIZED` |

접두사를 붙이지 않는다. 같은 인증 도메인의 `SIGNATURE_INVALID` · `NONCE_EXPIRED` 가 접두사 없이 지어져 있고, FE 요청 문서의 제안 이름과도 같다.

**응모 도메인 (6)** — 접두사를 `RAFFLE_` 로 통일한다. 강제는 아니지만 이 티켓이 응모 도메인 코드를 6개 한꺼번에 만들므로 묶어 두는 편이 다음 사람에게 읽힌다.

| 코드 | HTTP | 쓰이는 곳 |
|---|---|---|
| `RAFFLE_NOT_OPENED` | 409 | ⓑ 투입: 시작 전 |
| `RAFFLE_CLOSED` | 409 | ⓒ 투입: 마감 |
| `RAFFLE_ALREADY_DRAWN` | 409 | ⓐ 투입: 추첨 완료 **+ 추첨: 이미 끝남 (재사용)** |
| `RAFFLE_REQUEST_ID_REUSED` | 409 | ⓓ 투입: 멱등키가 다른 내용에 쓰임 |
| `RAFFLE_ENTRY_IN_PROGRESS` | 409 | ⓔ 투입: 같은 요청 동시 전송 |
| `RAFFLE_NOT_CLOSED` | 409 | 추첨: 아직 마감 전 |
| `RAFFLE_NOT_DRAWN` | 409 | 결과: 아직 추첨 전 |

> `RAFFLE_CLOSED`(투입이 마감돼서 막힘)와 `RAFFLE_NOT_CLOSED`(마감이 안 돼서 추첨 못 함)는 방향이 반대인 다른 상황이다. 헷갈릴 이름이지만 각자 자기 경로에서만 나가고, 뜻은 정확하다.

**`CONFLICT` 와 `UNAUTHORIZED` 는 지우지 않는다.** 회원가입 중복 폴백([auth.service.ts:202](../../../be/src/modules/auth/auth.service.ts#L202))과 상태 코드 폴백([all-exceptions.filter.ts:27](../../../be/src/common/filters/all-exceptions.filter.ts#L27)·[:30](../../../be/src/common/filters/all-exceptions.filter.ts#L30))이 계속 쓴다.

### 3-2. ⓔ 를 나누는 것이 이 티켓에서 가장 값이 크다

지금 프론트의 소거법은 재조회 결과가 `OPEN` 이면 `describeRequestIdConflict()` 로 떨어진다([entryBlock.ts](../../../fe/src/features/raffle-events/lib/entryBlock.ts)). 그 문구는:

> "이 요청은 이미 **다른 내용으로** 처리되었습니다 / 화면을 새로 열고 다시 시도해 주세요"

ⓔ 는 **같은 내용을 동시에 두 번 보낸 것**이라, 잠시 뒤 같은 키로 재시도하면 앞선 엔트리가 그대로 성공으로 돌아온다. 지금은 사실과 다른 말을 하고, **화면을 새로 열게 해서 새 키를 만들게 한다.** ⓓ 와 ⓔ 가 갈리면 프론트가 "잠시 뒤 다시 시도해 주세요"로 정확히 안내할 수 있다.

### 3-3. 파일별 변경

**코드 (7 파일)**

| 파일 | 변경 |
|---|---|
| `be/src/common/errors/codes.ts` | 인증 블록에 `INVALID_CREDENTIALS` 1개, 응모 도메인 블록(신설)에 `RAFFLE_*` 6개. 각각 왜 갈랐는지 주석 |
| `be/src/modules/auth/auth.service.ts` | `invalidCredentials()` 의 첫 인자만 교체 (1줄) |
| `be/src/modules/raffle-events/raffle-entries.service.ts` | 5개 throw 의 코드 교체 |
| `be/src/modules/raffle-events/raffle-draw.service.ts` | 3개 throw 의 코드 교체 |
| `be/src/modules/raffle-events/raffle-events.service.ts` | 1개 throw 의 코드 교체 |
| `be/src/modules/auth/auth.controller.ts` | 로그인 401 `@ApiErrorEnvelope` 설명을 새 코드로 |
| `be/src/modules/raffle-events/*.controller.ts` | 투입·추첨·결과의 409 `@ApiErrorEnvelope` 설명을 원인별 코드 목록으로 |

**테스트 (6 파일)**

| 파일 | 변경 |
|---|---|
| `auth.service.spec.ts` | 로그인 실패 3개 케이스를 `INVALID_CREDENTIALS` 로. **두 실패의 code·message 동일 검사는 그대로 둔다** |
| `auth-login.e2e-spec.ts` | 로그인 실패 단언 1곳 교체. 로그아웃 401 단언은 `UNAUTHORIZED` 유지 |
| `raffle-entries.service.spec.ts` | ⓐⓑⓒⓓ 4개 케이스를 각 코드로. **ⓔ 케이스 신규 추가** |
| `raffle-draw.service.spec.ts` | 3개 케이스를 각 코드로 |
| `raffle-events.service.spec.ts` | 결과 조회 1개 케이스 |
| `raffle-entry.e2e-spec.ts` · `raffle-draw.e2e-spec.ts` · `raffle-result.e2e-spec.ts` | 단언 코드 교체 |

**문서 (1 파일)**

`docs/api_convention.md` §4 에 "응모 도메인 코드는 -514 가 정했다" 한 줄. §4 가 *"그 도메인의 첫 티켓이 정한다"* 라고만 하고 어느 티켓인지는 적지 않으므로, 다음 사람이 근거를 찾을 수 있게 남긴다.

---

## 4. 함정과 대응

### ⚠️ 함정 1 — 계정 열거 방지를 깨뜨리는 것

**무엇이 위험한가.** ① 은 사실 두 경로다 — 아이디가 없는 경우([auth.service.ts:235](../../../be/src/modules/auth/auth.service.ts#L235))와 비밀번호가 틀린 경우([:239](../../../be/src/modules/auth/auth.service.ts#L239)). 코드를 나누는 김에 이 둘도 나누고 싶어지는데, **나누면 응답만 보고 계정 존재 여부를 알 수 있게 된다.**

**근거.** 두 테스트가 이것을 지키고 있다.

- [auth.service.spec.ts:465-485](../../../be/src/modules/auth/auth.service.spec.ts#L465-L485) — "두 실패의 코드·상태·메시지가 완전히 같다"
- [auth-login.e2e-spec.ts:140-158](../../../be/test/auth-login.e2e-spec.ts#L140-L158) — `requestId` 만 빼고 봉투가 같아야 한다

[auth.service.ts:84](../../../be/src/modules/auth/auth.service.ts#L84) 의 `DUMMY_PASSWORD_HASH` 도 같은 목적(타이밍 공격 방어)이다.

**대응.** `invalidCredentials()` **팩토리 하나만** 고친다. 두 호출 지점은 건드리지 않는다. 위 두 테스트는 코드 이름만 바꾸고 **구조를 그대로 유지**해서, 나중에 누가 나누려 하면 걸리게 둔다.

### ⚠️ 함정 2 — Swagger enum 이 전 엔드포인트에 퍼진다

**무엇이 위험한가.** [envelope.ts:18](../../../be/src/common/swagger/envelope.ts#L18) 이 `enum: Object.values(ERROR_CODES)` 로 만들고 **모든 `@ApiErrorEnvelope` 가 그 스키마를 공유**한다. 코드를 7개 넣으면 로그인 API 문서에도 `RAFFLE_NOT_DRAWN` 이 뜬다.

**근거.** `codes.ts` 파일 주석과 `api_convention` §9-1 ②가 이미 같은 사고 유형을 경고했고, 그것이 에러 코드를 공유 패키지로 올리지 않기로 한 근거 중 하나였다.

**대응.** 이 구조 자체는 이 티켓의 범위가 아니다(바꾸려면 `ApiErrorBody` 를 엔드포인트별로 쪼개야 하고, 그건 전 컨트롤러를 건드리는 일이다). **실제로 던지는 7개만 넣고**, 각 `@ApiErrorEnvelope` 설명에 그 경로가 내는 코드를 적어 문서 쪽에서 좁힌다. 넓어지는 enum 은 결과 문서에 남은 위험으로 적는다.

### ⚠️ 함정 3 — 프론트 배포 순서

**무엇이 위험한가.** 프론트의 로그아웃 신호는 **`error.code` 가 아니라 `response.status === 401`** 로 판정한다([client.ts:139](../../../fe/src/app/api/client.ts#L139)). 즉 BE 가 코드를 바꿔도 프론트가 `skipUnauthorizedSignal` 을 켜 둔 동안은 아무 변화가 없다 — **BE 가 먼저 나가도 안전하다.**

반대로 **프론트가 플래그를 먼저 걷어내면 그때부터 로그인 실패가 다시 로그아웃을 부른다.**

**대응.** 결과 문서에 순서를 명시한다 — ① BE 머지 → ② FE 가 `INVALID_CREDENTIALS` 분기 추가 → ③ FE 가 플래그 제거. 응모 쪽은 프론트가 *"모르는 코드는 지금처럼 재조회로 떨어진다"* 고 명시했으므로 순서 제약이 없다.

### ⚠️ 함정 4 — ⓔ 경로에 테스트가 없다

**무엇이 위험한가.** P2002 분기([:220-231](../../../be/src/modules/raffle-events/raffle-entries.service.ts#L220-L231))는 지금 **어떤 테스트도 타지 않는다.** 코드를 바꿔도 아무것도 깨지지 않으므로, 잘못 바꿔도 알 수 없다.

**대응.** `raffle-entries.service.spec.ts` 에 케이스를 새로 만든다 — 선조회는 `null` 을 돌려주고 `raffleEntry.create` 가 `P2002` 를 던지게 해서, `RAFFLE_ENTRY_IN_PROGRESS` 가 나오고 **차감이 되감겼는지**(트랜잭션 롤백)까지 확인한다.

### ⚠️ 함정 5 — 추첨 경합(`updateMany count === 0`)을 어디에 넣을 것인가

[raffle-draw.service.ts:192](../../../be/src/modules/raffle-events/raffle-draw.service.ts#L192) 의 문구는 "이미 추첨이 완료되었거나 **진행 중**입니다" 로, 저장값 `DRAWN` 판정([:268](../../../be/src/modules/raffle-events/raffle-draw.service.ts#L268))보다 넓다. 뜻은 조금 다른데 **화면이 할 일은 같다**(목록 새로고침).

→ **열린 질문 1** 로 뺀다.

### ⚠️ 함정 6 — 이미 배포된 코드의 의미를 바꾸지 않기

`api_convention` §4 — *"한번 배포한 코드는 의미 변경·재사용 금지."* 이 작업은 `CONFLICT`·`UNAUTHORIZED` **에서 원인을 덜어내는** 것이지 그 코드의 뜻을 바꾸는 것이 아니다. 두 코드는 폴백 자리에 그대로 남으므로 위반이 아니다.

---

## 5. 검증

| 단계 | 확인 방법 |
|---|---|
| 1. 코드 상수 추가 | `pnpm typecheck` — `ERROR_CODES` 를 쓰는 자리가 전부 좁은 유니온이라 오타가 컴파일에서 걸린다 |
| 2. 인증 코드 교체 | `pnpm --filter be test -- auth.service.spec` — 로그인 실패 3개가 `INVALID_CREDENTIALS`, **두 실패의 봉투 동일성 검사가 계속 통과** |
| 3. 응모 코드 교체 | `pnpm --filter be test -- raffle` — 투입·추첨·결과 단위 테스트가 각 코드로 통과 |
| 4. ⓔ 신규 테스트 | 새 케이스가 `RAFFLE_ENTRY_IN_PROGRESS` 를 받고 차감이 되감겼는지 확인. **먼저 실패하는 것을 보고** 코드를 바꾼다 |
| 5. e2e | `pnpm test` — 실제 HTTP 응답 봉투의 `error.code` 확인 |
| 6. MR 직전 | `pnpm lint` · `pnpm typecheck` 각각 한 번 |

`pnpm depcruise` 는 돌리지 않는다 — 모듈 경계를 바꾸지 않는다(`codes.ts` 는 `common` 이고 이미 전 모듈이 의존한다).

---

## 6. 하지 않을 것

- **HTTP 상태 코드를 바꾸지 않는다.** 401·409 그대로다. 프론트가 명시적으로 요청하지 않았고, 바꾸면 상태만 보는 코드가 깨진다.
- **`message` 문구를 다듬지 않는다.** 프론트가 "지금 문구 그대로 좋다"고 했다. 코드 분리와 문구 변경을 한 커밋에 섞으면 무엇 때문에 화면이 바뀌었는지 알 수 없어진다.
- **로그인 실패의 두 경로(아이디 없음 / 비밀번호 틀림)를 나누지 않는다.** 함정 1.
- **프론트 코드를 건드리지 않는다.** `fe/` 는 다른 파트 영역이다. `skipUnauthorizedSignal` 제거·`entryBlock.ts` 매핑은 FE 티켓이다. **ⓔ 를 새로 알려 주는 것까지가 이 티켓의 몫**이고, 결과 문서에 적어 전달한다.
- **`ApiErrorBody` 의 전역 enum 구조를 고치지 않는다.** 함정 2. 별도 티켓감이다.
- **베팅·수령·인출의 코드를 손대지 않는다.** 그쪽은 이미 원인별로 갈려 있다.
- **`ERROR_CODES.CONFLICT` · `UNAUTHORIZED` 를 지우지 않는다.** 폴백으로 계속 쓰인다.

---

## 7. 열린 질문

### Q1. 추첨 경합에 별도 코드를 줄 것인가 (함정 5)

[raffle-draw.service.ts:192](../../../be/src/modules/raffle-events/raffle-draw.service.ts#L192) — 두 관리자가 동시에 추첨을 눌러 `updateMany` 가 0 행을 갱신한 경우.

| 안 | 내용 | 트레이드오프 |
|---|---|---|
| **A (권장)** | `RAFFLE_ALREADY_DRAWN` 재사용 | 코드가 하나 줄고, 관리자 화면이 할 일(목록 새로고침)이 같다. "진행 중"이라는 뜻이 코드 이름에서 사라진다 |
| B | `RAFFLE_DRAW_IN_PROGRESS` 신설 | 뜻이 정확하다. 관리자 전용 경로라 이 구분으로 프론트가 실제로 하는 일이 달라지지 않는다 |

**A 를 권한다** — 관리자 화면은 지금 서버 문구를 그대로 보여주고 있어, 코드를 나눠도 쓸 데가 없다. §4 의 *"아무도 던지지 않는 코드를 미리 넣지 않는다"* 와 같은 취지다.

### Q2. `docs/api_convention.md` 를 고칠 것인가

§4 가 *"다른 도메인은 그 도메인의 첫 티켓이 프론트와 맞춰서 정한다"* 라고만 하고 티켓 번호를 적지 않는다. 응모 도메인의 첫 티켓이 이것이므로 한 줄 남기는 것이 맞아 보이지만, **컨벤션 문서 수정은 범위를 넘는 판단일 수 있다.**

→ 남기는 쪽을 권한다. `codes.ts` 의 베팅 도메인 주석이 이미 같은 방식으로 `-185` 를 근거로 적어 두었다.

### Q3. 이름을 FE 에 먼저 확인받을 것인가

`api_convention` §4 는 **인증 도메인 코드의 정본이 프론트**(`AUTH_ERROR_CODES`)라고 못 박는다. 즉 `INVALID_CREDENTIALS` 는 원칙적으로 프론트가 정할 이름이다.

FE 요청 문서가 제안한 이름과 같으므로 **실질적 충돌은 없다.** 다만 프론트가 `AUTH_ERROR_CODES` 에 그 이름을 추가해야 정본이 맞춰진다 — 결과 문서에 전달 사항으로 적는다.
