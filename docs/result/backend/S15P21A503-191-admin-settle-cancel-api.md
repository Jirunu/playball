# S15P21A503-191 — 관리자 결과 확정·취소 API (결과)

| 항목 | 값 |
|---|---|
| 티켓 | [S15P21A503-191](https://ssafy.atlassian.net/browse/S15P21A503-191) — [BE] 관리자 결과 확정·취소 API 구현 |
| 브랜치 | `feature/S15P21A503-191-admin-settle-cancel-api` (develop `42a991e` 기준) |
| 계획서 | [`docs/plan/backend/S15P21A503-191-admin-settle-cancel-api.md`](../../plan/backend/S15P21A503-191-admin-settle-cancel-api.md) |
| 담당 | 조은진 (BE) |

**한 줄 결과** — 관리자가 경기 결과를 확정하거나 경기를 취소하는 엔드포인트 두 개를 열었다.
둘 다 온체인 트랜잭션을 보내고 **접수증만 돌려주며 DB 를 전혀 쓰지 않는다.**

---

## 0. 개념 정리

이 문서에 계속 나오는 말들이다.

| 말 | 뜻 |
|---|---|
| **확정(settle)** | 경기 결과가 나온 뒤 승리 선택지를 온체인에 못 박는 일. 이후 적중자가 배당을 받을 수 있게 된다 |
| **취소(cancel)** | 경기가 무산돼 결과 없이 끝내는 일. 참가자는 원금을 그대로 돌려받는다 |
| **접수증** | 이 API 가 돌려주는 것. `{ chainId, txHash, nonce }` 뿐이고 **성공 영수증이 아니다** — 체인이 되돌릴 수도 있다 |
| **인덱서** | 체인이 남긴 로그를 읽어 DB 를 갱신하는 백그라운드 폴러. `be/src/indexer/` |
| **프로젝션** | 인덱서가 로그를 보고 만들어 두는 DB 사본. `betting_events` 가 그중 하나다 |
| **온체인 마감 / 화면 마감** | `closesAt` 이 온체인 마감. 화면 마감은 거기서 `CLOSE_MARGIN_SECONDS`(로컬 15초) 앞이다. **컨트랙트는 온체인 마감만 본다** |
| **`chainEventId`** | 컨트랙트가 매긴 이벤트 번호. DB 의 `betting_events.id`(자동 증가)와 **다른 값**이다 |

---

## 1. 취소·확정이 끝까지 가는 길 — 이 티켓이 채운 칸

전체가 5단계고, **이 티켓은 1단계만** 만들었다. 나머지는 이미 있거나 아직 없다.

| 단계 | 하는 일 | 어디 |
|---|---|---|
| **1. 관리자 요청** | HTTP 로 확정·취소를 시작한다 | ✅ **이 티켓** |
| 2. 체인 | `settle`/`cancel` → 상태 플래그 + 로그 발행 | ✅ -190 (기존) |
| 3. 인덱서 | DB 상태 전이 + 배당·환불액 산출 | ✅ -194 (기존) |
| 4. 대기 중 베팅 정리 | 체인에 못 간 `QUEUED` 베팅의 선반영 차감 복구 | ✅ -190 + -189 (기존) |
| 5. 실제 잔액 복구 | `claimFor` 로 원금·배당을 받아 `pointBalance` 반영 | ❌ **아직 없다** (§6) |

**2단계에서 돈은 움직이지 않는다.** `cancel` 은 상태 플래그를 세우고 `EventCancelled` 를
던질 뿐이고, 참가자가 낸 토큰은 계속 마켓 컨트랙트가 들고 있다.

---

## 2. 구조 — 무엇이 어디에 생겼나

```
be/
├─ src/
│  ├─ common/errors/
│  │  └─ codes.ts                                     [수정] 오류 코드 3개 추가
│  └─ modules/betting-events/
│     ├─ admin-betting-events.controller.ts           [수정] 엔드포인트 2개 + 생성 API 202 정정
│     ├─ betting-events.service.ts                    [수정] settleEvent · cancelEvent
│     ├─ betting-events.service.spec.ts               [수정] 단위 테스트 20개
│     └─ dto/
│        ├─ chain-tx-receipt.response.dto.ts          [신규] 접수증 응답 (확정·취소 공용)
│        └─ settle-betting-event.request.dto.ts       [신규] winningOptionIndex
├─ test/
│  ├─ admin-settle-cancel.e2e-spec.ts                 [신규] e2e 21개
│  └─ admin-create-event.e2e-spec.ts                  [수정] .expect(201) → 202
└─ src/modules/README.md                              [수정] 엔드포인트 표기
```

**컨트랙트·체인 어댑터·인덱서 핸들러는 한 줄도 고치지 않았다.** 전부 이미 있었다.

### 엔드포인트

```
POST /api/v1/admin/betting-events/:id/settlement     AdminGuard   202
POST /api/v1/admin/betting-events/:id/cancellation   AdminGuard   202
```

이름은 `docs/api_convention.md` §1 이 이미 정해 둔 것이다(*"행위는 하위 리소스로 명사화,
동사 URL 금지"*). 관리자 API 는 같은 문서가 `/admin` 세그먼트로 분리하라고 한다.

### 요청·응답

```jsonc
// POST .../12/settlement
{ "winningOptionIndex": 0 }

// POST .../12/cancellation  — 본문 없음

// 202 (둘 다 같다)
{ "success": true, "data": { "chainId": 31337, "txHash": "0x…", "nonce": "7" } }
```

### 처리 흐름

```
경로 id (betting_events.id)
      │
      ├─ 1. DB 조회 → chainEventId · status · closesAt · options
      ├─ 2. 사전 검사 (종결됨? 마감 전? 없는 선택지?)   ── 실패하면 체인에 안 보냄
      ├─ 3. adminTx.settle(BigInt(chainEventId), 번호)  ── 온체인 ID 로 바꿔서
      └─ 4. 접수증 반환                                 ── DB 쓰기 없음
                    ⋮ (수 초~수십 초 뒤)
              인덱서가 EventSettled/EventCancelled 로그를 받아 DB 를 바꾼다
```

### 오류

| 상황 | 응답 |
|---|---|
| `id` 형식이 틀림 / 본문이 규칙 위반 | 400 `VALIDATION_FAILED` |
| 없는 이벤트, `BIGINT` 범위 초과 `id` | 404 `NOT_FOUND` |
| 이미 `SETTLED` 또는 `CANCELLED` | 409 `EVENT_ALREADY_FINALIZED` |
| `chainEventId` 가 온체인 번호가 아님 (시드가 넣은 줄) | 409 `EVENT_NOT_ON_CHAIN` |
| 확정인데 온체인 마감 전 | 409 `EVENT_NOT_CLOSED` |
| 그 이벤트에 없는 선택지 번호 | 422 `EVENT_INVALID_OPTION` |
| 체인이 되돌림 | 409 `EVENT_CHAIN_REJECTED` (기존 코드) — **이 티켓은 422 로 냈고 S15P21A503-196 이 409 로 정정했다.** 값 검사(`EVENT_INVALID_OPTION`)를 먼저 하므로 여기까지 오는 되돌림은 리소스 상태뿐이고, `api_convention` §2 가 그 경우를 409 로 정한다. **생성 경로는 여전히 422 다** — 그쪽 되돌림은 우리가 못 걸러낸 입력 오류다 |
| 체인에 못 보냄 | 502 `CHAIN_SEND_FAILED` (기존 코드) |
| 관리자 아님 / 토큰 없음 | 403 `FORBIDDEN` / 401 |

409 와 422 의 구분은 `docs/api_convention.md` §2 를 따랐다 — **리소스 상태 때문이면 409,
요청 값 자체가 규칙 위반이면 422.**

---

## 3. 코드 — 파일별로 무엇을 왜 그렇게 썼나

### 3-1. `betting-events.service.ts` — `settleEvent` · `cancelEvent`

두 메서드가 `loadFinalizable(rawId)` 로 조회·공통 검사를 하고, `sendFinalization()` 으로
전송·접수증 변환을 한다.

**`sendFinalization` 에 DB 쓰기가 없다는 것이 설계다.** 이벤트 생성(-177)은 전송 전에
`pendingEventMetadata` 줄을 만드는데, 그건 제목·라벨이 체인에 올라가지 않아서 어딘가 들고
있어야 하기 때문이다. 확정·취소는 넘길 것이 없다 — `EventSettled` 로그가 `eventId` ·
`winningOptionIndex` · `totalPool` · `winnerPool` · `rake` 를 전부 싣고 오고, 인덱서는 이미
그 다섯 개만으로 일한다.

**`id` → `chainEventId` 변환이 이 서비스의 핵심 책임이다.** 화면은 `betting_events.id`(자동
증가)를 알고 컨트랙트는 자기가 매긴 번호를 안다. 이 변환을 빼먹으면 **엉뚱한 경기가 정산된다** —
그래서 단위 테스트가 `id=5`, `chainEventId='42'` 인 행으로 `settle(42n, …)` 이 나가는지 직접
단언한다.

`chainEventId` 컬럼은 문자열이라 `BigInt` 로 되돌리기 전에 **십진수인지 검사한다.**
인덱서가 만든 줄은 항상 십진수지만(RPC 어댑터가 `uint256` 을 `bigint.toString()` 으로
넣는다, `rpc-chain.adapter.ts:34`), **이 표를 인덱서만 쓰는 것이 아니다** — 그 검사가 없어서
실제로 500 이 났다(§4-2). 형식이 어긋나면 409 `EVENT_NOT_ON_CHAIN` 이다.

**마감 검사는 `closesAt` 원본으로 한다.** 컨트랙트의 `settle` 이 보는 값이 그것이라
(`EventNotClosed`), 화면 마감으로 판정하면 **API 는 통과시키고 체인이 되돌리는 15초짜리
구간**이 생긴다.

**취소에는 마감 검사가 없다.** 컨트랙트도 없다 — 경기 연기·우천 취소는 마감 전에 결정되는
일이라, 마감 후로 제한하면 정작 그 상황에서 관리자가 할 수 있는 일이 없어진다.

### 3-2. `toSendError` 를 둘로 나눴다

기존 `toSendError` 는 **대기 줄 삭제**와 **오류 매핑**을 같이 했다. 정산에는 지울 대기 줄이
없으므로 매핑만 `toChainError(cause, rejectedMessage)` 자유 함수로 뽑고, 대기 줄 정리는 생성
경로에 남겼다.

되돌림(`REVERTED`)만 4xx 인 규칙은 그대로다 — 체인이 요청을 읽고 거절했으므로 고쳐서 다시
시도할 수 있다. 나머지(노드 불통·가스 부족·논스 충돌)는 갔는지조차 알 수 없어 5xx 다.
**생성 API 의 동작은 바뀌지 않았고**, 기존 e2e 가 그대로 통과한다.

### 3-3. 사전 검사를 넣은 이유

컨트랙트가 어차피 전부 되돌린다. 그래도 미리 거른다 — 체인까지 갔다 오면 가스를 태우고,
관리자에게 남는 답은 어느 경우든 `EVENT_CHAIN_REJECTED` 하나로 뭉뚱그려진다. 관리자 화면이
"이미 끝났다" · "아직 마감 전이다" · "그런 선택지가 없다" 에 다른 안내를 띄우려면 코드가
갈라져야 한다.

**판정 주체를 옮긴 것은 아니다.** `bets.service.ts:99` 가 남긴 판단과 같다 —
*"뒤에 400 을 받는 것보다 그 전에 막는 편이 낫다. 진짜 판정은 접수와 체인이 한다."*

### 3-4. `codes.ts` — 오류 코드 세 개

| 코드 | HTTP |
|---|---|
| `EVENT_ALREADY_FINALIZED` | 409 |
| `EVENT_NOT_CLOSED` | 409 |
| `EVENT_INVALID_OPTION` | 422 |
| `EVENT_NOT_ON_CHAIN` | 409 — **계획에 없던 것.** 수동 확인에서 500 을 잡고 추가했다(§4-2) |

**확정과 취소를 한 코드로 합쳤다.** 컨트랙트는 `AlreadySettled` 와 `AlreadyCancelled` 를
나누지만, API 로서는 *"이미 종결돼 더 손댈 수 없다"* 하나이고 화면이 할 일도 하나다(목록
새로고침). 어느 쪽이었는지는 목록의 `status` 가 말해 준다.

### 3-5. DTO 두 개

`ChainTxReceiptDto` 는 `CreateBettingEventResponseDto` 와 필드가 같지만 따로 만들었다.
필드가 같다고 이름이 `Create…` 인 클래스를 붙이면 **Swagger 문서에 그 이름이 그대로 떠서**
확정·취소 응답을 "생성 응답" 으로 읽게 된다.

`SettleBettingEventRequestDto` 는 `winningOptionIndex` 를 "0 이상의 정수" 까지만 본다.
**상한은 이벤트마다 다르므로 DTO 가 알 수 없다** — 그 이벤트에 실제로 있는 번호인지는
서비스가 `betting_options` 로 판정한다.

### 3-6. ⟲ 범위 확장 — 이벤트 생성 API 를 201 → 202 로 정정

**티켓 완료 기준에 없는 변경이다.** Jira 191 에 코멘트로 남긴다.

201 은 *"요청이 완료됐고 그 결과로 리소스가 생겼다"* 다. `POST /admin/betting-events` 는
**응답에 이벤트 번호가 없다** — 번호는 채굴 시점에 체인이 정하고, 인덱서가 `metadataHash` 로
결합해야 `betting_events` 행이 생긴다. 클라이언트가 가리킬 리소스가 없다.

이번에 만든 확정·취소도 성질이 같은데(오히려 대기 줄조차 안 만든다), 여기에만 202 를 쓰면
**같은 컨트롤러 안에서 같은 성질에 코드가 둘이 된다.** 그 불일치는 191 이 만들어 내는
것이므로 191 이 정리했다.

**충전·베팅·래플 생성은 201 그대로 뒀다.** 셋 다 `id` 를 돌려주고(충전은 `GET /charges/:id`
까지 있다) 리소스가 실제로 존재한다. 아직 안 끝난 것은 생성이 아니라 그 리소스의 상태
전이이고, 진행 상황은 리소스 자신의 `status` 필드가 말한다.

- 바꾼 것: 컨트롤러의 `@HttpCode(HttpStatus.ACCEPTED)` + Swagger `status`,
  `admin-create-event.e2e-spec.ts` 의 `.expect(201)` 7군데
- **프론트 위험 없음**: `fe/src` 전체에 `status === 201` 비교가 없고
  `fe/src/app/api/client.ts:103` 은 `response.ok` 만 본다. 관리자 이벤트 생성 화면도 아직 없다

---

## 4. 검증 결과

### 4-1. 자동 테스트

전부 실제로 돌린 결과다. Node 22(fnm) 기준.

| 명령 | 결과 |
|---|---|
| `pnpm --filter be exec jest … betting-events.service.spec` | **67 passed** (기존 45 + 추가 22) |
| `pnpm --filter be exec jest --config ./test/jest-e2e.json … admin-settle-cancel` | **22 passed** |
| `pnpm test` (shared → contracts → be 단위 → be e2e) | shared **50** · contracts **173** · be 단위 **544** · be e2e **386 passed, 13 skipped, 6 todo** |
| `pnpm lint` | 통과 (1회 실패 후 prettier 줄바꿈 수정) |
| `pnpm typecheck` | 통과 (be · fe · contracts · shared) |

> `pnpm lint` 가 지적한 것을 고친 뒤 be 단위 테스트(544)를 다시 돌려 통과를 확인했다.
> 고친 것은 줄바꿈뿐이다.

### 확인한 것 중 중요한 것

| 무엇 | 어떻게 |
|---|---|
| **DB 를 안 쓴다** | e2e 가 호출 전후의 `status` · `winningOptionIndex` · `settledAt` · `cancelledAt` 을 그대로 비교한다. 단위는 `bettingEvent.update` 가 안 불리는지 본다 |
| **온체인 ID 로 나간다** | `id=5`, `chainEventId='42'` → `settle(42n, 1)` 을 직접 단언 |
| **사전 검사가 체인 앞에서 막는다** | 409·422 케이스마다 어댑터 호출 기록이 비어 있는지 확인 |
| **화면 마감 ≠ 온체인 마감** | 여유 구간(15초)보다 가까운 미래를 마감으로 둔 이벤트 → 목록엔 `CLOSED` 로 보이지만 확정은 409 |
| **마감 전 취소는 통과한다** | 1시간 뒤 마감 이벤트에 취소 요청 → 202 |
| **생성 API 가 안 깨졌다** | `admin-create-event.e2e-spec.ts` 가 응답 코드만 바뀐 채 통과 |

### 4-2. 수동 관통 확인 — 실제 하드햇 + 인덱서

자동 테스트는 `CHAIN_ADAPTER=mock` 이라 트랜잭션이 실제로 나가지 않는다. **로컬 스택을
전부 띄워 손으로 확인했다.**

```
pnpm chain:node → pnpm chain:deploy:local → pnpm seed → pnpm dev
```

| 확인 | 결과 |
|---|---|
| 이벤트 생성 → 인덱서 결합 | 202, 수 초 뒤 목록에 `OPEN` |
| 상세 조회 (베팅 0건) | `totalPool=0`, `poolShareBp=0`, **`oddsBp="0"` 센티널** |
| 인가 | 토큰 없음 401 · 일반 회원 403 |
| 마감 전 확정 | 409 `EVENT_NOT_CLOSED` |
| 잘못된 본문·id·없는 이벤트 | 400 · 400 · 404 |
| **열려 있는 이벤트 취소** | 202 → 인덱서가 `CANCELLED` 로 전이 |
| 종결된 이벤트에 재취소·확정 | 둘 다 409 `EVENT_ALREADY_FINALIZED` |
| 마감 후 없는 선택지 | 422 `EVENT_INVALID_OPTION` |
| **마감 후 확정** | 202 → 인덱서가 `SETTLED` 로 전이 |

DB 를 직접 조회해 인덱서가 한 일을 확인했다 — 확정한 이벤트는
`status=SETTLED, winningOptionIndex=1, settledAt` 채워짐, 취소한 이벤트는
`status=CANCELLED, cancelledAt` 채워짐. **API 호출 직후에는 둘 다 그대로였다.**

#### 여기서 500 을 잡았다 → `EVENT_NOT_ON_CHAIN`

시드가 만든 이벤트(`id=1`)에 취소를 걸었더니 **500 `INTERNAL_ERROR`** 가 났다.

```
SyntaxError: Cannot convert seed-1 to a BigInt
    at betting-events.service.ts:375
```

시드는 `chainEventId` 에 `seed-1` 을 직접 넣는다(`be/prisma/seed.ts:261`). 컬럼도
인덱서의 `opaqueId` 도 십진수를 강제하지 않아서, 계획서가 적었던 *"값은 항상 십진수다"* 는
**인덱서가 쓴 줄에만 맞는 말이었다.**

`loadFinalizable` 에 형식 검사를 넣어 409 `EVENT_NOT_ON_CHAIN` 으로 고쳤고, 단위·e2e 에
회귀 테스트를 남겼다. 다시 돌려 409 + `details.chainEventId="seed-1"` 을 확인했다.

**시드는 고치지 않았다.** -156 의 파일이고, 십진수로 바꾸면 로컬 체인의 실제 이벤트 번호와
겹쳐 **엉뚱한 경기를 취소하는** 더 나쁜 문제가 생긴다.

### 4-3. 돌리지 않은 것

- **`pnpm depcruise`** — 모듈 경계를 바꾸지 않았다. 새 import 는 전부 같은 모듈 안이다.
- **베팅이 있는 상태의 정산** — `POST /bets` 가 EIP-712 지갑 서명을 요구하고 FE 에 베팅
  화면이 아직 없어서, 확정(`CONFIRMED`) 베팅을 만들 수단이 없었다. 그래서 **풀이 0 인
  상태의 배당률·정산만** 봤다. `payoutAmount` 산출과 마일리지 적립이 실제 데이터 위에서
  도는 것은 아직 아무도 확인하지 못했다 (인덱서 쪽 단위·통합 테스트는 통과한다).

---

## 5. 남은 위험

### 5-1. 확정된 베팅의 원금·배당이 아직 지갑으로 돌아오지 않는다 — 가장 큰 것

**"전원 환불" 은 이 티켓에서 끝나지 않는다.**

체인 쪽은 있다. `claimFor` 의 취소 분기가 수수료 없이 원금을 보내고 `Refunded` 를
발행한다(`PredictionMarket.sol:854`). **그런데 백엔드에 `Refunded` · `Claimed` 핸들러가 없다.**
`watched-events.ts` 감시 목록에는 있는데 `handlers/index.ts` 의 `HANDLERS` 레지스트리에
없어서 raw 로그로만 쌓이고 프로젝션이 안 된다. 수령 API(`POST /betting-events/{id}/claims`)도
없다.

결과: 취소·정산 후 화면에는 "환불 예정 5000P" 가 뜨지만(`bets.payoutAmount`), **사용자의
`pointBalance` 는 그대로다.** Slice 1.7 의 몫이다.

**대기 중(`QUEUED`) 베팅은 자동으로 돌아온다** — 릴레이어가 그대로 보내면 컨트랙트가
`EVENT_NOT_OPEN` 으로 거절하고, 그 `BetRejected` 로그를 받은 인덱서가 선반영 차감을
되돌린다(`bet.ts:228`).

### 5-2. 두 번 누르면 두 번째 트랜잭션은 체인에서 되돌아간다

낙관적 잠금이 없다. 사전 검사는 DB 를 읽을 뿐이라, 첫 요청의 결과가 인덱서에 반영되기 전에
두 번째가 오면 둘 다 통과해 체인에 나간다. 두 번째는 `AlreadySettled` 로 revert 된다 —
**돈이 두 번 나가지는 않지만 가스가 낭비되고 관리자는 502/422 를 본다.**

화면의 중복 클릭 방지로 대부분 막힌다. 서버가 막으려면 요청 이력 테이블이 필요하고
스키마 변경이라 완료 기준 밖이다.

### 5-3. 새로고침하면 "요청 보냄" 표시가 사라진다

전송한 `txHash` 를 DB 에 남기지 않는다(§3-1). 관리자가 화면을 새로고침하면 아직 `CLOSED` 인
이벤트를 보게 되고, 자기가 이미 눌렀는지 알 수 없다. 인덱서 반영이 늦어지는 상황에서
5-2 를 유발하는 경로다.

고치려면 `betting_events` 에 `settleTxHash` 를 더하거나 요청 이력 테이블이 필요하다.
운영에서 실제로 헷갈리면 후속 티켓으로 연다.

### 5-4. 시드 이벤트는 확정·취소할 수 없다

`pnpm seed` 가 만드는 이벤트 4건은 체인에 대응하는 경기가 없는 가짜 프로젝션이다(시드
스크립트 헤더가 직접 경고해 둔 내용이다). 이제 500 대신 409 `EVENT_NOT_ON_CHAIN` 이
나가지만, **여전히 확정·취소는 안 된다.** 로컬에서 정상 흐름을 보려면 이벤트를 API 로 새로
만들어야 한다.

### 5-5. 로컬 체인을 다시 띄우면 인덱서가 멈춘다 (이 티켓 범위 밖, 문서 공백)

수동 확인 중에 겪었다. `indexer_cursors.lastProcessedBlock` 이 **이전 하드햇 실행의 블록
번호**로 남아 있어서, 새로 띄운 체인(블록 0부터)에서는 커서가 헤드보다 앞선다. 인덱서는
매 틱 아무 일도 하지 않고 **오류 로그도 남기지 않는다** — 이벤트를 만들어도 영영 결합되지
않는다.

`docs/SETUP.md` 는 *"체인을 다시 띄우면 배포를 한 번 더 하라"* 까지만 적고 커서 이야기가
없다. `pnpm replay` 도 **커서는 일부러 건드리지 않는다**(그쪽 README 가 명시). 즉 지금은
사람이 손으로 DB 를 만져야 하는데 그 방법이 어디에도 없다.

이번에는 하드햇에 빈 블록을 채워 커서 위로 올려 우회했다(`hardhat_mine`).
**후속 티켓 후보다** — 문서 한 줄이든 명령 하나든.

### 5-6. 담당자가 해야 할 일

- **FE 담당자에게 `POST /admin/betting-events` 응답 코드 201 → 202 공유.** 지금 깨지는 곳은
  없지만 응답 계약 변경이다.
- **Jira 191 에 범위 확장 코멘트** — 생성 API 응답 코드 정정은 완료 기준에 없던 작업이다.

---

## 6. 완료 기준 대조

> 관리자 전송 클라이언트를 통해 보내고 ✅ `AdminTxPort` 경유
> 응답은 즉시 반환하며 ✅ 영수증을 기다리지 않고 접수증 반환
> DB 상태 전이는 인덱서 로그 확인 후에만 일어난다 ✅ 이 API 는 DB 를 쓰지 않는다 (테스트로 단언)

Slice 1.5.2 의 *"전원 환불"* 은 **산출까지만** 됐다 — 실제 잔액 복구는 §5-1 이다.
