# S15P21A503-174 — 포인트 충전 API와 모킹 결제

| 항목 | 값 |
|---|---|
| 티켓 | [S15P21A503-174](https://ssafy.atlassian.net/browse/S15P21A503-174) |
| 제목 | [BE] 포인트 충전 API와 모킹 결제 구현 |
| 상위 에픽 | [S15P21A503-92](https://ssafy.atlassian.net/browse/S15P21A503-92) — [DEV] 1.0 사용자가 포인트를 충전한다. (모킹 PG) |
| 슬라이스 | 1.0.1 ~ 1.0.4 |
| 브랜치 | `feature/S15P21A503-174-point-charge-mock-payment` (develop `57975db` 기준) |
| 담당 | 조은진 (BE) |
| 완료 기준 | ① 거절 케이스에서 **실패 사유가 남고 포인트가 지급되지 않는다** ② **동일 결제 요청이 두 번 처리되지 않는다** ③ **전송한 트랜잭션 해시가 원장에 남는다** |

> 티켓 본문이 설계를 하나 못 박아 두었다 — *"충전은 유저 서명이 없어 EIP-712 논스로 중복을
> 막을 수 없다. 결제 요청 식별자 UNIQUE 로 막으며(api_convention §8 은 Idempotency-Key 를
> 도입하지 않았다), 해당 컬럼 추가가 필요하다."* 이 계획서는 그 결정을 전제로 쓴다.

---

## 1. 왜 이 작업이 필요한가

이 서비스에서 **포인트가 생겨나는 경로는 충전 하나뿐이다.** 가입은 포인트를 주지 않고
(`users.pointBalance` 기본값 0), 베팅·정산은 이미 있는 포인트를 옮길 뿐이다. 충전이 없으면
에픽 1.1(이벤트 생성) 이후의 모든 흐름이 데이터 없이 멈춘다.

**읽는 쪽은 이미 도착해 있다.** [S15P21A503-175](https://ssafy.atlassian.net/browse/S15P21A503-175)
(민팅 확정 인덱서 핸들러)가 `57975db` 로 머지돼 있고, 그 핸들러는 `point_transactions` 에
있는 **`status = PAID` 인 줄을 찾아 완료 처리**한다. 그 줄을 만드는 주체가 없어서 지금은
민팅 로그가 와도 다음 경고만 남기고 건너뛴다.

```
짝이 되는 PAID 충전 줄이 없어 건너뜀 — to=0x… value=…
```

즉 **이 티켓이 없으면 175 는 영원히 아무 일도 하지 않는다.** 반대로 이 티켓이 들어오면
`chain_events` 에 쌓여 있던 과거 민팅 로그도 replay 로 되살아난다(175 결과 문서).

프론트도 대기 중이다. [S15P21A503-287](https://ssafy.atlassian.net/browse/S15P21A503-287)이
*"신청 경로는 `POST /api/v1/point-transactions/charges` 이며, 백엔드 미구현이라 목업
어댑터로 진행한다"* 고 적어 두었다 — **경로는 이미 프론트가 알고 있다.**

## 2. 현재 상태

### 있는 것

| 것 | 위치 | 이 티켓과의 관계 |
|---|---|---|
| `point_transactions` 테이블 | `be/prisma/schema.prisma` | 줄을 넣을 곳. **결제 식별자 컬럼만 없다** |
| `CHARGE_STATUSES` = `REQUESTED` `PAID` `COMPLETED` `FAILED` | `packages/shared/src/statuses.ts` | 상태 문자열의 단일 정본 |
| `POINT_DIRECTIONS` = `CHARGE` `WITHDRAW` | 같은 파일 | `direction` 값 |
| 민팅 확정 핸들러 (`Transfer(from=0x0)`) | `be/src/indexer/handlers/transfer.ts` | **이 티켓의 소비자.** `PAID` 줄을 찾아 `COMPLETED` + 잔액 증가 |
| `PointToken.mint(to, amount)` — `onlyMinter` | `contracts/contracts/PointToken.sol:263` | 부를 대상. 민터 = 관리자 지갑 |
| `AdminTxPort` (`createEvent` · `settle` · `cancel`) | `be/src/clients/chain/admin-tx.port.ts` | **민팅을 여기에 더한다** (§3-2) |
| `CHAIN_POINT_TOKEN_ADDRESS` 환경변수 | `be/src/common/config/env.schema.ts` | 이미 있다. 지금은 인덱서만 쓴다 |
| 전송 → 해시 기록 → 실패 분류 패턴 | `betting-events.service.ts` (S15P21A503-177 · -271) | **그대로 따라간다.** 같은 모양의 문제다 |

### 없는 것

- `point-transactions` 모듈 자체 (`be/src/modules/` 에 폴더가 없다)
- 결제 요청 식별자 컬럼 → **마이그레이션이 필요하다**
- `AdminTxPort.mint()` — 어댑터 두 개(mock · rpc) 모두
- 충전 도메인 에러 코드

### 이 에픽에서 **내 티켓이 아닌 것**

| 티켓 | 내용 | 왜 여기서 안 하나 |
|---|---|---|
| [-277](https://ssafy.atlassian.net/browse/S15P21A503-277) | 확정되지 않은 충전 건 조회 | 별도 티켓(같은 담당). 이 티켓이 만든 `PAID` + `txHash` 를 읽는 쪽 |
| [-205](https://ssafy.atlassian.net/browse/S15P21A503-205) | [BE] 마이페이지 잔액·이력 조회 API | 충전 **내역 조회**는 그쪽이다(같은 담당). FE [-289](https://ssafy.atlassian.net/browse/S15P21A503-289)가 그 티켓과 경로를 맞추기로 돼 있다 |
| [-286](https://ssafy.atlassian.net/browse/S15P21A503-286) · [-287](https://ssafy.atlassian.net/browse/S15P21A503-287) · [-288](https://ssafy.atlassian.net/browse/S15P21A503-288) | 충전 화면 3종 | FE |

> 슬라이스 1.0.4 *"충전 내역을 기록한다"* 중 **기록**만 이 티켓이고 **조회**는 -205 다.
> 완료 기준 ③(트랜잭션 해시가 원장에 남는다)이 기록 쪽에 해당한다.

## 3. 무엇을 할 것인가

### 3-0. 흐름 한 장

```
FE(모킹 결제 화면)                 BE (이 티켓)                        체인 / 인덱서
──────────────────────────────────────────────────────────────────────────────────
 결제 성공/거절 확인
       │
       └─ POST /point-transactions/charges
          { paymentId, amount, paymentResult }
                              │
                거절 ─────────┤ INSERT status=FAILED + failReason      (끝. 포인트 없음)
                              │
                성공 ─────────┤ ① INSERT status=PAID  ← paymentId UNIQUE 가 중복을 막는 지점
                              │ ② adminTx.mint(지갑, amount)
                              │ ③ UPDATE txHash·chainId (완료 기준 ③)
                              │ ④ 즉시 응답 (201)
                              │                              ⋯ 채굴 ⋯
                              │                        Transfer(from=0x0) → 175 가
                              │                        같은 줄을 COMPLETED + 잔액 증가
```

**잔액은 여기서 늘리지 않는다.** 결제 성공만으로 늘리면 민팅이 실패했을 때 DB 잔액이 체인보다
앞서 나가고, 사용자는 쓸 수 없는 포인트를 보게 된다 — 175 의 파일 주석이 못 박은 규칙이다.

### 3-1. 스키마 — 결제 요청 식별자 (완료 기준 ②)

`be/prisma/schema.prisma` 의 `PointTransaction` 에 한 컬럼을 더한다.

```prisma
  /// 모킹 PG 의 결제 요청 식별자. **CHARGE 전용이라 nullable 이다** —
  /// WITHDRAW 줄에는 결제가 없다. PostgreSQL 은 NULL 을 서로 다른 값으로 보므로
  /// 인출 줄이 아무리 많아도 이 UNIQUE 에 걸리지 않는다.
  paymentId String? @unique @db.VarChar(64)
```

- 마이그레이션: `pnpm migrate` → `pnpm generate` (CLAUDE.md §7 순서)
- 이름은 `20260903_point_transaction_payment_id` 형태가 된다

> **왜 UNIQUE 가 중복 방지의 전부인가.** 애플리케이션에서 미리 조회해 걸러도 그 사이에 같은
> 요청이 또 들어오면 둘 다 통과한다. 177 의 `savePending()` 이 같은 판단을 이미 했다 —
> *"중복 판정은 DB UNIQUE 가 한다."*

### 3-2. `AdminTxPort` 에 `mint` 를 더한다

`mint` 는 **`PointToken`** 의 함수이고 `createEvent`·`settle`·`cancel` 은 **`PredictionMarket`**
의 함수다. 대상 컨트랙트가 다른데도 같은 포트에 넣는 이유가 둘 있다.

1. **호출자가 같은 지갑이다.** `PointToken._minter` 는 관리자 주소이고
   (`env.schema.ts` 주석: *"createEvent·settle·cancel 과 포인트 민팅을 이 계정으로 보낸다"*),
   `RpcAdminTxAdapter` 는 그 지갑을 `NonceManager` 로 감싸 논스를 순차 배정한다.
   **포트를 새로 만들면 `NonceManager` 인스턴스가 둘이 되어 같은 논스를 다투게 된다** —
   그 클래스가 막으려던 바로 그 사고다.
2. 포트 파일이 스스로를 *"관리자가 체인에 트랜잭션을 보내는 유일한 통로"* 로 정의한다.

| 파일 | 변경 |
|---|---|
| `admin-tx.port.ts` | `mint(to: string, amount: bigint): Promise<SentTx>` 추가 |
| `adapters/rpc-admin-tx.adapter.ts` | `TOKEN_FUNCTIONS` ABI 조각 + `CHAIN_POINT_TOKEN_ADDRESS` 에 묶은 `Contract` 하나 추가 |
| `adapters/mock-admin-tx.adapter.ts` | `AdminCall` 유니온에 `{ method: 'mint', to, amount }` 추가 |
| `admin-tx.module.ts` | rpc 분기에서 토큰 주소를 읽어 어댑터에 넘긴다 |

`.spec.ts` 3종(port 는 없음, 어댑터 2종 + 모듈)에 해당 케이스를 더한다. 특히
`rpc-admin-tx.adapter.spec.ts` 는 **셀렉터를 리터럴로 잠그는** 기존 방식을 따른다 —
`mint(address,uint256)` 의 셀렉터가 바뀌면 즉시 깨져야 한다.

### 3-3. 모듈 — `be/src/modules/point-transactions/`

| 파일 | 내용 |
|---|---|
| `point-transactions.module.ts` | `PrismaModule` · `AdminTxModule` 을 가져온다 |
| `point-transactions.controller.ts` | `@Controller('point-transactions')` · `@Post('charges')` · 인증 필요(`@Public()` 안 붙임) |
| `point-transactions.service.ts` | 아래 §3-4 |
| `dto/create-charge.request.dto.ts` | `paymentId` · `amount` · `paymentResult` |
| `dto/create-charge.response.dto.ts` | `id` · `status` · `amount` · `chainId` · `txHash` · `failReason` |
| `point-transactions.service.spec.ts` | 단위 테스트 |

`app.module.ts` 에 모듈을 등록한다.

**요청 DTO**

| 필드 | 규칙 | 근거 |
|---|---|---|
| `paymentId` | 문자열, 1~64자, 필수 | 모킹 PG 가 준 식별자. UNIQUE 의 대상 |
| `amount` | **정수 문자열**, 1 이상 | 금액은 항상 문자열(api_convention §5). PointToken `decimals = 0` |
| `paymentResult` | `'SUCCESS'` \| `'REJECTED'` | 모킹 결제 결과 |
| `failReason` | 선택, 최대 255자 | 거절 사유. 없으면 서버가 기본 문구를 넣는다 |

정의되지 않은 파라미터는 전역 `ValidationPipe` 의 `forbidNonWhitelisted` 가 400 으로 막는다.

**응답(201)** — 성공/거절 **둘 다 201** 이다. 이유는 §5 열린 질문 B.

### 3-4. 서비스 — 순서가 설계다

```
① 지갑 주소 조회 (users)
② INSERT point_transactions           ← 여기서 UNIQUE 가 중복을 막는다
     거절: status=FAILED, failReason   → 응답. 끝
     성공: status=PAID
③ adminTx.mint(walletAddress, amount)
④ UPDATE chainId · txHash             ← 완료 기준 ③
⑤ 응답
```

**②가 ③보다 먼저인 것이 핵심이다.** 반대로 하면 민팅을 보낸 뒤 INSERT 가 UNIQUE 에 걸리는
경우가 생기고, 그때는 **이미 나간 민팅을 되돌릴 수 없다.** 177 이 대기 줄을 전송보다 먼저
넣은 것과 같은 판단이다.

**민팅 전송 실패의 처리** — 177 의 `DISCARD_PENDING_ON` 을 그대로 옮긴다.

| 실패 | 브로드캐스트됐나 | 줄 처리 | 응답 |
|---|---|---|---|
| `REVERTED` · `INSUFFICIENT_GAS_FUNDS` | **아니다** (ethers 가 `eth_estimateGas` 에서 던진다) | `FAILED` + `failReason` | 422 `CHARGE_CHAIN_REJECTED` |
| `NONCE_CONFLICT` · `CHAIN_UNREACHABLE` | **모른다** | **`PAID` 로 남긴다** | 502 `CHAIN_SEND_FAILED` |

두 번째 칸이 중요하다. 갔는지 모르는데 `FAILED` 로 바꾸면, 실제로 민팅이 성사됐을 때 175 가
짝이 되는 `PAID` 줄을 못 찾아 **결제는 됐는데 포인트가 없는 상태가 조용히 남는다.**
`PAID` 로 두면 로그가 도착하는 순간 정상 결합된다.

⚠️ **남는 위험 — 전송이 정말 안 나간 경우.** 위 두 실패는 "갔는지 모른다" 이므로
결과가 갈리는데, 한쪽에는 복구 경로가 없다.

| 실제로는 | 무슨 일이 일어나나 |
|---|---|
| 나갔다 | 인덱서가 `(userId, CHARGE, PAID, amount)` 조건으로 짝을 찾아 `COMPLETED` — **자가 복구된다** |
| 안 나갔다 | 로그가 생기지 않으므로 아무도 손대지 않는다. `PAID` + `txHash` NULL 로 **영구히 남는다** |

두 번째 줄이 문제다. 같은 `paymentId` 로 재시도하면 UNIQUE 에 걸려 409 로 막히고, 다른
`paymentId` 로 보내면 첫 민팅이 실제로 성사됐을 때 이중 지급이 된다. 어느 쪽인지 판별하려면
**"얼마나 오래 `PAID` 였나" 라는 시간 기준**이 필요하고 그것은 -277 의 몫이다.

같은 성격의 복구 루틴이 베팅 배치에는 있다 — S15P21A503-188 의 `recoverBuildingBatchesOnBoot`.
충전에는 없다. 재민팅 복구는 S15P21A503-303 으로 분리했다 (§5).

**④의 실패는 삼킨다.** 이 시점에 트랜잭션은 이미 체인에 나갔다. 에러로 응답하면 실제로
성사된 충전을 실패로 보고하게 되고, 사용자가 다시 결제한다. -271 이 같은 판단을 했다.

### 3-5. 에러 코드

`be/src/common/errors/codes.ts` 에 **충전 도메인 구획**을 새로 연다. 이 도메인의 첫 티켓이라
이름을 여기서 정한다(코드 파일 주석의 규칙).

| 코드 | HTTP | 언제 |
|---|---|---|
| `CHARGE_PAYMENT_DUPLICATED` | 409 | 같은 `paymentId` 가 이미 있다 (완료 기준 ②) |
| `CHARGE_CHAIN_REJECTED` | 422 | 체인이 민팅을 거절했다 (revert · 가스 부족) |

`CHAIN_SEND_FAILED`(502)는 **이미 있는 코드를 재사용**한다 — 도메인과 무관하게 "보내지
못했다" 이고, 새로 만들면 프론트가 같은 뜻의 코드 두 개에 분기를 만들게 된다.

### 3-6. `@app/shared` — 결제 결과 상수

`paymentResult` 문자열을 프론트와 백엔드가 각자 리터럴로 적으면 오타가 런타임까지 간다.
상태 문자열의 단일 정본은 `@app/shared` 라는 것이 api_convention §9 이므로 거기에 둔다.

```ts
/** 모킹 PG 의 결제 결과. 실제 PG 를 붙이면 이 상수는 사라진다. */
export const MOCK_PAYMENT_RESULTS = ['SUCCESS', 'REJECTED'] as const;
```

`statuses.ts` 에 넣고 `index.ts` 에서 내보낸다. `statuses.spec.ts` 의 기존 검사 패턴에 맞춰
한 케이스를 더한다.

> **이것은 다른 파트의 영역이 아니다** — `packages/shared` 는 세 파트 공용이고, 이 상수를
> 소비할 FE 티켓(-287)이 아직 시작되지 않았다. 다만 이름을 FE 담당자와 맞춰야 한다(§5-C).

### 3-7. 문서

`docs/ARCHITECTURE.md` 의 **"현재 열려 있는 엔드포인트"** 표에 한 줄을 더한다. 그 표는
엔드포인트당 한 줄 규칙이다.

## 4. 검증

| 단계 | 확인 방법 |
|---|---|
| 스키마 컬럼이 들어갔다 | `pnpm migrate` 후 `pnpm generate` — `PointTransaction.paymentId` 가 생성 타입에 있다 |
| **거절이면 포인트가 지급되지 않는다** (완료 기준 ①) | 단위: `paymentResult=REJECTED` → `adminTx.mint` 가 **불리지 않고** 줄이 `FAILED` + `failReason` |
| **같은 결제가 두 번 처리되지 않는다** (완료 기준 ②) | e2e: 같은 `paymentId` 로 두 번 POST → 두 번째가 409 `CHARGE_PAYMENT_DUPLICATED`, `point_transactions` 는 1줄 |
| **txHash 가 원장에 남는다** (완료 기준 ③) | e2e: 성공 요청 후 DB 를 읽어 `txHash` · `chainId` 가 `MockAdminTxAdapter` 가 돌려준 값과 같다 |
| 175 와 실제로 결합된다 | 통합: 이 API 로 `PAID` 줄을 만들고 → `Transfer(from=0x0, to=지갑, value=amount)` 픽스처를 인덱서에 태워 → `COMPLETED` + `pointBalance` 증가 |
| 전송 실패 분류 | 단위: `MockAdminTxAdapter.failNext('REVERTED')` → `FAILED` + 422 / `failNext('CHAIN_UNREACHABLE')` → **`PAID` 유지** + 502 |
| 비로그인 차단 | e2e: 토큰 없이 POST → 401 |
| 린트·타입체크 | MR 직전 `pnpm lint` · `pnpm typecheck` **각각 한 번** |

통합·e2e 는 실 DB(`db-test`, 5443)가 필요하다 — 기존 스펙들과 같은 전제다.

## 5. 하지 않을 것

- **충전 내역 조회 API** — S15P21A503-205 (FE -289 가 그쪽과 경로를 맞춘다)
- **확정되지 않은 충전 건 조회** — S15P21A503-277.
  ⚠️ **그 티켓에서 `txHash IS NOT NULL` 로 좁히면 안 된다.** 전송 자체가 실패한 줄은
  `txHash` 가 NULL 이고, 그게 가장 위험한 줄이다 — 판정은 `status = PAID` + 경과 시간으로 한다
- **민팅 재전송·복구 루틴** — S15P21A503-303. 이 티켓은 **판별 가능한 상태(`PAID` 유지)를
  남기는 데까지**만 한다. 복구는 S15P21A503-188(운송 복구 루틴)과 같은 문제이므로 그 담당자가
  맡기로 했다. 위험의 내용은 §3-4 표에 있다
- **포인트 인출**(`burn`) — S15P21A503-198 · -199. `Transfer(to=0x0)` 자리는 175 가 비워 뒀다
- **`users.pointBalance` 증가** — 175 의 몫이다. 여기서 건드리면 이중 반영이 된다
- **`chainId` · `txHash` · `logIndex` · `blockNumber` 중 `logIndex`·`blockNumber` 기록** —
  인덱서 영역이다. 175 담당자가 코멘트로 명시했다. `chainId`·`txHash` 는 완료 기준 ③ 때문에
  채우되, 175 가 실제 로그 좌표로 덮는다(그쪽 구현이 그렇게 돼 있음을 확인했다)
- **실제 PG 연동** — 모킹이다
- **충전 금액 상한·프리셋 금액** — 양수 정수만 검증한다. 상한은 프론트가 값을 정해서 주면
  그때 맞춘다(§6-D). 지금 임의의 값을 박으면 화면에서 통과한 금액이 서버에서 막힌다
- **FE 코드 변경** — 이 티켓은 BE 전용이다
- 인접 코드 리팩터링 — `AdminTxPort` 에 메서드를 더하는 것 외에 기존 흐름을 건드리지 않는다

## 6. 열린 질문 — 시작 전에 정해야 한다

### A. 엔드포인트를 하나로 둘까, 둘로 나눌까 → ✅ **A안으로 정했다**

| | **A안 — 한 번에 (채택)** | B안 — 신청 / 결제확인 분리 |
|---|---|---|
| 경로 | `POST /point-transactions/charges` 하나 | `POST …/charges` (REQUESTED) + `POST …/charges/{id}/payment-result` |
| `paymentId` 발급 | 프론트(모킹 PG) | 서버 |
| `REQUESTED` 상태 | 실제로는 나타나지 않는다 | 정식 중간 상태 |
| 근거 | FE -287 이 **경로를 하나만** 적어 두었다. 최소 구현 | 실제 PG 흐름(리다이렉트 → 콜백)에 가깝다 |

프론트가 이미 경로 하나를 전제로 목업을 만들고 있고, 모킹 PG 에서 서버가 결제를 "기다릴"
일이 없어 중간 상태가 실익 없이 상태 기계만 늘린다.

⚠️ **A안이면 `REQUESTED` 상태가 응답에 영영 나타나지 않는다.** FE -288 이
*"REQUESTED·PAID 는 처리 중으로 표시"* 라고 적어 두었으므로 그 분기는 죽은 코드가 된다.
화면 동작에는 영향이 없다.

**담당자가 갈리는 문제는 없다** — 충전 화면 네 티켓(-286 · -287 · -288 · -289)이 **전부
임지영 한 사람**이다. 경로를 전제한 사람과 `REQUESTED` 를 적어 둔 사람이 같다. 그래도
`REQUESTED` 가 안 온다는 사실은 착수 전에 전달한다.

### B. 결제 거절의 응답 코드 — 201 인가 4xx 인가 → ⏳ **FE 확인 대기. 201 로 만들어 둔다**

**방침: 최대한 프론트에 맞춘다.** 다만 -287 담당자 확인이 아직이라, 그 답이 오기 전까지는
아래 형태로 만들어 두고 답이 오면 맞춘다.

**임시 결정: 201 + `status: 'FAILED'` + `failReason`.**

거절은 API 호출의 실패가 아니다. 요청은 정상 처리됐고 결과가 "거절" 일 뿐이다. 만들어진
리소스를 4xx 로 돌려주면 프론트가 에러 봉투에서 `id` 를 꺼내야 한다.

⚠️ **FE -287 의 완료 기준과 문구가 부딪힌다** — 거기에는 *"거절 시 사유가 표시되며 잔액·
**내역**이 변하지 않는다"* 고 돼 있다. 이 티켓(BE)은 *"실패 사유가 남는다"* 다.

**`FAILED` 줄을 남기는 것 자체는 협상 대상이 아니다** — 완료 기준 ①이 그것이다. 갈리는
것은 **응답의 HTTP 상태 하나**이고, 그건 컨트롤러 한 줄이라 나중에 바꾸는 비용이 거의 없다.
"내역이 변하지 않는다" 는 **화면에서 `FAILED` 를 어떻게 보일지의 문제**로 읽었다.

### C. 요청 필드명·결제 결과 문자열 → ⏳ **FE 확인 대기. 아래 이름으로 만들어 둔다**

- 결제 결과 문자열: `'SUCCESS'` / `'REJECTED'` (§3-6)
- 요청 필드명: `paymentId` · `amount` · `paymentResult`

B 와 같은 대화에서 확인된다. **바뀔 경우 손대는 곳을 DTO 두 개와 `@app/shared` 상수 하나로
가둬 둔다** — 서비스·원장 컬럼 이름은 프론트 표면과 분리한다.

### D. 금액 상한 → ✅ **두지 않는다. 프론트가 정한 값에 나중에 맞춘다**

BE 는 **양수 정수**만 검증한다(상한 없음). 상한 값은 프론트가 정해서 주기로 했고, 받으면
DTO 검증에 한 줄로 더한다. **지금 임의의 값을 박아 두지 않는다** — 프론트가 다른 값을
쓰면 사용자가 화면에서 통과한 금액이 서버에서 400 으로 막히는 상태가 된다.
