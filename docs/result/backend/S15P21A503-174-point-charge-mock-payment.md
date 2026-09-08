# S15P21A503-174 — 포인트 충전 API와 모킹 결제

| 항목 | 값 |
|---|---|
| 티켓 | [S15P21A503-174](https://ssafy.atlassian.net/browse/S15P21A503-174) — [BE] 포인트 충전 API와 모킹 결제 구현 |
| 담당 | 조은진 · 상위 에픽 [S15P21A503-92](https://ssafy.atlassian.net/browse/S15P21A503-92) · Slice 1.0.1 ~ 1.0.4 |
| 브랜치 | `feature/S15P21A503-174-point-charge-mock-payment` (develop `57975db` 기준) |
| 계획서 | [S15P21A503-174-point-charge-mock-payment.md](../../plan/backend/S15P21A503-174-point-charge-mock-payment.md) |
| 결과 | **`POST /api/v1/point-transactions/charges` 하나가 열렸다.** 결제 결과를 원장에 남기고, 성공이면 바인딩 지갑으로 민팅을 전송한 뒤 즉시 응답한다. 완료 기준 셋을 모두 채웠고, **로컬 체인에서 잔액 증가까지 수동으로 확인**했다(§3-3) |

---

## 0. 개념 정리 — 이 문서에 계속 나오는 것들

이 프로젝트를 처음 보는 사람이 걸려 넘어지는 지점부터 정리한다.

| 말 | 뜻 |
|---|---|
| **포인트** | 서비스 안에서만 쓰는 재화. 실제로는 **온체인 토큰**(`PointToken`)이고 소수점이 없다(`decimals = 0`). 값 1 = 1 포인트 |
| **민팅(mint)** | 포인트를 새로 발행하는 것. 컨트랙트의 `mint(to, amount)` 함수이고 **관리자 지갑만** 부를 수 있다 |
| **인덱서** | 체인이 남긴 로그를 주기적으로 읽어 DB 에 반영하는 백그라운드 작업. **온체인 유래 데이터를 DB 에 쓰는 유일한 주체**다(ADR-0002) |
| **원장** | `point_transactions` 테이블. 충전·인출 한 건이 한 줄이다 |
| **바인딩 지갑** | 가입할 때 계정에 묶인 지갑 주소(`users.walletAddress`). 계정당 하나이고 바꿀 수 없다 |
| **모킹 PG** | 실제 결제사가 없다. 프론트가 결제 화면에서 성공/거절을 정해 서버에 알려준다. **실제 재화는 ETH 이고**, 그 전환 설계는 ADR-0005 부록에 있다(§4-7) |

### 0-1. 충전은 왜 세 단계인가

이 티켓을 이해하는 데 필요한 전부다.

```
① 결제 확인   이 티켓   원장 줄 생성 (status = PAID)                    잔액 그대로
② 민팅 제출   이 티켓   mint() 전송 → txHash 를 그 줄에 기록             잔액 그대로
                        ⋯ 채굴 ⋯
③ 민팅 확정   -175     Transfer(from=0x0) 로그 도착
                        → 그 줄 COMPLETED + users.pointBalance 증가      ← 잔액이 느는 유일한 지점
```

**①에서 잔액을 늘리지 않는 것이 설계의 핵심이다.** 늘렸는데 ②가 실패하면 DB 잔액이 체인의
실제 잔액보다 앞서 나간다. 사용자 화면에는 포인트가 보이는데 베팅하면 컨트랙트가 거절한다.
`users.pointBalance` 스키마 주석이 그 관계를 못 박아 두었다 —
*"표시용 선반영 잔액 — 원본은 체인 balanceOf"*.

③은 **이 티켓이 아니다.** [S15P21A503-175](https://ssafy.atlassian.net/browse/S15P21A503-175)
가 이미 만들어 develop 에 머지해 두었고, 이 티켓은 그것이 찾을 줄을 만드는 쪽이다.

### 0-2. 두 티켓이 만나는 지점은 원장 한 줄뿐이다

여기가 이 작업에서 가장 조심해야 했던 곳이다.

```
이 티켓이 만드는 줄        -175 가 찾는 조건
─────────────────────      ─────────────────────────────────
userId    = 결제한 사람     userId    (지갑 주소로 역조회)
direction = 'CHARGE'        direction = 'CHARGE'
status    = 'PAID'          status    = 'PAID'      ← REQUESTED 면 안 붙는다
amount    = 결제 금액       amount    = 로그의 value  ← 1이라도 다르면 안 붙는다
```

**이 조건 어디에도 외래 키가 없다.** 표준 ERC20 `Transfer` 로그에는 `from`·`to`·`value`
셋뿐이라 원장 줄 id 를 실어 보낼 자리가 없고, 충전은 유저 서명이 없어 논스로 이을 수도 없다.

그래서 어긋나면 **예외가 아니라 경고 로그 한 줄만 남고 잔액이 조용히 안 는다.**
그 계약이 실제로 맞는지 확인하는 곳이 아래 e2e 의 마지막 describe 다.

## 1. 구조 — 무엇이 어디에 생겼는가

```
be/
├── prisma/
│   ├── schema.prisma                              [수정] PointTransaction.paymentId 추가
│   └── migrations/20260904011745_point_transaction_payment_id/
│       └── migration.sql                          [신규] 컬럼 + UNIQUE 인덱스
├── src/
│   ├── app.module.ts                              [수정] PointTransactionsModule 등록
│   ├── clients/chain/
│   │   ├── admin-tx.port.ts                       [수정] mint() 추가
│   │   ├── admin-tx.module.ts                     [수정] 토큰 주소 주입
│   │   └── adapters/
│   │       ├── rpc-admin-tx.adapter.ts            [수정] TOKEN_FUNCTIONS + 토큰 Contract
│   │       └── mock-admin-tx.adapter.ts           [수정] mint 기록 + 주소 검증
│   ├── common/errors/codes.ts                     [수정] 충전 도메인 코드 2개
│   └── modules/point-transactions/                [신규 폴더]
│       ├── point-transactions.module.ts
│       ├── point-transactions.controller.ts       POST /point-transactions/charges
│       ├── point-transactions.service.ts          흐름·실패 분류
│       ├── point-transactions.service.spec.ts     단위 17개
│       └── dto/
│           ├── create-charge.request.dto.ts
│           └── create-charge.response.dto.ts
├── test/point-charge.e2e-spec.ts                  [신규] e2e 17개
packages/shared/src/
├── mock-payment.ts                                [신규] MOCK_PAYMENT_RESULTS
└── index.ts                                       [수정] 공개 표면에 추가
docs/ARCHITECTURE.md                               [수정] 엔드포인트 표에 한 줄
```

### 1-1. 요청과 응답

```
POST /api/v1/point-transactions/charges      Authorization: Bearer <token>

{ "paymentId": "mock-pay-01J8XQ", "amount": "10000",
  "paymentResult": "SUCCESS", "failReason": "카드 한도 초과" }   ← failReason 은 선택
```

| 결과 | HTTP | 응답 `status` | 원장 | 민팅 |
|---|---|---|---|---|
| 결제 성공 | **201** | `PAID` | 줄 생성 + `txHash` | 보낸다 |
| 결제 거절 | **201** | `FAILED` | 줄 생성 + `failReason` | **안 보낸다** |
| 같은 `paymentId` 재요청 | 409 | — | 앞선 줄 유지 | 안 보낸다 |
| 체인이 민팅 거절 | 422 | — | 줄이 `FAILED` 로 | 안 나갔다 |
| 체인에 못 보냄 | 502 | — | **줄이 `PAID` 로 남는다** | 알 수 없음 |

**거절도 201 이다.** 결제 거절은 API 호출의 실패가 아니다 — 요청은 정상 처리됐고 원장 줄도
만들어졌다(완료 기준 ①). 4xx 로 돌려주면 프론트가 에러 봉투에서 `id` 를 꺼내야 한다.

**응답에 잔액이 없다.** §0-1 의 이유다. 갱신된 잔액은 `GET /api/v1/me` 를 다시 읽는다.

## 2. 코드 — 무엇을 왜 그렇게 썼는가

### 2-1. `paymentId` — 중복을 막는 유일한 장치 (완료 기준 ②)

```prisma
paymentId String? @unique @db.VarChar(64)
```

베팅은 EIP-712 서명의 논스로 중복을 막는다. **충전에는 서명이 없다** — 백엔드가 자기 지갑으로
민팅하기 때문이다. `api_convention` §8 은 `Idempotency-Key` 헤더를 도입하지 않기로 했으므로
(근거: S15P21A503-210) 본문 필드 + DB UNIQUE 가 그 자리를 대신한다.

**nullable 인 이유**: 인출(`WITHDRAW`) 줄에는 결제가 없다. PostgreSQL 은 NULL 을 서로 다른
값으로 취급하므로 인출 줄이 아무리 많아도 이 UNIQUE 에 걸리지 않는다.

**미리 조회해서 거르지 않는다.** 조회와 INSERT 사이에 같은 요청이 또 들어오면 둘 다 통과한다.
판정을 DB 에 맡기고 `P2002` 를 409 로 옮긴다 — S15P21A503-177 의 `savePending()` 과 같은 판단이다.

### 2-2. `AdminTxPort.mint()` — 대상 컨트랙트가 다른데도 같은 포트

`mint` 는 `PointToken` 의 함수이고 기존 셋(`createEvent`·`settle`·`cancel`)은
`PredictionMarket` 의 함수다. 그래도 포트를 나누지 않았다.

**부르는 계정이 같기 때문이다.** `PointToken._minter` 는 관리자 주소이고, rpc 어댑터는 그
지갑을 `NonceManager` 로 감싸 논스를 순차 배정한다. 포트를 새로 만들면 그 `NonceManager` 가
인스턴스 둘이 되어 같은 계정의 pending 논스를 각자 조회하게 된다 — 한쪽이 다른 쪽을 대체하는
(*replacement transaction underpriced*) 사고가 나는데, 그것이 `NonceManager` 를 쓴 이유 자체다.

그래서 어댑터 안에서 **같은 `signer` 로 `Contract` 만 하나 더** 만든다.

```ts
this.token = new Contract(pointTokenAddress, TOKEN_FUNCTIONS, this.signer);
```

`TOKEN_FUNCTIONS` 를 `ADMIN_FUNCTIONS` 와 합치지 않은 것도 같은 이유다 — 주소가 다르므로
어느 조각이 어느 컨트랙트의 것인지가 코드에서 보여야 한다. 스펙이 셀렉터를 리터럴로 잠그고
(`0x40c10f19`) 커밋된 `PointToken.json` ABI 와도 대조한다.

`CHAIN_POINT_TOKEN_ADDRESS` 는 **이미 있던 환경변수다**(인덱서가 쓰고 있었다). 새로 만들지
않았고 `.env.example` 도 그대로다.

### 2-3. 서비스 — 순서가 설계다

```
① INSERT point_transactions   ← paymentId UNIQUE 가 중복을 막는 지점
② adminTx.mint(지갑, 금액)
③ UPDATE chainId · txHash      ← 완료 기준 ③
④ 즉시 응답
```

**②보다 ①이 먼저다.** 반대로 하면 *이미 나간 민팅을 되돌릴 수 없는 상태에서* UNIQUE 에
걸리는 경우가 생긴다. 중복을 막으려던 장치가 오히려 결제 근거 없는 포인트를 만드는 셈이다.
S15P21A503-177 이 대기 줄을 전송보다 먼저 넣은 것과 같은 판단이다.

**`REQUESTED` 를 거치지 않고 처음부터 `PAID` 로 넣는다.** 모킹 PG 에서는 서버가 결제를
기다릴 대상이 없어서 중간 상태가 실익 없이 상태 기계만 늘린다. 그리고 `REQUESTED` 로 두면
확정 핸들러가 **예외 없이 조용히 건너뛰어** 잔액이 영영 안 는다.

**체인 컬럼 넷 중 둘만 채운다.** `logIndex` · `blockNumber` 는 끝까지 비워 둔다 — 그 좌표를
적는 행위가 확정 핸들러에게 *"이 민팅 로그를 이미 반영했다"* 는 표시이고, API 가 미리 채우면
그 멱등 가드가 오작동한다. `chainId` · `txHash` 는 완료 기준 ③ 때문에 채우고, 나중에 인덱서가
실제 로그 좌표로 덮는다.

### 2-4. 민팅 전송 실패를 두 갈래로 나눈다

| 실패 | 브로드캐스트됐나 | 원장 줄 | 응답 |
|---|---|---|---|
| `REVERTED` · `INSUFFICIENT_GAS_FUNDS` | **아니다** | `FAILED` 로 확정 | 422 `CHARGE_CHAIN_REJECTED` |
| `NONCE_CONFLICT` · `CHAIN_UNREACHABLE` | **모른다** | **`PAID` 로 남긴다** | 502 `CHAIN_SEND_FAILED` |

ethers 는 보내기 전에 `eth_estimateGas` 를 부르고 revert 할 트랜잭션이면 거기서 던진다. 앞의
둘은 체인에 아무것도 남지 않은 것이 확실하다.

뒤의 둘이 중요하다. **갔는지 모르는데 `FAILED` 로 바꾸면**, 실제로 민팅이 성사됐을 때 확정
핸들러가 짝이 되는 `PAID` 줄을 찾지 못한다. 그 핸들러는 유령 포인트를 막으려고 **줄을 새로
만들지 않으므로**, 결제는 됐는데 포인트가 없는 상태가 조용히 남는다. 그래서 `PAID` 로 둔다.

`betting-events.service.ts` 의 `DISCARD_PENDING_ON` 과 같은 판단이고, 이름만 이 도메인에 맞춰
`FAIL_LEDGER_ON` 으로 두었다.

**다만 이 선택에는 대가가 있다** — 같은 `PAID` 잔류라도 실제 결말이 갈리고 한쪽에는 복구
경로가 없다. §4-2 에 따로 적었다.

**`failReason` 은 255자로 자른다.** `point_transactions.failReason` 이 `VarChar(255)` 인데
ethers 의 `message` 는 트랜잭션 전체를 붙여 수백 자가 되기도 한다. 자르지 않으면 컬럼 폭
초과로 UPDATE 가 던지고, 원래 알리려던 전송 실패가 5xx 로 뒤덮인다.

### 2-5. 실패를 삼키는 곳이 하나 있다 — `txHash` 기록

③의 UPDATE 가 실패해도 에러로 응답하지 않고 `warn` 만 남긴다. 이 시점에 민팅은 **이미 체인에
나갔기** 때문이다.

- 에러로 응답하면 실제로 성사된 충전을 실패로 보고하게 되어 사용자가 다시 결제한다
- 줄을 `FAILED` 로 되돌리면 확정 핸들러가 짝을 못 찾아 잔액이 영영 안 는다

삼켰을 때 남는 것은 **해시가 빈 `PAID` 줄 한 줄**이고 민팅 확정에는 영향이 없다 — 그쪽은
`(userId, CHARGE, PAID, amount)` 로 찾지 해시로 찾지 않는다. S15P21A503-271 이 이벤트 생성에서
같은 판단을 했다.

### 2-6. 에러 코드 2개를 새로 열었다

| 코드 | HTTP | 언제 |
|---|---|---|
| `CHARGE_PAYMENT_DUPLICATED` | 409 | 같은 `paymentId` 로 두 번 왔다 |
| `CHARGE_CHAIN_REJECTED` | 422 | 체인이 민팅을 거절했다 |

`CHAIN_SEND_FAILED`(502)는 **이미 있는 코드를 재사용했다.** "체인에 못 보냈다" 는 도메인과
무관한 사실이고, 도메인마다 코드를 만들면 프론트가 같은 뜻의 코드 여러 개에 같은 분기를
반복하게 된다. 그 판단을 `codes.ts` 주석에도 남겼다.

### 2-7. `@app/shared` 에 파일 하나 — 계획서와 다르게 갔다

계획서는 `MOCK_PAYMENT_RESULTS` 를 `statuses.ts` 에 넣는다고 했지만 **별도 파일
`mock-payment.ts` 로 뺐다.** `statuses.ts` 는 머리말에서 스스로를 *"ERD 가 VarChar 로 저장하는
값"* 으로 규정하는데, 이 값은 저장되지 않는다 — 요청 본문에만 실려 와서 상태를 `PAID` 로 갈지
`FAILED` 로 갈지 정하고 사라진다. 같은 파일에 두면 다음 사람이 "이 값도 어딘가 컬럼에
들어가겠거니" 로 읽는다. 파일 머리말에 그 이유를 적어 두었다.

## 3. 검증 결과

전부 실제로 실행했다.

| 명령 | 결과 |
|---|---|
| `pnpm --filter @app/shared test` | ✅ 4 suites / **50 passed** |
| `pnpm --filter be test` (단위) | ✅ 26 suites / **445 passed** |
| `pnpm --filter be test:e2e` | ⚠️ **259 passed / 1 failed** — 실패는 이 티켓과 무관하다(§4-1) |
| `pnpm depcruise` | ✅ no dependency violations (163 modules, 563 dependencies) |
| `pnpm lint` | ✅ Done |
| `pnpm typecheck` | ✅ be · fe · contracts · shared 모두 Done |
| `prisma migrate deploy` | ✅ dev(5442) · test(5443) 양쪽 적용 |
| `prisma migrate diff --exit-code` | ✅ **No difference detected** — 스키마와 마이그레이션이 어긋나지 않았다 |

### 3-1. 완료 기준별로 어디서 확인했는가

| 완료 기준 | 확인한 곳 |
|---|---|
| ① 거절 시 **실패 사유가 남고 포인트가 지급되지 않는다** | 단위 2개(민팅 미호출 · 기본 사유) + e2e 2개(`FAILED` 응답 · 잔액 0 이고 `PAID` 줄 없음) |
| ② **동일 결제 요청이 두 번 처리되지 않는다** | e2e — 같은 `paymentId` 두 번 → 두 번째 409, **행은 하나뿐**. 식별자가 다르면 두 건 다 받는 것도 함께 확인 |
| ③ **전송한 트랜잭션 해시가 원장에 남는다** | e2e — 응답의 `txHash` 와 **DB 행의 값이 같은지**까지 본다 |

### 3-2. 두 티켓의 계약을 실제 행으로 맞대 봤다

e2e 마지막 describe 가 이 작업에서 가장 값어치 있는 부분이다. 충전 API 로 줄을 만든 뒤
`handleTransfer`(S15P21A503-175)를 실 DB 트랜잭션에 태운다.

- 충전 줄이 `COMPLETED` 가 되고 **그때** `pointBalance` 가 는다
- 인덱서가 실제 로그 좌표로 `txHash` 를 덮는다
- **금액이 1이라도 다르면 안 붙는다** — 잔액도 안 늘고 줄이 `PAID` 로 잔류한다
- **거절된 줄에는 민팅이 붙지 않는다**

§0-2 의 "외래 키 없는 결합" 이 실제로 성립하는지를 여기서만 볼 수 있다.

### 3-3. 실체인 수동 검증 — 잔액이 실제로 늘었다

자동 테스트는 전부 목 어댑터 경로라, **실제 `mint()` 트랜잭션이 나가고 로그가 돌아오는
구간**은 손으로 확인했다.

```
pnpm chain:node                    # 로컬 하드햇 (chainId 31337)
pnpm chain:deploy:local            # PointToken · PredictionMarket 배포 + 권한 연결
be/.env → CHAIN_ADAPTER=rpc, 배포 주소 2개, CHAIN_CONFIRMATIONS=0
pnpm dev → Swagger 에서 로그인 → POST /point-transactions/charges
```

확인된 것:

- 응답 즉시 `status = PAID` + `txHash`, **잔액은 그대로**
- 다음 인덱서 폴링에서 원장 줄이 `COMPLETED` 로 전이
- **`users.pointBalance` 가 충전 금액만큼 증가** — 결제가 아니라 민팅 확정 시점에 늘어난다

이로써 §0-1 의 3단계가 실제 체인에서 끝까지 돈다는 것이 확인됐다.

#### 걸린 두 함정 — 다음 사람을 위해

**① `.env` 의 컨트랙트 주소가 배포와 어긋나면 422 `CHARGE_CHAIN_REJECTED` 가 난다.**

하드햇 주소는 배포 **순서**로 정해진다. 예전 `deployments/31337.json` 은 `DemoEmitter` 를
먼저 배포한 기록이라 `PointToken` 이 두 번째 주소였는데, `deploy-local` 은 그것을 만들지
않아 **한 칸씩 당겨진다.** `.env` 를 갱신하지 않으면 `CHAIN_POINT_TOKEN_ADDRESS` 가
`PredictionMarket` 을 가리키게 되고, 거기에는 `mint` 셀렉터가 없어 revert 한다.

증상이 헷갈린다 — `detail` 이 `"require(false)"` 로 온다. 권한 실패(`NotMinter`)와 구분하려면
해당 주소에 `symbol()` 을 불러 보면 된다. 같은 메시지가 나오면 **애초에 PointToken 이
아니다.** 배포 스크립트가 마지막에 출력하는 "백엔드 be/.env 에 넣을 값" 을 그대로 옮기면
생기지 않는 문제다.

**② `CHAIN_CONFIRMATIONS` 는 로컬에서 반드시 `0` 이어야 한다.**

`safeHead = latest − CHAIN_CONFIRMATIONS` 이고, 하드햇은 **트랜잭션이 있을 때만 블록을
만든다.** 배포 직후 높이가 3인 상태에서 `5` 로 두면 `safeHead = −2` 라 인덱서가 매 틱 즉시
`return` 한다. **에러도 경고도 없다** — 충전은 201 로 성공하는데 `PAID` 에서 안 움직이므로
확정 핸들러의 결합 조건(§0-2)을 의심하게 되지만, 실제로는 로그를 **가져오지도 않은** 것이다.

`.env.example` 이 경고해 둔 함정이고, 실제로 걸렸다.

### 3-4. 실행하지 못한 검증

- **프론트 연동.** 충전 화면(S15P21A503-286 ~ -289)이 아직 착수 전이라 실제 호출은 없다.
- **전송 실패 경로의 실체인 재현.** `CHAIN_UNREACHABLE`·`NONCE_CONFLICT` 로 `PAID` 가
  잔류하는 경우(§4-2)는 목으로만 확인했다. 노드를 끄고 재현할 수는 있으나, 그 상태의 복구는
  어차피 이 티켓 범위 밖이다.

## 4. 아직 안 끝난 것 · 남은 위험

### 4-1. ⚠️ e2e 하나가 깨져 있다 — 이 티켓 이전부터

```
relayer.integration-spec.ts:534
  › 3분 이상 지난 SUBMITTED 배치의 멤풀 유실(null 영수증)을 감지하여 복구한다
  expect(received).not.toBeNull()  Received: null
```

**이 티켓 때문이 아니다.** 변경분을 stash 해서 develop 상태로 되돌린 뒤 같은 스펙을 돌려
동일하게 실패하는 것을 확인했다. 릴레이어(S15P21A503-188) 영역이라 여기서 고치지 않는다 —
다른 파트의 코드를 요청 없이 건드리지 않는다는 규칙을 따랐다. **별도 티켓이 필요하다.**

### 4-2. 🔴 전송이 정말 안 나간 충전은 복구 경로가 없다 — 인계 필요

§2-4 에서 `NONCE_CONFLICT` · `CHAIN_UNREACHABLE` 을 `PAID` 로 남기기로 했는데, **같은
`PAID` 잔류라도 실제 결말이 갈린다.**

| 실제로는 | 무슨 일이 일어나나 |
|---|---|
| 트랜잭션이 나갔다 | 인덱서가 `(userId, CHARGE, PAID, amount)` 로 짝을 찾아 `COMPLETED` — **자가 복구된다** |
| 안 나갔다 | 로그가 생기지 않아 아무도 손대지 않는다. **`PAID` 로 영구히 남는다** |

두 번째 줄이 문제다. 사용자 입장에서 막다른 길이 된다.

- 같은 `paymentId` 로 재시도 → UNIQUE 에 걸려 **409 로 막힌다**
- 다른 `paymentId` 로 재시도 → 첫 민팅이 실제로는 성사됐던 경우 **이중 지급**이 된다

어느 쪽인지 서버가 알 수 없으므로, 판별하려면 **"얼마나 오래 `PAID` 였나" 라는 시간 기준**이
필요하다. 그것은 [S15P21A503-277](https://ssafy.atlassian.net/browse/S15P21A503-277)(확정되지
않은 충전 건 조회)의 몫이고, **이 티켓은 판별 가능한 상태를 남기는 데까지만 했다.**

#### -277 담당자(= 나)에게 남기는 주의

🔴 **`txHash IS NOT NULL` 로 좁히면 안 된다.** 전송 자체가 실패한 줄은 `txHash` 가 NULL 인데
**그게 가장 위험한 줄**이다 — 필터로 거르면 영영 안 보인다. 판정은 `status = PAID` + 경과
시간으로 해야 한다.

`txHash` 가 NULL 인 `PAID` 줄은 **두 가지**라는 점도 함께 봐야 한다.

| 경우 | 트랜잭션 | 결말 |
|---|---|---|
| 전송이 실패했다 (502 응답) | 안 나갔거나 알 수 없음 | **복구 경로 없음** ← 이 절의 주제 |
| 전송은 됐는데 해시 기록 UPDATE 가 실패했다 (§2-5) | 나갔다 | 로그가 오면 자가 복구된다 |

두 번째는 시간이 지나면 저절로 `COMPLETED` 가 되므로, 경과 시간 기준이면 자연히 걸러진다.

#### 재민팅 복구 루틴은 만들지 않았다

베팅 배치에는 같은 성격의 루틴이 있다 — S15P21A503-188 의 `recoverBuildingBatchesOnBoot`.
충전에는 없다. **같은 종류의 문제이므로 그쪽 담당자에게 인계한다.** 티켓은 컨벤션상 담당자
본인이 만든다(`jira_convention` §2)이므로 여기서 만들지 않았다.

### 4-3. 프론트와 맞춰야 하는 것 두 가지 — 답을 기다리는 중

담당자(임지영, -286 ~ -289 전부 같은 사람)에게 확인 중이며, 답에 따라 바꿀 곳을 좁혀 두었다.

| 항목 | 지금 구현 | 바뀌면 고칠 곳 |
|---|---|---|
| **거절의 HTTP 상태** | 201 + `status: FAILED` | 컨트롤러 한 줄. **`FAILED` 줄을 남기는 것 자체는 완료 기준이라 고정** |
| **필드명·결제 결과 문자열** | `paymentId` · `amount` · `paymentResult` (`SUCCESS`/`REJECTED`) | DTO 2개 + `@app/shared` 상수 1개. 서비스·DB 컬럼은 프론트 표면과 분리해 두었다 |

FE `-287` 의 완료 기준에 *"거절 시 잔액·**내역**이 변하지 않는다"* 가 있는데, 이 티켓은
*"실패 사유가 남는다"* 다. **원장에는 남기고 화면에서 `FAILED` 를 어떻게 보일지는 FE 가
정한다**로 해석했다. 다르게 읽히면 위 표의 첫 줄이 바뀐다.

### 4-4. `REQUESTED` 상태는 이 흐름에 나타나지 않는다

FE `-288` 이 *"REQUESTED·PAID 는 처리 중으로 표시"* 라고 적어 두었지만, 모킹 PG 에서는 줄이
처음부터 `PAID` 또는 `FAILED` 로 만들어진다. **그 분기는 죽은 코드가 된다.** 화면 동작에는
영향이 없지만 착수 전에 알려야 한다. 실제 PG 를 붙이면 그때 중간 상태가 생긴다.

### 4-5. 모킹이라 감수하는 것 — 서버가 결제를 검증하지 않는다

`paymentResult` 를 서버가 되물어 확인할 방법이 없다. PG 가 없기 때문이다. 클라이언트가
`SUCCESS` 라고 말하면 그대로 민팅된다. **막는 것은 같은 결제가 두 번 처리되는 것뿐**이고
그건 `paymentId` UNIQUE 가 한다. 실제 PG 를 붙이는 티켓이 이 구멍을 닫는다.

### 4-6. 금액 상한이 없다

양수 정수만 검증한다. `999999999999` 를 보내면 그대로 민팅된다. **프론트가 정한 값을 받으면
DTO 검증에 한 줄로 더한다**로 담당자와 합의했다. 지금 임의의 값을 박으면 화면에서 통과한
금액이 서버에서 400 으로 막히는 상태가 된다.

### 4-7. 이 API는 ETH 교환으로 전환되면 **대부분 사라진다**

충전의 실제 재화는 현금이 아니라 **ETH** 다. 지금은 1단계(모킹 PG)라 프론트가 말한 포인트
수를 그대로 민팅하지만, 2단계 설계가 이미
[ADR-0005 부록](../../adr/0005-closed-point-token.md#부록-eth-교환-서비스로-확장할-때)에
적혀 있다. **그 부록은 결정이 아니라 설계 초안**이고, 실제로 넘어갈 때는 새 ADR을 쓴다.

이 티켓과 직접 부딪히는 조항만 옮겨 둔다.

| ADR 조항 | 이 API에 미치는 영향 |
|---|---|
| 부록 §4 — **`mint()` 를 제거한다** | `AdminTxPort.mint` 와 이 서비스의 민팅 전송 단계가 통째로 사라진다 |
| 부록 §4 — **충전 경로를 두 개 열면 안 된다** | 모킹 PG와 ETH 입금의 **병행 금지**. 전환은 추가가 아니라 **교체**다 |
| 부록 §7 — `-174` 는 "할 일을 대부분 잃는다" | 입금은 FE가 컨트랙트를 직접 부르고, 원장 줄은 **인덱서가** 만든다. 이 엔드포인트를 거치지 않는다 |
| 부록 §7 — `statuses.ts` | 오프체인 결제 단계인 **`PAID` 가 없어진다** |
| 부록 §7 — `-175` 인덱서 | 감지 소스가 `mint` → 사용자 `deposit` 으로 바뀔 뿐 로직은 거의 그대로다 |

§4의 근거가 특히 중요하다. 지급 여력 불변식이 `address(this).balance == totalSupply × RATE`
인데, **`mint` 가 하나라도 남으면 담보 없는 PNT가 생긴다.** 그 사람이 인출하면 남의 ETH를
가져가고 마지막 인출자가 못 받는다. 그래서 두 경로 병행이 금지다.

#### 🔴 그때까지 지켜야 하는 것 — `amount` 는 **포인트 수**다

부록 §1이 환율을 **`1 PNT = 10¹² wei`(0.000001 ETH) 고정**으로 제안한다. 환율이 생기는
순간 `point_transactions.amount` 에 무엇을 적을지가 갈린다.

| 컬럼 | 담아야 하는 값 |
|---|---|
| `point_transactions.amount` | **민팅할 포인트 수** (환산 후) |
| 받은 wei | 담을 곳이 **없다** — 남기려면 새 컬럼이 필요하다 |

`amount` 에 받은 wei를 적으면 확정 핸들러가 `Transfer` 로그의 `value`(= PNT 수)와 대조하다
**짝을 못 찾는다.** §0-2 대로 예외가 아니라 경고 한 줄만 남고 잔액이 조용히 안 는다.
지금은 1:1이라 이 구분이 보이지 않으므로, 환율을 도입하는 사람이 먼저 읽어야 한다.

#### `paymentId` 를 `VarChar(64)` 로 둔 이유

"입금 트랜잭션 해시(66자)를 넣게 될 테니 미리 넓히자" 는 검토했다가 접었다. **ETH 입금은
이 API를 거치지 않으므로 이 컬럼을 쓰지 않는다**(위 §7 행). 중복 방지도 이미 있는
`@@unique([chainId, txHash, logIndex])` 가 맡는다. 쓰지 않을 컬럼을 미리 넓힐 이유가 없다.

### 4-8. 금액이 같은 동시 충전 두 건은 어느 줄에 붙을지 임의다

확정 핸들러가 `(userId, CHARGE, PAID, amount)` 로 가장 오래된 줄을 찾으므로, 같은 금액 두 건이
동시에 `PAID` 이면 1번 민팅이 1번 신청에 붙는다고 단정할 수 없다(생성 시각 오름차순이라
결정적이긴 하다). **총액과 완료 줄 개수는 정확하고**, 한 건만 민팅되면 나머지가 `PAID` 로
잔류해 실패 신호가 된다. 표준 ERC20 인 이상 없앨 수 없는 한계이고 -175 담당자가 이미 그렇게
정리했다. 이 티켓에서 새로 생긴 문제가 아니다.
