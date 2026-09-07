# [S15P21A503-196] 정산 수령 API와 확정 핸들러 구현 — 결과

| | |
|---|---|
| **티켓** | [S15P21A503-196](https://ssafy.atlassian.net/browse/S15P21A503-196) — `[BE] 정산 수령 API와 확정 핸들러 구현` |
| **상위 에픽** | [S15P21A503-96](https://ssafy.atlassian.net/browse/S15P21A503-96) `[DEV] 1.7 사용자가 정산 결과를 수령한다.` |
| **브랜치** | `feature/S15P21A503-196-settlement-claim-api` (develop `a141bb5` 기준) |
| **계획서** | [`docs/plan/backend/S15P21A503-196-settlement-claim-api.md`](../../plan/backend/S15P21A503-196-settlement-claim-api.md) |

**한 줄 결과** — 정산이 끝난 뒤 `payoutAmount` 만 적힌 채 멈춰 있던 베팅을, 사용자가 지갑
서명으로 **실제 포인트로 받아 갈 수 있게** 했다. 수령 API 3종(발급·접수·조회)과 온체인 지급
로그를 받는 인덱서 핸들러 2종을 만들었다. **스키마 변경은 없다.**

---

## §0 개념 정리 — 이 문서에 계속 나오는 것들

| 말 | 뜻 |
|---|---|
| **수령(claim)** | 정산·취소로 정해진 내 몫을 컨트랙트 예치금에서 **직접 당겨 오는** 행위. 정산 시점에 자동 송금하지 않는다 |
| **이벤트 로그** | 스마트컨트랙트가 "이런 일을 했다"고 체인에 붙이는 쪽지. 지울 수 없고, 실제로 그 일이 일어났을 때만 남는다 |
| **인덱서** | 3초마다 체인의 새 로그를 읽어 우리 DB 프로젝션을 갱신하는 백그라운드 작업 |
| **핸들러** | 로그 종류별 담당자. `handlers/index.ts` 의 `HANDLERS` 표에 등록된 것만 불린다 |
| **릴레이어** | 사용자 대신 트랜잭션을 보내고 **가스를 대납하는** 서비스 지갑. 사용자는 서명만 한다 |
| **비트맵 논스** | 서명 재사용을 막는 임의의 큰 수. 순서가 없다 |
| **계정 논스** | 이더리움이 요구하는 트랜잭션 순번(0, 1, 2…). **위와 완전히 다른 것이다** |
| **접수증(202)** | "체인에 보냈다"까지만 보장하는 응답. 성사 여부는 담기지 않는다 |

### 왜 API 응답이 수령 완료를 뜻할 수 없는가

`claimFor` 는 브로드캐스트만 성공하고 채굴에서 되돌아갈 수 있다. 응답 시점에 낙관적으로
"수령 완료"를 찍어 두면 **화면엔 완료인데 지갑엔 돈이 없는** 상태가 되고, `claimedAt` 이
박혀 재시도 경로까지 막힌다. 되돌릴 방법이 없다.

그래서 `claimedAt` 과 `users.pointBalance` 를 쓰는 주체는 **인덱서 하나뿐**이고 근거는 체인이
실제로 발행한 `Claimed` / `Refunded` 로그다. 이 티켓이 새로 정한 규칙이 아니라
[ADR-0002](../../adr/0002-indexer-single-writer.md)와 `be/src/modules/README.md` 불변식 2 가
이미 정한 것이다.

---

## §1 구조 — 무엇이 어디에 생겼나

### 1-1. 새로 생긴 파일

```
be/src/modules/claims/                        ← 신규 모듈
  claims.module.ts                              PrismaModule + RelayerTxModule
  claims.controller.ts                          POST /claims/intents · POST /claims
  my-claims.controller.ts                       GET /me/claims · GET /me/claims/:eventId
  claims.service.ts                             네 메서드 전부
  claim-signature.ts                            EIP-712 문서 조립 · 서명자 복원
  claim-status.ts                               세 컬럼 → claimStatus 5종 (순수 함수)
  claim-status.spec.ts                          판정표 7 케이스
  claims.service.spec.ts                        26 케이스
  dto/
    create-claim-intent.request.dto.ts          { eventId }
    create-claim-intent.response.dto.ts         서명 문서
    create-claim.request.dto.ts                 { eventId, nonce, deadline, signature }
    claim-tx-receipt.response.dto.ts            202 접수증
    list-my-claims.query.dto.ts                 page · size
    claim-event-id.param.dto.ts                 단건 조회 경로 파라미터
    my-claims.response.dto.ts                   항목 + 페이지

be/src/indexer/handlers/claim.ts               ← Claimed · Refunded 핸들러
be/src/indexer/handlers/claim.spec.ts            10 케이스
be/test/claim.e2e-spec.ts                        27 케이스
```

### 1-2. 고친 파일

| 파일 | 무엇을 |
|---|---|
| `clients/chain/relayer-tx.port.ts` | `ClaimParam` 타입과 `claimFor` 메서드 추가 |
| `clients/chain/adapters/rpc-relayer-tx.adapter.ts` | `claimFor` ABI 조각과 구현. `toUnixSeconds` 헬퍼로 중복 제거 |
| `clients/chain/adapters/mock-relayer-tx.adapter.ts` | 호출 기록 타입을 유니온으로 넓히고 전송 공통 절차를 `send` 로 묶음 |
| `common/errors/codes.ts` | `CLAIM_*` 4종 |
| `indexer/handlers/args.ts` | `parseClaimed` · `parseRefunded` |
| `indexer/handlers/index.ts` | `HANDLERS` 에 `Claimed` · `Refunded` 등록 |
| `app.module.ts` | `ClaimsModule` 등록 |
| `modules/README.md` | `claims` 모듈 항목 추가, 취소 환불 관련 문장 현행화 |
| `docs/api_convention.md` | §1 유저 플로우 표 정정 (아래 §2-7) |

**`prisma/schema.prisma` 는 건드리지 않았다.** `payoutAmount` · `claimedAt` · `claimTxHash`
세 컬럼이 ERD v4.3 에 이미 있었고, `Bet` 주석의 상태 판정표가 정확히 이 흐름을 예상해 두었다.

### 1-3. 엔드포인트

| 메서드 | 경로 | 코드 | 하는 일 |
|---|---|---|---|
| `POST` | `/api/v1/claims/intents` | 200 | 지갑이 서명할 EIP-712 `Claim` 문서 발급. **DB 쓰기 없음** |
| `POST` | `/api/v1/claims` | 202 | 서명 검증 → 릴레이어가 `claimFor` **단건** 전송 → 접수증 |
| `GET` | `/api/v1/me/claims` | 200 | 체결된 내 베팅 전부 + `claimStatus`. 화면 진입 시 1회 |
| `GET` | `/api/v1/me/claims/{eventId}` | 200 | 같은 항목의 단건. **확정 폴링 전용** |

### 1-4. 전체 흐름

```
[FE] GET /me/claims                        → 그 경기가 CLAIMABLE 로 보인다
[FE] POST /claims/intents { eventId }
        └→ 수령 가능 판정 → EIP-712 Claim 문서              ※ DB 쓰기 없음
[FE] eth_signTypedData_v4 → signature
[FE] POST /claims { eventId, nonce, deadline, signature }
        └→ 서명 검증 → 재판정 → relayer.claimFor(단건 전송)
        └→ bets.claimTxHash 기록                            ※ 이 API 가 쓰는 유일한 칸
        └→ 202 { chainId, txHash, nonce }                   → 그 건이 CLAIMING
[FE] 그 건만 3초마다 GET /me/claims/{eventId} (60초 상한)
                    ⋮ (채굴)
[chain] Claimed(eventId, user, amount)  또는  Refunded(...)
[인덱서] handleClaimed / handleRefunded
        └→ bets.claimedAt 기록  +  users.pointBalance 증액   ※ 한 트랜잭션
[FE] 다음 폴링에서 CLAIMED → 폴링 중단, GET /me 로 잔액 재조회
```

### 1-5. 상태 5종

`claimStatus` 는 **저장되는 값이 아니라 응답 시점에 계산되는 파생값**이다. 판정 규칙이 프론트와
서버 두 곳에 생기지 않도록 서버가 계산해 내려준다.

| `claimStatus` | 판정 | 화면 | 폴링 |
|---|---|---|---|
| `PENDING_SETTLEMENT` | `payoutAmount` NULL | "결과 대기 중" | ❌ |
| `CLAIMABLE` | `payoutAmount` > 0, `claimTxHash` NULL | 수령 버튼 | ❌ |
| `CLAIMING` | `claimTxHash` 있고 `claimedAt` NULL | "처리 중" | ✅ 3초 / 60초 상한 |
| `CLAIMED` | `claimedAt` 있음 | "수령 완료" | ❌ (여기서 멈춘다) |
| `NOTHING_TO_CLAIM` | `payoutAmount` = 0 | "미적중" | ❌ |

정산 확정(`PENDING_SETTLEMENT` → `CLAIMABLE`)에는 폴링을 붙이지 않았다. 사용자가 요청한
흐름이 아니고 관리자가 언제 확정할지 모르므로 60초 폴링으로는 아무것도 못 잡는다.

---

## §2 코드 — 왜 그렇게 썼나

### 2-1. `relayer-tx.port.ts` — 왜 새 포트를 만들지 않았나

```ts
export interface RelayerTxPort {
  placeBetBatch(requests: PlaceBetParam[]): Promise<SentTx>;
  claimFor(request: ClaimParam): Promise<SentTx>;   // 추가
  getTransactionReceipt(txHash: string): Promise<ChainTxReceipt | null>;
}
```

두 가지가 이 자리를 강제했다.

1. **컨트랙트가 릴레이어만 받는다.** `claimFor` 첫 줄이 `if (msg.sender != _relayer) revert NotRelayer();`
   다. 관리자 지갑으로는 보낼 수 없다.
2. **계정 논스 계산기는 하나여야 한다.** rpc 어댑터는 릴레이어 지갑을 `NonceManager` 로 감싸
   트랜잭션 순번을 로컬에서 센다(`tx.wait()` 를 부르지 않으므로 노드에 물어보면 같은 번호를
   두 번 받는다). 포트를 새로 만들면 인스턴스가 둘이 되어 각자 "다음은 7번"이라고 답하고,
   한 트랜잭션이 다른 것을 밀어낸다. `AdminTxPort.mint` 주석이 같은 이유로 대상 컨트랙트가
   다른데도 포트를 나누지 않았다.

### 2-2. `claims.service.ts` — 발급과 접수가 같은 판정을 공유한다

`loadClaimable()` 하나를 `createIntent` 와 `createClaim` 이 모두 부른다. 갈라지면 **발급은
통과하는데 접수가 막히는 조합**이 생기고, 사용자는 지갑 창을 띄우고 승인까지 한 뒤에 거절당한다
(`bets.service.ts` 의 `loadBettableEvent` 와 같은 판단).

판정 순서와 응답:

| 조건 | 응답 |
|---|---|
| `eventId` 가 BIGINT 를 넘음 / 없는 경기 | 404 `NOT_FOUND` |
| `chainEventId` 가 10진수가 아님 (`seed-1` 등) | 409 `EVENT_NOT_ON_CHAIN` |
| 참여하지 않음 / `CONFIRMED` 가 아님 | 404 `NOT_FOUND` |
| `claimedAt` 있음 | 409 `CLAIM_ALREADY_CLAIMED` |
| `payoutAmount` NULL | 409 `CLAIM_NOT_SETTLED` |
| `payoutAmount` = 0 | 422 `CLAIM_NOTHING_TO_CLAIM` |

**`EVENT_NOT_ON_CHAIN` 이 필요한 이유**: 로컬 시드가 `seed-1` 같은 값을 넣는데 그대로
`BigInt()` 에 넣으면 던져서 **500 이 나간다**. S15P21A503-191 이 확정·취소에서 겪은 자리와 같다.

**409 / 422 구분**은 `api_convention` §2 를 따랐다 — 리소스 상태 때문이면 409, 요청 값 자체가
규칙 위반이면 422. `NOTHING_TO_CLAIM` 은 "그 베팅이 미적중"이라는 값 판정이라 422 다.

#### 곁가지: 확정·취소의 체인 거절도 409 로 내렸다

`CLAIM_CHAIN_REJECTED` 를 409 로 두면서 **관리자 확정·취소(`-191`)가 같은 성격의
`EVENT_CHAIN_REJECTED` 를 422 로 쓰고 있다는 것**이 드러났다. 조사해 보니 그 코드는 세 흐름이
공유하는데 성격이 갈린다.

| 흐름 | 체인이 되돌리는 이유 | 코드 |
|---|---|---|
| **생성** (`-177`) | 마감 시각·선택지 개수·베팅 범위 등 **입력 오류**. ethers 가 `eth_estimateGas` 에서 던진다 | **422** (그대로) |
| **확정·취소** (`-191`) | 이미 종결됨·마감 전 등 **리소스 상태**. 값 검사(`EVENT_INVALID_OPTION`)는 서버가 먼저 한다 | **409** (정정) |

`-177` 결과 문서가 생성에 대해 *"revert 는 대부분 우리 검증이 놓친 **입력 오류**"* 라고 적어
두었으므로 공용 헬퍼를 통째로 바꿀 수는 없었다. `toChainError` 가 되돌림 상태 코드를 인자로
받게 쪼개고 호출부 둘이 각자의 값을 넘긴다.

**이 티켓의 범위 밖 변경이다.** 그래도 넣은 이유는 세 번째 흐름(포인트 인출 `-199`)이 같은
자리에서 또 갈리기 전에 규약을 하나로 만드는 편이 낫다고 봤기 때문이다. 커밋을 분리해
두었으므로(`refactor: [S15P21A503-196] 확정·취소 체인 거절을 409 로 정정`) 리뷰에서 분리
요구가 나오면 그 커밋만 떼면 된다.

**FE 영향은 없다.** 상태 코드를 바꾸는 변경이라 소비처를 확인했다.

1. **확정·취소를 부르는 화면이 아직 없다** — `settlement` · `cancellation` ·
   `EVENT_CHAIN_REJECTED` · `EVENT_ALREADY_FINALIZED` · `EVENT_NOT_CLOSED` 를 `fe/src` 에서
   찾으면 결과가 비어 있다. `features/betting-events/` 에는 목록·생성·대기 목록만 있다
2. **FE 전체에서 HTTP 상태 숫자로 분기하는 곳은 4곳뿐이고 전부 무관하다** —
   `errorView.ts`(`>= 500`, 422·409 둘 다 해당 없음) · `authApi.ts`(401) ·
   `ChargeConfirmPage.tsx`(409·502, 충전 도메인 전용)
3. **`client.ts` 가 문구를 `code` 로 고른다** — `status` 는 `ApiError` 에 실어만 두고 메시지
   선택에 쓰지 않는다. 그 파일 주석이 *"프론트가 `message` 문자열로 분기하는 것 금지"* 와
   *"상태 코드가 아니라 예외 종류로 가른다"* 를 이미 정해 두었다

e2e 도 이 상태 코드를 검사하지 않아, 고친 테스트는 서비스 스펙 1건뿐이다.

#### `deadline` 상한을 두지 않았다

베팅은 `min(now + 10분, 온체인 마감)` 을 썼다. 수령은 **이미 마감·정산된 경기**에서만
일어나므로 `closesAt` 이 과거다. 그것을 상한으로 쓰면 항상 만료된 서명이 나간다.
하한(`deadline > now`)만 검사한다 — 베팅과 달리 선지급이 없어 만료가 멀어도 잔액이 묶이지 않는다.

#### 수령 논스를 저장하지 않는다

`bets.nonce` 는 그 베팅의 **접수 서명 논스**이고, 인덱서의 확정·거절 조회 열쇠
(`walletAddress, nonce`)다. 덮으면 그 조회가 깨진다. 새 보관 자리를 만들지도 않았다 —
실패한 수령은 트랜잭션이 통째로 되돌아가 **온체인 논스 비트까지 함께 풀리므로**, 재시도는
문서를 다시 받으면 그만이다. 중복은 `claimedAt` 과 컨트랙트의 `_claimed` 표식이 막는다.

### 2-3. `claimTxHash` 만 API 가 쓴다

```ts
await this.prisma.bet.updateMany({
  where: { eventId, walletAddress, claimedAt: null },
  data: { claimTxHash: sent.txHash },
});
```

§0 이 금지한 것은 `claimedAt` 과 `pointBalance` 다. `claimTxHash` 는 **체인이 준 값이 아니라
우리가 보낸 값**이라 ADR-0002 의 대상이 아니고, `pending_event_metadata.txHash` 를 API 가
전송 직후에 쓰는 선례가 있다(S15P21A503-271).

없으면 두 가지를 잃는다.

- 사용자가 수령을 누르고 **새로고침하면 다시 `CLAIMABLE` 로 보여 또 누른다.** 충전은
  `point_transactions` 의 `PAID` 줄이 "처리 중"을 표현했지만 수령에는 그런 줄이 없다.
- 되돌아간 수령이 **어느 트랜잭션이었는지 추적할 단서**가 사라진다.

**중복 요청을 막지는 않는다.** 막으면 체인이 되돌린 요청이 영영 재시도 불가로 잠긴다 —
되돌아간 트랜잭션은 로그를 남기지 않아 서버가 그 사실을 알 방법이 없다. 방어는 컨트랙트의
`AlreadyClaimed` 가 이미 하고 있고, 재요청은 새 해시로 덮인다.

`claimedAt: null` 조건을 함께 건 것은, 그 사이 인덱서가 확정을 마쳤다면 건드리지 않기
위해서다 — 확정된 건의 해시를 접수 해시로 덮으면 **실제로 성사된 트랜잭션이 무엇이었는지**
잃는다. e2e 가 이 순서를 고정하고 있다.

### 2-4. `claim.ts` 핸들러 — 멱등성이 전부다

`Claimed` 와 `Refunded` 는 로그 모양이 같고 백엔드가 할 일도 같다(수령 표시 + 잔액 증액).
컨트랙트가 이벤트 상태를 보고 **이름만** 나눈 것이라 공용 `applyClaim` 하나에 이름만 넘긴다.

핵심은 판단과 쓰기를 한 문장으로 합친 것이다.

```ts
const marked = await tx.bet.updateMany({
  where: { eventId: eventRow.id, walletAddress: args.user, claimedAt: null },
  data: { claimedAt: new Date(), claimTxHash: event.txHash },
});
if (marked.count === 0) return;
```

같은 로그가 두 번 들어오는 것은 예외가 아니라 **설계된 동작**이다(인덱서 재시작 · `replay`).
"읽고 → 판단하고 → 쓰기"로 나누면 두 처리가 둘 다 "아직 안 찍혔네"를 읽어 **잔액이 두 배가
된다.** 조건부 갱신은 DB 가 통째로 처리하므로 끼어들 틈이 없고, 바뀐 행 수가 최초 처리 여부를
알려준다.

🔴 **좌표 유니크(`chainId·txHash·logIndex`)를 자물쇠로 쓸 수 없었다.** `bets` 의 그 세 컬럼은
`BetPlaced` 좌표이고 확정 핸들러(S15P21A503-189)가 소유한다. 수령 좌표로 덮으면 그쪽과 다툰다.
`claimedAt IS NULL` 이 그 역할을 대신하는 것이 스키마 주석의 판정표가 이 컬럼을 둔 용도다.

**잔액은 로그의 `amount` 로 올린다.** 우리가 산출한 `payoutAmount` 는 예상액이고, 지갑에
실제로 들어온 것은 체인이 보낸 값이다. 둘은 항상 같아야 하므로(인덱서가 컨트랙트와 같은
순서의 정수 연산을 쓴다, S15P21A503-194) **다르면 `error` 로 남긴다** — 조용히 지나가면 산식
회귀를 아무도 보지 못한다. 다만 처리를 멈추지는 않는다. 멈추면 체인에서 이미 나간 돈이
잔액에 반영되지 않는다.

### 2-5. 조회를 목록과 단건으로 나눈 이유

계획서 초안은 `GET /me/claims` 하나로 폴링까지 하려 했다. 검토에서 두 문제가 나왔다.

- **낭비** — 폴링 중 변하는 값은 `claimStatus` · `claimedAt` · `claimTxHash` 셋뿐인데, 목록을
  다시 받으면 제목 · 라벨 · 금액을 20건치 다시 나른다.
- **페이지네이션 구멍** (이쪽이 더 크다) — 참여 경기가 많아 방금 수령한 건이 2페이지에 있으면
  1페이지만 폴링해서는 **상태가 바뀌어도 못 본다.** `?status=CLAIMING` 필터로 우회하면 확정
  순간 그 행이 응답에서 **사라지고**, 프론트는 "사라졌으니 성공"이라고 추측해야 한다.

충전이 같은 문제를 먼저 겪고 `GET /point-transactions/charges/{id}` 를 만들었다
(S15P21A503-277). 같은 해법을 따랐다.

**단건이 목록 항목과 같은 클래스를 쓴다.** 상태 세 개만 담은 경량 DTO 를 만들지 않았다 —
20건이 1건으로 줄어 낭비는 이미 해결됐고, 거기서 더 깎으면 화면에 렌더러가 두 벌 필요해진다
(`ChargeDetailResponseDto` 주석이 같은 판단을 적어 두었다). e2e 가 두 응답의 키 집합이 같음을
검사한다.

**키가 `eventId` 인 이유**: 수령 API 3종이 전부 `eventId` 로 대상을 지정하고, `bets` 의
`UNIQUE(eventId, walletAddress)` 때문에 한 사람은 한 경기에 베팅이 하나뿐이다. `betId` 를
따로 노출할 이유가 없다.

**목록 범위는 내 `CONFIRMED` 베팅 전부**다. 정산이 끝난 것만 주면 결과 대기 중인 베팅을 볼
자리가 없어져(참여 이력 전체는 S15P21A503-205 가 미착수), 사용자는 자기 베팅이 사라진 것으로
본다.

**잔액을 싣지 않는다.** 정본은 `users.pointBalance` 이고 `GET /me` 가 돌려준다. 두 곳이 잔액을
말하면 인덱서가 표시와 잔액을 한 트랜잭션으로 바꾸는 사이에 어긋난 값이 나간다.

### 2-6. 새 모듈로 뺀 이유

`bets.module.ts` 는 *"접수는 DB 까지만 한다 … 그래서 이 모듈에는 `RelayerTxModule` 도
`ChainModule` 도 필요 없다"* 를 불변식으로 적어 두었다. 베팅은 접수(DB)와 전송(릴레이어
스케줄러)이 시간적으로 갈라져 있어 그것이 성립한다.

수령은 **접수한 그 자리에서 자기가 보낸다**(배치 금지). Nest 의 DI 는 모듈 단위 스코프라
`RelayerTxModule` 을 `bets` 에 넣으면 **`BetsService` 도 릴레이어를 주입받을 수 있게 된다** —
부팅이 강제하던 경계가 주석으로 강등된다. 모듈을 나누면 그대로 남는다.

두 모듈은 서로를 import 하지 않는다. 수령 서비스는 `bets` **테이블**을 Prisma 로 읽을 뿐이라
`depcruise` 의 `no-cross-module-import` 에 걸리지 않는다(실행해서 확인했다).

### 2-7. `api_convention.md` §1 표 정정

원문 표는 베팅을 `POST /betting-events/{id}/bets`, 수령을 `POST /betting-events/{id}/claims` 로
적었는데 **둘 다 최상위 리소스가 맞다.** 두 흐름은 서명 문서 발급 → 서명 → 접수 2단계이고,
발급 단계가 `{id}` 하위로 들어가면 `/betting-events/{id}/claims/intents` 처럼 한 단계 더 깊어진다.

이 표는 노션 원문에서 그대로 넘어온 것이고 S15P21A503-249 가 정정한 9군데에 포함되지 않았다.
**베팅에서 이미 어긋나 있었다** — 실제 구현(S15P21A503-185)은 `POST /bets` 인데, `-249` 머지
3일 뒤라 그때는 알 수 없었다. 원저자 확인을 거쳐 정정 승인을 받고 두 줄을 함께 고쳤으며,
`-249` 가 쓴 `⟲ 원문 정정` 인용 블록 형식을 그대로 썼다. 노션 원문은 수정하지 않았다
(`-249` 의 결정: 저장소가 정본).

---

## §3 검증 결과

### 3-1. 자동 테스트

| 스위트 | 케이스 | 무엇을 |
|---|---|---|
| `claim-status.spec.ts` | 7 | 판정표 5종 + 순서 함정(확정 뒤에도 `claimTxHash` 가 남는다) |
| `claims.service.spec.ts` | 26 | 발급·접수 판정 8종, 단건 전송, `claimTxHash` 만 쓰기, 서명 검증, 체인 오류 매핑, 목록·단건 매핑 |
| `claim.spec.ts` (핸들러) | 10 | 표시 + 증액, 멱등성 2종, 원장 순서 지연, 파싱 실패, 금액 불일치 경고, `Refunded` |
| `claim.e2e-spec.ts` | 27 | 실 DB 로 전체 흐름 |

**서명은 목이 아니다.** `ethers.Wallet` 로 진짜 서명하고 서비스가 되뽑게 했다 — 목으로 덮으면
이 서비스에서 가장 중요한 검사가 테스트에서 사라진다.

e2e 가 확인하는 것 중 유닛으로는 불가능한 것:

- **잔액이 실제로 증가하는가** — 목 Prisma 는 `increment` 를 실행하지 않는다
- **같은 로그를 두 번 처리해도 한 번만 오르는가** — 자물쇠가 `claimedAt IS NULL` 조건부 갱신인데
  목은 그 조건을 평가하지 않는다
- **`CLAIMABLE` → `CLAIMING` → `CLAIMED` 전이가 실제 컬럼 조합에서 나오는가**
- **확정이 접수 해시를 덮어써 성사된 트랜잭션이 남는가**
- **목록 항목과 단건의 키 집합이 같은가**

### 3-2. 실행 결과

MR 직전에 각각 **한 번씩** 실행했다.

```
pnpm lint       ✔ be · packages/shared 둘 다 Done
pnpm typecheck  ✔ be · fe · contracts · packages/shared 전부 Done
pnpm depcruise  ✔ no dependency violations found (218 modules, 832 dependencies cruised)
pnpm test       ✔ 26 passed, 1 skipped / 442 passed, 13 skipped, 6 todo (461)
```

`pnpm test` 로그에 `ERROR` 두 줄이 보이는 것은 **의도된 것**이다 — 5xx 마스킹 테스트와 릴레이어
전송 실패 테스트가 일부러 만드는 상황이다.

### 3-3. 실 체인 검증 — 로컬 하드햇으로 6 케이스

`be/test/rpc-claim.integration-spec.ts` 를 새로 만들어 **배포된 컨트랙트에 직접** 돌렸다.
`rpc-chain.integration-spec.ts` 와 같은 opt-in 규약이라 `CHAIN_E2E_*` 환경변수가 없으면
`describe.skip` 으로 넘어간다 — 체인이 없는 사람의 `pnpm test` 를 깨뜨리지 않는다.

목 어댑터로는 확인할 수 없던 넷을 본다.

| # | 확인한 것 | 결과 |
|---|---|---|
| 1 | `claimFor` 의 **ABI 인코딩**이 실제 컨트랙트와 맞는가 | ✅ |
| 2 | 컨트랙트 지급액이 **인덱서 산식과 1포인트도 다르지 않은가** | ✅ |
| 3 | revert 가 `RelayerTxError('REVERTED')` 로 분류되는가 | ✅ (`AlreadyClaimed` · `NothingToClaim` · 만료) |
| 4 | 실제 로그를 정규화한 결과를 `parseClaimed`·`parseRefunded` 가 읽는가 | ✅ |

②를 위해 **핸들러를 부르지 않고 산식을 스펙에 다시 적었다.** 같은 코드를 돌려 비교하면
틀린 식이 양쪽에서 똑같이 틀려도 통과한다.

```
Test Suites: 1 passed, 1 total
Tests:       6 passed, 6 total
```

### 3-4. 🔴 실 체인 검증이 잡아낸 결함 — 릴레이어 논스 드리프트

**목으로는 절대 드러나지 않는 버그를 찾았다.** 계정 논스라는 개념이 목에 없기 때문이다.

`NonceManager.sendTransaction` 은 로컬 카운터를 **먼저 올린 뒤** 가스를 추정한다.

```js
const noncePromise = this.getNonce("pending");
this.increment();                                  // ← 먼저 올린다
tx = await this.signer.populateTransaction(tx);    // ← estimateGas 가 여기서 던지면
// @TODO: Maybe handle interesting/recoverable errors?
// Like don't increment if the tx was certainly not sent   ← ethers 도 알고 있다
```

추정 단계에서 되돌아가면 **트랜잭션은 나가지 않았는데 카운터만 1 올라간 채로 남는다.**
최소 재현으로 확인했다.

```
revert 전:  체인이 아는 다음 논스 26  /  NonceManager 가 줄 논스 26   ✅
revert 후:  체인이 아는 다음 논스 26  /  NonceManager 가 줄 논스 27   ❌
```

그 뒤의 모든 릴레이어 전송이 체인이 기대하는 번호보다 큰 값을 달고 나간다 — 하드햇은 즉시
거절하고, 실제 노드에서는 **빈 번호가 채워질 때까지 대기열에 갇힌다.**

**이 티켓이 노출을 만들었다.** 베팅 배치는 개별 건을 `BetRejected` 로그로 흘려보내 revert 가
드물었지만, **수령은 되돌림이 정상 결과다** — 두 번 누르면 `AlreadyClaimed`, 미적중이면
`NothingToClaim`. 리셋이 없으면 **한 사람의 실패한 수령이 그 뒤의 모든 베팅 배치까지 멈춘다.**

**고침**: 관리자 어댑터(`rpc-admin-tx.adapter.ts`)가 **처음부터 하고 있던 것**을 릴레이어
어댑터에 맞췄다 — 전송 실패 시 `this.signer.reset()`. 새 설계가 아니라 한쪽에만 빠져 있던
것을 채운 것이다. 두 전송 경로(`placeBetBatch` · `claimFor`)를 공통 `send` 로 묶었다.

회귀 테스트 *"되돌아간 전송 뒤에도 다음 전송이 정상 동작한다"* 가 이 자리를 잠근다.
**리셋을 지우면 그 테스트가 깨진다** (지우고 확인했다 — 실제로 그 순서에서 실패한다).

### 3-3. 실행 중 발견한 것 — `packages/shared/dist` 가 낡아 있었다

`be` 는 `@app/shared` 를 소스가 아니라 **빌드 산출물(`dist/`)로** 참조한다
(`package.json` 의 `main` · `exports`). 그 산출물이 8월 31일자였고 `CLAIM_EIP712_TYPES` ·
`ClaimSignaturePayload` (S15P21A503-195 · -198 이 소스에 추가)가 들어 있지 않아 타입체크가
실패했다. `pnpm --filter @app/shared build` 로 해결했다.

`dist/` 는 gitignore 대상이라 **이 브랜치의 변경 사항은 아니다.** 다만 공유 패키지에 무언가를
추가한 뒤 빌드하지 않으면 다음 사람이 같은 곳에서 막힌다 — §4 에 후속 과제로 적는다.

---

## §4 완료 기준 대비 — 다 채웠다

| # | 완료 기준 | 상태 | 근거 |
|---|---|---|---|
| ① | 수령 서명을 만들 수 있다 | ✅ | `POST /claims/intents` · e2e "발급한 문서로 서명하면 서명자가 되뽑힌다" |
| ② | **개별** 전송한다 (배치 금지) | ✅ | `claimFor` 단건. 서비스 스펙 "릴레이어에 claimFor 를 단 한 번 부른다" 가 `batches` 가 비어 있음을 함께 검사 |
| ③ | 수령 가능·완료를 화면이 조회할 수 있다 | ✅ | `GET /me/claims` · `/me/claims/{eventId}`, `claimStatus` 5종 |
| ④ | 확정은 지급 로그를 근거로 한다 | ✅ | API 는 `claimTxHash` 만 쓴다. e2e "접수해도 잔액은 그대로다" · "접수만으로 `claimedAt` 이 찍히지 않는다" |
| ⑤ | 잔액이 증가한다 | ✅ | e2e "잔액이 로그 금액만큼 늘고 수령 시각이 찍힌다" (실 DB) |
| ⑥ | 중복 수령이 막힌다 | ✅ | API 선검사(`CLAIM_ALREADY_CLAIMED`) + 핸들러 조건부 갱신. e2e "두 번 처리해도 잔액은 한 번만" |

---

## §5 남은 위험

| 위험 | 내용 |
|---|---|
| **되돌아간 수령이 `CLAIMING` 으로 남는다** | 체인이 revert 하면 로그가 없어 서버는 그 사실을 모른다. 화면 상한(60초)이 덮고 재시도하면 새 해시로 덮이지만, **DB 만 보면 "보냈는데 아직"과 "되돌아감"이 구분되지 않는다.** 구분하려면 `claimTxHash` 로 체인에 직접 물어야 한다 |
| **`CLAIMING` 이 중복 요청을 막지 않는다** | 의도된 선택이다(§2-3). 방어는 컨트랙트의 `AlreadyClaimed` 하나뿐이고, 첫 트랜잭션이 아직 채굴 전이면 두 번째는 논스만 태우고 되돌아간다 |
| **수령 논스를 저장하지 않는다** | 어떤 논스로 서명했는지 서버가 모른다. 되돌아간 수령의 원인 추적 경로가 `claimTxHash` 하나뿐이다 |
| **수령 가스가 적중자 수에 비례한다** | 배치가 금지돼 1인 1트랜잭션이고, 트랜잭션마다 기본 21,000 gas 가 따로 붙는다. 수령은 정산 후 며칠에 걸쳐 띄엄띄엄 오므로 묶을 수도 없다([ADR-0006](../../adr/0006-chain-write-paths.md)이 배치를 만든 이유가 정확히 이 비용이다). 릴레이어 지갑이 마르면 502 로 실패한다 — **다만 배치보다 낫다.** 배치는 스케줄러가 뒤에서 돌아 조용히 멈추지만, 수령은 사용자가 방금 눌러서 즉시 드러난다 |
| **정산 확정 알림이 없다** | `PENDING_SETTLEMENT` → `CLAIMABLE` 전이를 사용자가 알 방법은 목록을 다시 여는 것뿐이다. 푸시·웹소켓은 범위 밖 |
| **`claimStatus` 를 공유 패키지에 올리지 않았다** | 저장되는 값이 아니라 파생값이라 `@app/shared` 의 "도메인 enum" 규칙에 맞지 않는다고 판단했다. **프론트가 이 5종 문자열을 직접 적게 된다** — 어긋나도 타입이 못 잡는다. FE 붙일 때 재검토 대상 |

## §6 계획서와 달라진 것

| 계획 | 실제 | 왜 |
|---|---|---|
| `claim.integration-spec.ts` 를 따로 | **e2e 하나로 합침** | `bet-placement.e2e-spec.ts` 가 확정 핸들러를 직접 부르는 선례가 있고, 파일을 나누면 같은 픽스처가 두 벌이 된다 |
| — | `claim-status.ts` 를 별도 파일로 분리 | 목록·단건 양쪽이 같은 판정을 써야 해서. 순수 함수라 테스트도 독립적이다 |
| — | **실 체인 통합 스펙 신설** (`rpc-claim.integration-spec.ts`) | 계획서는 실 체인 검증을 §5 "하지 않을 것" 에 두지 않았지만 §7 위험으로만 적어 두었다. 검토 중 실제로 돌려 보기로 했고, 그 과정에서 §3-4 의 논스 드리프트를 찾았다 |
| — | `MOCK_VERIFYING_CONTRACT` 를 claims 전용으로 새로 둠 (`0x…0196`) | 베팅 쪽 상수를 가져오면 모듈 경계를 넘고, 값을 맞출 이유도 없다(두 흐름은 각자 서명하고 각자 검증한다). 185 규약대로 티켓 번호를 박아 가짜임이 드러나게 했다 |

## §7 후속 과제

1. **공유 패키지 빌드 자동화** — `packages/shared` 에 무언가 추가한 뒤 빌드하지 않으면 `be`
   타입체크가 낡은 `dist` 를 본다(§3-3). `be` 의 `typecheck` 앞에 shared 빌드를 거는 것이
   맞아 보이는데, 워크스페이스 스크립트 구성은 이 티켓 범위 밖이라 손대지 않았다
2. **`GET /me/bets`(참여 이력 전체)** — S15P21A503-205. `QUEUED` · `REJECTED` 를 포함한 이력은
   그쪽이 만든다. 응답 필드가 달라 이 티켓의 `/me/claims` 와 합치지 않았다
3. **`docs/ARCHITECTURE.md` 의 "현재 열려 있는 엔드포인트" 표가 낡았다** — 확인해 보니 이
   티켓 이전부터 어긋나 있다. 베팅 접수(`-185`), 결과 확정·취소(`-191`), 래플 5종
   (`-200`~`-204`), 충전 건 조회(`-277`) 가 전부 빠져 있고 이벤트 생성은 201 로 적혀 있는데
   실제는 202 다(`-191` 이 정정). `api_convention` §1 이 *"지금 열려 있는 목록은
   ARCHITECTURE.md 에 있다"* 고 그 표를 가리키므로 방치하면 계속 오해를 만든다.

   **이 티켓에서 고치지 않았다.** 수령 4줄만 더하면 표가 "관리되고 있다"는 인상만 주고
   나머지 누락은 그대로 남는다 — 여러 티켓에 걸친 정리라 별도 `docs/` 티켓이 맞다고 본다.
   범위 밖 변경을 끼워 넣지 않는다는 규칙(CLAUDE.md §2-3)도 같은 방향이다
