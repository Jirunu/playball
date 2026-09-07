# S15P21A503-191 — 관리자 결과 확정·취소 API (계획)

| 항목 | 값 |
|---|---|
| 티켓 | [S15P21A503-191](https://ssafy.atlassian.net/browse/S15P21A503-191) |
| 제목 | [BE] 관리자 결과 확정·취소 API 구현 |
| 브랜치 | `feature/S15P21A503-191-admin-settle-cancel-api` (develop `42a991e` 기준) |
| 담당 | 조은진 (BE) |
| 상위 에픽 | [S15P21A503-94](https://ssafy.atlassian.net/browse/S15P21A503-94) — [DEV] 1.5 관리자가 결과를 확정한다 |
| 원본 스토리 | [S15P21A503-136](https://ssafy.atlassian.net/browse/S15P21A503-136) — Slice 1.5.1 관리자가 결과를 확정한다<br>[S15P21A503-137](https://ssafy.atlassian.net/browse/S15P21A503-137) — Slice 1.5.2 이벤트를 취소하고 전원 환불한다 |

**완료 기준 (티켓 원문)**

> Slice 1.5.1, 1.5.2. 관리자가 확정과 취소를 요청하는 API를 만든다. 완료 기준: 관리자 전송
> 클라이언트를 통해 보내고 응답은 즉시 반환하며, DB 상태 전이는 인덱서 로그 확인 후에만
> 일어난다.

---

## 1. 왜 이 작업이 필요한가

**1.5 에픽에서 양쪽 끝은 이미 있고, 가운데가 비어 있다.**

- 체인 쪽 — `PredictionMarket.settle(eventId, winningOption)` · `cancel(eventId)` 가 있다
  ([S15P21A503-190](https://ssafy.atlassian.net/browse/S15P21A503-190), 완료).
- 전송 쪽 — `AdminTxPort.settle()` · `cancel()` 이 선언돼 있고 RPC·Mock 어댑터 둘 다 구현돼
  있다 (`be/src/clients/chain/adapters/rpc-admin-tx.adapter.ts:162,172`).
- 수신 쪽 — 인덱서가 `EventSettled` · `EventCancelled` 로그를 받아 DB 를 전이시킨다
  ([S15P21A503-194](https://ssafy.atlassian.net/browse/S15P21A503-194), `be/src/indexer/handlers/settle.ts`).

**없는 것은 그 셋을 잇는 HTTP 엔드포인트 하나뿐이다.** 지금은 관리자가 정산을 시작할 방법이
없어서, 경기가 끝나도 `SETTLED` 로 갈 길이 하드햇 콘솔밖에 없다. 이 티켓이 그 간극을 메운다.

**이 티켓은 "DB 를 바꾸는 API" 가 아니다.** 티켓 완료 기준이 못 박은 대로, 여기서 하는 일은
**체인에 트랜잭션을 던지고 접수증을 돌려주는 것까지**다. `betting_events.status` 를
`SETTLED`/`CANCELLED` 로 바꾸는 것은 **인덱서만** 한다(이미 구현됨). 이벤트 생성
(-177)이 잡은 것과 같은 모양이다.

---

## 2. 취소 한 건이 끝까지 가는 길 — 5단계

이 티켓이 어디를 채우고 무엇을 채우지 않는지 정확히 하기 위해 전체를 적는다. 확정도 같은 모양이다.

| 단계 | 하는 일 | 상태 |
|---|---|---|
| **1. 관리자 요청** | HTTP 로 취소를 시작한다 | ❌ **이 티켓** |
| **2. 체인** | `cancel(eventId)` → `state = CANCELLED`, `emit EventCancelled` | ✅ -190 |
| **3. 인덱서** | `handleEventCancelled` → DB 상태 전이 + 환불액 산출 | ✅ -194 |
| **4. 대기 중 베팅 정리** | 아직 체인에 못 간 `QUEUED` 베팅의 선반영 차감 복구 | ✅ -190 + -189 |
| **5. 실제 잔액 복구** | `claimFor` 로 원금을 받아 DB `pointBalance` 에 반영 | ❌ **Slice 1.7, 별 티켓** |

### 2단계 — 체인은 돈을 움직이지 않는다

`PredictionMarket.cancel()` 은 관리자 확인 → 존재 확인 → 종결 상태 확인만 하고 플래그를 세운
뒤 로그를 던진다. **참가자가 낸 토큰은 계속 마켓 컨트랙트가 들고 있다.** 마감 검사가 없어
열려 있는 이벤트도 취소된다(§7-4).

### 3단계 — 인덱서가 하는 것과 하지 않는 것

`handleEventCancelled` (`be/src/indexer/handlers/settle.ts:140`)

- `chainEventId` 로 이벤트를 찾는다. 없으면 경고 후 스킵(원장 순서 지연)
- 이미 `SETTLED` 면 스킵 — 상호 배타 방어
- `status = CANCELLED`, `cancelledAt = now()`
- **`CONFIRMED` 베팅 전부 `payoutAmount = amount`** — 수수료 없이 원금 전액

⚠️ **`user.pointBalance` 는 건드리지 않는다.** `payoutAmount` 는 "받을 수 있는 금액" 표시일
뿐이다.

### 4단계 — 열려 있을 때 취소하면 생기는 것

취소 순간 아직 체인에 안 간 `QUEUED` 베팅들이 있다. 이 사람들은 접수할 때 **이미 포인트가
선반영 차감**된 상태다.

```
QUEUED 베팅 → 릴레이어가 그대로 배치 전송
           → _checkBet: state != OPEN  →  EVENT_NOT_OPEN 거절
           → emit BetRejected
           → handleBetRejected: status=REJECTED + pointBalance 증액 복구 ✅
```

인덱서가 `CANCELLED` 를 반영하기 전에 들어오는 **새 베팅 요청**도 같다. API 는 DB 가 아직
`OPEN` 이라 통과시키지만 체인이 거절하고 같은 경로로 환불된다. **자기 치유한다.**

컨트랙트 주석이 이 검사가 **`CANCELLED` 때문에 존재한다**고 명시해 두었다
(`PredictionMarket.sol:1240`) — 환불 산출이 `EventCancelled` 도착 시점에 **한 번만** 돌기
때문에, 그 뒤 확정된 베팅은 `payoutAmount` 가 영영 빈다는 이유다.

### 5단계 — 여기가 끊겨 있다

체인 쪽은 있다. `claimFor` 의 `CANCELLED` 분기가 수수료 없이 원금을 보내고 `Refunded` 를
발행한다 (`PredictionMarket.sol:854`).

**백엔드에 `Refunded` · `Claimed` 핸들러가 없다.** `watched-events.ts` 감시 목록에는 있는데
`handlers/index.ts` 의 `HANDLERS` 레지스트리에 없어서 **raw 로그로만 쌓이고 프로젝션이 안
된다.** 수령 API(`POST /betting-events/{id}/claims`)도 없다.

> ⚠️ **그래서 "전원 환불" 은 이 티켓에서 끝나지 않는다.** 4단계(대기 중 베팅)는 자동으로 되고,
> 5단계(확정 베팅)는 `Refunded` 핸들러 + 수령 API 가 있어야 닫힌다. 결과 문서에 남은 위험으로
> 명시한다.

---

## 3. 현재 상태

### 있는 것

| 위치 | 내용 |
|---|---|
| `contracts/contracts/PredictionMarket.sol` | `settle(uint256,uint8)` · `cancel(uint256)` 와 revert 사유들 (§4-4 표) |
| `be/src/clients/chain/admin-tx.port.ts` | `settle(eventId: bigint, winningOption: number)` · `cancel(eventId: bigint)` → `SentTx`, `AdminTxError` |
| `.../adapters/rpc-admin-tx.adapter.ts` · `mock-admin-tx.adapter.ts` | 두 메서드 구현 완료. **손댈 필요 없다** |
| `be/src/indexer/handlers/settle.ts` | `handleEventSettled` · `handleEventCancelled` |
| `be/src/modules/betting-events/admin-betting-events.controller.ts` | `AdminGuard` + `@ApiBearerAuth()` 로 묶인 관리자 컨트롤러 |
| `.../betting-events.service.ts` `createEvent()` | **선례** — 전송 후 즉시 반환, `AdminTxError` → 422/502 매핑 (`toSendError`) |
| `.../dto/create-betting-event.response.dto.ts` | `{ chainId, txHash, nonce }` 접수증 응답 모양 |
| `.../dto/betting-event-id.param.dto.ts` | 경로 파라미터 `id` 형식 검증 (`^[1-9]\d*$`) |
| `be/prisma/schema.prisma` | `betting_events.chainEventId`(String, UNIQUE) · `status` · `closesAt` · `betting_options.optionIndex` |
| `docs/api_convention.md` §1 | `POST /betting-events/{id}/settlement` · `/cancellation` 을 **이미 이름까지 정해 두었다** |

### 없는 것

- 엔드포인트 두 개
- 서비스 메서드 `settleEvent()` · `cancelEvent()`
- 요청 DTO (`winningOptionIndex`)와 접수증 응답 DTO
- 정산·취소용 오류 코드 (§7-2)

---

## 4. 무엇을 할 것인가

### 4-1. 엔드포인트

```
POST /api/v1/admin/betting-events/:id/settlement    AdminGuard   202
POST /api/v1/admin/betting-events/:id/cancellation  AdminGuard   202
```

`docs/api_convention.md` §1 이 정해 둔 이름 그대로다(*"행위는 하위 리소스로 명사화, 동사 URL
금지"*). 관리자 API 는 같은 문서가 `/admin` 세그먼트로 분리하라고 한다.

**`:id` 는 `betting_events.id`** — 관리자 목록(`GET /admin/betting-events`)과 상세가 내려주는
그 값이다. 온체인 ID(`chainEventId`)는 화면이 모르는 값이라 요구하지 않고, 서버가 조회해서
바꾼다. 기존 `BettingEventIdParamDto` 를 그대로 쓴다.

### 4-2. 요청·응답

**확정**

```jsonc
// 요청
{ "winningOptionIndex": 0 }

// 202 Accepted
{ "chainId": 31337, "txHash": "0x…", "nonce": "7" }
```

**취소** — 본문 없음. 응답은 확정과 같다.

응답이 생성 API(`POST /admin/betting-events`)와 **글자 그대로 같은 모양**이다. 이유도 같다 —
이 API 는 체결을 기다리지 않으므로 돌려줄 수 있는 것이 접수증뿐이다. 화면은 `txHash` 를
보여주고, 목록에 `SETTLED`/`CANCELLED` 가 뜨는 것은 인덱서가 로그를 받은 뒤다.

> **DTO 를 새로 만든다 — `CreateBettingEventResponseDto` 를 재사용하지 않는다.**
> 필드가 같다고 이름이 `Create…` 인 클래스를 정산 응답에 붙이면 Swagger 에 그 이름이 그대로
> 뜬다. 새 DTO 하나(`ChainTxReceiptDto`)를 만들어 **확정·취소 두 곳에서 쓴다.**
> 생성 API 의 기존 DTO 는 **건드리지 않는다** — 셋을 하나로 합치는 것은 필요해지면 그때 따로
> 한다.

### 4-3. 처리 순서

두 메서드 모두 같다.

```
1. id → betting_events 조회 (id, chainEventId, status, closesAt, options.optionIndex)
2. 사전 검사 (§4-4) — 실패하면 체인에 보내지 않고 그 자리에서 오류
3. adminTx.settle(BigInt(chainEventId), winningOptionIndex)  또는  adminTx.cancel(...)
4. SentTx 를 그대로 돌려준다 — DB 는 쓰지 않는다
5. AdminTxError → 422 / 502 매핑 (createEvent 의 toSendError 와 같은 규칙)
```

**4번에서 DB 를 쓰지 않는 것이 이 티켓의 핵심**이다(§5, §7-1).

### 4-4. 사전 검사와 오류

사전 검사는 **컨트랙트가 어차피 검사하는 것을 미리 걸러 주는 것**이지, 판정 주체를 옮기는 것이
아니다. `bets.service.ts:99` 가 남긴 판단과 같다 — *"뒤에 400 을 받는 것보다 그 전에 막는 편이
낫다. 진짜 판정은 접수와 체인이 한다."* 체인 revert 는 가스를 태우고 관리자에게는
`EVENT_CHAIN_REJECTED` 라는 뭉뚱그린 답만 남는다.

| 상황 | 컨트랙트 revert | API 응답 |
|---|---|---|
| `id` 형식이 틀림 (`abc`, `0`, `007`) | — | 400 `VALIDATION_FAILED` |
| `winningOptionIndex` 가 정수가 아니거나 음수 | — | 400 `VALIDATION_FAILED` |
| `id` 가 `BIGINT` 범위 초과 | — | 404 `NOT_FOUND` (-181 과 같은 판단) |
| 그 ID 의 이벤트가 DB 에 없음 | `EventNotFound` | 404 `NOT_FOUND` |
| 이미 `SETTLED` 또는 `CANCELLED` | `AlreadySettled` / `AlreadyCancelled` | 409 `EVENT_ALREADY_FINALIZED` |
| `chainEventId` 가 십진수가 아님 (시드가 넣은 줄) | — | 409 `EVENT_NOT_ON_CHAIN` (§7-7) |
| **확정**인데 온체인 마감 전 (`now < closesAt`) | `EventNotClosed` | 409 `EVENT_NOT_CLOSED` |
| `winningOptionIndex` ≥ 선택지 개수 | `InvalidOption` | 422 `EVENT_INVALID_OPTION` |
| 체인이 거절 (그 밖의 revert) | — | 409 `EVENT_CHAIN_REJECTED` (기존 코드) — **착수 시에는 422 였고 S15P21A503-196 이 409 로 정정했다** |
| 체인에 보내지 못함 | — | 502 `CHAIN_SEND_FAILED` (기존 코드) |
| 관리자 아님 / 토큰 없음 | `NotAdmin` | 403 `FORBIDDEN` / 401 (`AdminGuard`) |

409 와 422 의 구분은 `docs/api_convention.md` §2 를 따랐다 — **리소스 상태 때문이면 409,
요청 값 자체가 규칙 위반이면 422.**

> **⚠️ 마감 두 종류를 헷갈리지 않는다.** 컨트랙트가 보는 것은 **온체인 마감**(`closesAt`)이다.
> 화면 마감(`closesAt − CLOSE_MARGIN_SECONDS`)이 아니다. 그 사이 구간에서는 화면에 `CLOSED`
> 로 보이는 이벤트가 **아직 정산될 수 없다.** 사전 검사는 `closesAt` 원본으로 한다.
>
> **취소에는 마감 검사가 없다** (§7-4).

### 4-5. 파일 단위 작업

| 파일 | 신규/수정 | 내용 |
|---|---|---|
| `be/src/modules/betting-events/dto/settle-betting-event.request.dto.ts` | 신규 | `winningOptionIndex` (정수, 0 이상). 상한은 이벤트마다 다르므로 DTO 가 아니라 서비스가 본다 |
| `be/src/modules/betting-events/dto/chain-tx-receipt.response.dto.ts` | 신규 | `ChainTxReceiptDto` — `{ chainId, txHash, nonce }`. 확정·취소 공용 |
| `be/src/common/errors/codes.ts` | 수정 | `EVENT_ALREADY_FINALIZED` · `EVENT_NOT_CLOSED` · `EVENT_INVALID_OPTION` 추가 (§7-2) |
| `be/src/modules/betting-events/betting-events.service.ts` | 수정 | `settleEvent(id, winningOptionIndex)` · `cancelEvent(id)` 추가. 공유 조회·사전검사는 private 헬퍼로. `toSendError` 를 대기 줄 정리와 분리 (§7-3) |
| `.../admin-betting-events.controller.ts` | 수정 | `@Post(':id/settlement')` · `@Post(':id/cancellation')` + `@HttpCode(202)` + Swagger. **생성 API 도 202 로 정정** (§7-6) |
| `.../betting-events.service.spec.ts` | 수정 | 사전 검사 분기 · 전송 인자 · 오류 매핑 단위 테스트 |
| `be/test/admin-settle-cancel.e2e-spec.ts` | 신규 | 실 DB e2e (`admin-create-event.e2e-spec.ts` 형태를 따른다) |
| `be/test/admin-create-event.e2e-spec.ts` | 수정 | `.expect(201)` 7군데 → `202` (§7-6) |
| `be/src/modules/README.md` | 수정 | 엔드포인트 두 줄 추가 + 생성 API 응답 코드 표기 |
| `docs/result/backend/S15P21A503-191-admin-settle-cancel-api.md` | 신규 | 결과 문서 |

**컨트랙트·어댑터·인덱서 핸들러는 고치지 않는다.** 전부 이미 있고 이 티켓의 범위가 아니다.

---

## 5. 검증

| 단계 | 확인 방법 |
|---|---|
| 1. 전송 인자가 온체인 ID 로 바뀌는가 | 단위: `id=5`, `chainEventId='42'` 인 행 → `adminTx.settle(42n, 1)` 로 불렸는지 (Mock 어댑터의 기록 배열) |
| 2. DB 를 쓰지 않는가 | 단위·e2e: 호출 전후 `betting_events` 의 `status`·`settledAt`·`cancelledAt` 이 그대로인지 **직접 단언** |
| 3. 응답이 즉시 오는가 | 단위: 어댑터가 `SentTx` 를 주면 영수증을 기다리지 않고 반환하는지 |
| 4. 응답 코드 | e2e: 확정·취소 둘 다 **202**. 생성 API 도 202 |
| 5. 이미 끝난 이벤트 | 단위·e2e: `SETTLED`·`CANCELLED` 각각 → 409 `EVENT_ALREADY_FINALIZED`, **어댑터가 불리지 않았는지** |
| 6. 마감 전 확정 | 단위: `closesAt` 이 미래 → 409 `EVENT_NOT_CLOSED`. 화면 마감은 지났지만 온체인 마감 전인 구간도 같은 답인지 |
| 7. 마감 전 취소 | 단위: 같은 이벤트에 `cancel` 은 **통과**하는지 (§7-4) |
| 8. 없는 선택지 번호 | 단위·e2e: 선택지 2개 이벤트에 `winningOptionIndex=2` → 422 `EVENT_INVALID_OPTION` |
| 9. 없는 이벤트 / 범위 초과 ID | e2e: 404 `NOT_FOUND` 둘 다 |
| 10. 잘못된 본문 | e2e: `winningOptionIndex` 누락·문자열·음수·정의 안 된 필드 → 400 `VALIDATION_FAILED` |
| 11. 인가 | e2e: 토큰 없음 → 401, 일반 사용자 → 403 `FORBIDDEN` |
| 12. 체인 오류 매핑 | 단위: `AdminTxError('REVERTED')` → 422, `('CHAIN_UNREACHABLE')` → 502 |
| 13. 인덱서와 이어지는가 | 기존 `be/test/settle.integration-spec.ts` 가 그대로 통과 |
| 14. 생성 API 불변 | 기존 `admin-create-event.e2e-spec.ts` 가 **응답 코드만 바뀐 채** 통과 |
| 15. 전체 | MR 직전 `pnpm lint` · `pnpm typecheck` 각 1회, `pnpm test` |

> e2e 는 실 DB(`db-test`, 5443)가 필요하다. 기존 스펙과 같은 전제다.

---

## 6. 하지 않을 것

- **DB 상태 전이.** `SETTLED`/`CANCELLED` 전이, `settledAt`/`cancelledAt` 기록, 배당 산출,
  환불 산출, 마일리지 적립은 전부 인덱서(-194 / -197)가 이미 한다. **여기서 하면 정본이
  둘이 된다.** 티켓 완료 기준이 명시적으로 금지한 것이기도 하다.
- **`Refunded` · `Claimed` 인덱서 핸들러와 수령 API.** §2 의 5단계다. Slice 1.7 이고
  별 티켓이다. **이것이 없어 취소 후에도 `pointBalance` 가 복구되지 않는다** — 결과 문서에
  남은 위험으로 적는다.
- **정산 요청 이력 테이블.** 스키마 변경이 필요하고 완료 기준에 없다 (→ §7-1).
- **낙관적 잠금·중복 요청 차단.** 두 번 누르면 두 번째 트랜잭션이 체인에서 revert 된다.
- **KBO 실제 경기 결과 연동.** 승리 선택지는 관리자가 직접 넣는다. 루트 `CLAUDE.md` §7 이
  AI 의 결과 확정 관여를 금지한다.
- **관리자 화면.** FE 파트다.
- **컨트랙트·어댑터·인덱서 핸들러 수정.**
- **충전·베팅·래플 생성 API 의 응답 코드.** 그 셋은 `id` 를 돌려주는 진짜 생성이라 201 이
  맞다 (§7-6).

---

## 7. 결정 사항

### 1) 전송한 트랜잭션 해시를 DB 에 남기지 않는다

이벤트 생성(-177)은 `pendingEventMetadata` 에 `txHash` 를 적어 둔다. **정산은 그러지 않는다.**

생성이 그 줄을 만든 이유는 해시 기록이 아니라 **메타데이터를 넘겨야 했기 때문**이다. 제목·라벨은
체인에 올라가지 않아서(해시만 올라간다) 어딘가 들고 있지 않으면 `EventCreated` 로그가 와도
이름을 붙일 수 없다. 정산에는 **넘길 것이 없다.** `EventSettled` 로그가 `eventId` ·
`winningOptionIndex` · `totalPool` · `winnerPool` · `rake` 를 전부 싣고 오고, 인덱서는 이미
그 다섯 개만으로 일한다.

**대가**: 새로고침하면 "정산 요청 보냄" 상태가 사라진다. 고치려면 스키마 변경이 필요하고
완료 기준에 없다. 운영에서 실제로 헷갈리면 후속 티켓으로 연다.

### 2) 오류 코드 세 개를 새로 만든다

관리자 화면이 "이미 끝났다" · "아직 마감 안 됐다" · "그런 선택지가 없다" 에 서로 다른 안내를
띄워야 하는데, 기존 코드로 뭉뚱그리면 메시지 문자열로 분기하게 된다.

| 코드 | HTTP | 뜻 |
|---|---|---|
| `EVENT_ALREADY_FINALIZED` | 409 | 이미 `SETTLED` 또는 `CANCELLED` |
| `EVENT_NOT_CLOSED` | 409 | 온체인 마감 전이라 확정할 수 없다 |
| `EVENT_INVALID_OPTION` | 422 | 그 이벤트에 없는 선택지 번호 |

**확정과 취소를 한 코드로 합친다** (`EVENT_ALREADY_FINALIZED`). 컨트랙트는 `AlreadySettled` 와
`AlreadyCancelled` 를 나누지만, API 로서는 *"이미 종결돼 더 손댈 수 없다"* 하나이고 화면이 할
일도 하나다(목록 새로고침).

### 3) `toSendError` 를 정산에 그대로 쓰지 않고 나눈다

현재 `toSendError(cause, metadataHash)` 는 `REVERTED`·`INSUFFICIENT_GAS_FUNDS` 일 때
**대기 줄을 지운다.** 정산에는 지울 대기 줄이 없다. 매핑 규칙(422/502)만 공유하는 순수 함수로
빼고, 대기 줄 정리는 생성 경로에만 남긴다. **생성 API 의 동작은 바뀌지 않는다.**

### 4) 열려 있는 이벤트도 취소할 수 있다 — 전원 환불 (2026-09-07 담당자 확정)

컨트랙트가 이미 그렇다(`cancel` 에 마감 검사가 없다). 백엔드도 막지 않는다.

경기 연기·우천 취소는 **마감 전에 결정되는 일**이다. 마감 후로 제한하면 그 상황에서 관리자가
할 수 있는 일이 없어진다. 오조작 방지는 화면의 확인 대화상자가 할 일이다.

환불 경로는 §2 의 4·5단계다 — 대기 중 베팅은 자동으로 돌아오고, 확정 베팅은 5단계가 필요하다.

### 5) 성공 응답은 202 Accepted (2026-09-07 담당자 확정)

201 은 *"요청이 완료됐고 그 결과로 리소스가 생겼다"* 다. 이 API 는 **아무것도 만들지 않는다** —
DB 에 줄 하나 쓰지 않고(§7-1), 체인에서 revert 될 수도 있다. 돌려줄 수 있는 것은 `txHash`
뿐이라 클라이언트가 가리킬 리소스가 없다. 202 의 *"접수했고 처리는 안 끝났다"* 가 정확하다.

### 6) ⟲ 범위 확장 — 이벤트 생성 API 도 202 로 정정한다

**티켓 완료 기준에 없는 변경이다.** Jira 191 에 코멘트로 기록한다.

`POST /admin/betting-events` 는 **응답에 `id` 가 없다.** 이벤트 번호는 채굴 시점에 체인이
정하고 인덱서가 `metadataHash` 로 결합해야 행이 생긴다. 정산·취소와 성질이 같은 API 인데,
191 이 202 를 쓰는 순간 **같은 컨트롤러 안에서 같은 성질에 코드가 둘이 된다.**
그 불일치는 191 이 만들어 내는 것이므로 191 이 정리한다.

**충전·베팅·래플 생성은 201 그대로 둔다.** 셋 다 `id` 를 돌려주고(충전은 `GET /charges/:id`
까지 있다) 리소스가 실제로 존재한다. 아직 안 끝난 것은 생성이 아니라 그 리소스의 상태
전이이고, 진행 상황은 리소스 자신의 `status` 필드가 말한다. **201 이 맞다.**

- 바꿀 것: 컨트롤러 2줄 + `admin-create-event.e2e-spec.ts` 의 `.expect(201)` 7군데
- **프론트 위험 없음**: `fe/src` 전체에 `status === 201` 비교가 없고
  `client.ts` 는 `response.ok` 만 본다. 관리자 이벤트 생성 화면도 아직 없다
- **별 커밋으로 분리**한다 — 이 결정만 되돌릴 수 있게

### 7) ⟲ 구현 중 추가 — `EVENT_NOT_ON_CHAIN` (수동 관통 확인에서 발견)

**계획에 없던 오류 코드다.** 로컬 스택을 띄워 손으로 눌러 보다가 **500 이 났다.**

`betting_events.chainEventId` 는 컨트랙트 호출을 위해 `BigInt` 로 되돌려야 한다. 인덱서가
만든 줄은 항상 십진수지만(`rpc-chain.adapter.ts` 가 `uint256` 을 `bigint.toString()` 으로
넣는다), **로컬 시드(`be/prisma/seed.ts:261`)는 `seed-1` 같은 값을 직접 넣는다.**
컬럼도 `opaqueId` 도 형식을 강제하지 않아서 `BigInt('seed-1')` 이 `SyntaxError` 를 던지고,
그대로 `INTERNAL_ERROR` 500 으로 나갔다.

계획서 §4-3 이 *"값은 항상 십진수다"* 라고 적었던 것이 **틀렸다** — 인덱서가 쓴 줄에만
맞는 말이었다.

`loadFinalizable` 에 형식 검사를 넣고 409 `EVENT_NOT_ON_CHAIN` 으로 답한다. 요청은 멀쩡하고
그 줄의 상태가 문제라 409 다(`api_convention` §2). 새로고침해도 달라지지 않는다 — 체인에
대응하는 경기가 아예 없다는 뜻이다.

**시드를 고치지 않는다.** 시드는 -156 의 파일이고, 십진수로 바꾸면 **로컬 체인의 실제
이벤트 번호와 겹쳐 엉뚱한 경기를 취소하는** 더 나쁜 문제가 생긴다. 검사는 서비스에 둔다.

---

## 8. 전제

- 관리자는 정산 대상 이벤트를 `GET /admin/betting-events` 에서 골라 `id` 를 얻는다.
  그 목록에 있다는 것은 인덱서가 이미 결합했다는 뜻이라 `chainEventId` 가 항상 있다.
- 선택지 개수는 이벤트마다 다르다 (현재 데이터는 2개지만 고정으로 보지 않는다).
- `AdminTxPort` 는 이벤트 생성·민팅과 **같은 관리자 지갑**을 쓴다. 논스는 어댑터의
  `NonceManager` 가 순차 배정한다.

---

## 9. 담당자가 해야 할 일 (Claude 가 대신 못 함)

- **FE 담당자에게 `POST /admin/betting-events` 응답 코드 201 → 202 공유.** 지금 깨지는 곳은
  없지만 응답 계약 변경이다.
