# [S15P21A503-185] 베팅 접수 API와 잔액 선반영 차감 — 작업 계획

| | |
|---|---|
| 티켓 | [S15P21A503-185](https://ssafy.atlassian.net/browse/S15P21A503-185) [BE] 베팅 접수 API와 잔액 선반영 차감 구현 |
| 상위 에픽 | [S15P21A503-11](https://ssafy.atlassian.net/browse/S15P21A503-11) [DEV] 1.4 사용자가 포인트를 걸고 배팅을 한다 |
| 담당 | 조은진 |
| 브랜치 | `feature/S15P21A503-185-bet-placement` ← `develop`(`b6d1f71`) |
| 선행 | 전부 머지 완료 — `-183`·`-184`(컨트랙트) · `-186`·`-187`·`-188`(릴레이어) · `-189`(인덱서) · `-263`(replay FK) · `-306`(BIGINT 가드) |
| 완료 기준 | ① 차감은 **조건부 갱신**으로 동시 요청의 이중 통과를 막는다<br>② **논스 발급과 접수를 한 트랜잭션**으로 처리한다<br>③ **1인 1이벤트 제약과 금액 범위**를 접수 시점에 검증한다 |

---

## 1. 왜 이 작업이 필요한가

### 1-1. 소비자가 전부 먼저 만들어졌다

베팅 한 건이 체인에 올라가 확정되기까지의 경로에서 **`bets` 행을 읽는 쪽은 이미 다 있고, 만드는 쪽만 비어 있다.**

```
[FE] 서명                             ← 아직 없음 (별도 티켓)
   │  POST /api/v1/bets
   ▼
[이 티켓]  bets INSERT(QUEUED) + pointBalance 차감   ← 단일 트랜잭션
   │
   ▼
[릴레이어 -186]  QUEUED·batchId=null 을 모아 placeBetBatch 전송
   │
   ▼
[컨트랙트 -184]  항목별 ①서명 ②만료 ③논스 ④이벤트 ⑤중복 ⑥금액 ⑦잔액
   │              통과 → BetPlaced / 거절 → BetRejected (배치를 되돌리지 않음)
   ▼
[인덱서 -189]  (walletAddress, nonce) 로 되짚어 CONFIRMED / REJECTED + 환불
```

즉 이 티켓은 설계 자유도가 낮다. 대신 **지켜야 할 계약이 이미 코드로 고정돼 있다.**

### 1-2. 완료 기준 3개는 전부 "먼저 깎는다"에서 파생됐다

접수 API는 체인이 확정하기 전에 `users.pointBalance` 를 **먼저 깎는다**(선반영 차감). 안 깎으면 잔액 10000인 사용자가 1초 안에 10000짜리 베팅을 다섯 번 넣을 수 있다 — 체인 확정은 수십 초 뒤라 그때까지 잔액이 그대로이기 때문이다.

먼저 깎는 대신 **책임이 생긴다.** 체인이 거절하면 반드시 되돌려야 한다. 그 환불 경로는 `-189`(온체인 거절)와 `-186`(만료)이 이미 만들었다. **이 티켓은 깎는 쪽만 만든다.**

| 완료 기준 | 막으려는 사고 |
|---|---|
| ① 조건부 갱신 | 동시 요청이 같은 잔액을 보고 **둘 다 통과**해 잔액보다 많이 걸리는 것 |
| ② 한 트랜잭션 | **"포인트가 깎였다"와 "되돌릴 열쇠(논스)가 저장됐다"가 갈라지는 것** |
| ③ 접수 시점 검증 | 어차피 거절될 요청이 **잔액을 수십 초 묶고** 배치 자리를 먹는 것 |

### 1-3. ②의 "열쇠"가 무슨 뜻인가 — 조용한 실패가 이 티켓의 주적이다

체인 로그에는 우리 DB의 행 번호가 없다. 인덱서가 결과를 되짚는 열쇠는 **`(walletAddress, nonce)` 하나뿐**이다(`be/src/indexer/handlers/bet.ts` 의 `findBet`).

```
BetPlaced / BetRejected 도착
  → (walletAddress, nonce) 조회
      0건  → warn 한 줄 남기고 건너뜀   (던지면 인덱서 전체가 멈추므로)
      2건  → warn 한 줄 남기고 건너뜀   (어느 행인지 고를 수 없으므로)
      1건  → 정상 처리
```

**0건·2건 어느 쪽이든 에러가 나지 않는다.** 그 건은 확정도 거절도 되지 않고 `QUEUED` 로 남고, 접수 때 깎은 포인트는 복구되지 않는다. 서버 로그를 보기 전에는 아무도 모른다.

`-189` 담당자가 착수 전에 [티켓 코멘트](https://ssafy.atlassian.net/browse/S15P21A503-185?focusedCommentId=219098)로 이 규약을 미리 넘겼다. 이 계획서는 그 요청을 전부 반영한다.

---

## 2. 현재 상태

### 2-1. 이미 있는 것 (읽고 맞춰야 하는 계약)

| # | 계약 | 근거 |
|---|---|---|
| C1 | `nonce` 는 **앞자리 0 없는 10진 문자열**. `BigInt(저장값).toString() === 저장값` | `indexer/handlers/args.ts` · 티켓 코멘트 |
| C2 | `walletAddress` 는 **소문자** | `bet.ts:findBet` · `common/auth/authenticated-user.ts` |
| C3 | `chainId` · `txHash` · `logIndex` · `blockNumber` · `failReason` 은 **비워 둔다** (인덱서 소유) | `schema.prisma` 주석 · 티켓 코멘트 |
| C4 | `signature` · `nonce` · `deadline` · `amount` · `optionIndex` 는 **접수가 소유**. 로그와 다르면 인덱서는 쓰지 않고 warn 만 남긴다 | `bet.ts` 대조 블록 |
| C5 | `status='QUEUED'` · `batchId=null` 이어야 릴레이어가 집어간다 | `relayer.service.ts:planAndSubmitBatch` |
| C6 | 릴레이어가 읽는 필드: `walletAddress · optionIndex · amount · nonce · deadline · signature · event.chainEventId` | `relayer.service.ts:buildAndSubmitBatch` |
| C7 | `deadline`(Date) → `BigInt(Math.floor(ms/1000))` 로 체인에 간다 | `rpc-relayer-tx.adapter.ts:133` |
| C8 | 서명 타입 `Bet(uint256 eventId,address bettor,uint8 optionIndex,uint256 amount,uint256 nonce,uint64 deadline)` | `packages/shared/src/eip712.ts:66` |
| C9 | `optionIndex` 범위는 **접수 API가 `betting_options` 로 막는 것이 전제** | `PredictionMarket.sol:_checkBet` 주석이 `-185` 를 명시 |

`@app/shared` 에 필요한 것이 전부 있고 **이 티켓이 첫 소비자다** — `BET_EIP712_TYPES` · `buildEip712Domain` · `issueNonce` · `BET_STATUSES`. `-227` 이 *"부를 쪽이 없는 것을 공유 자산으로 만들지 않는다"* 로 남겨 둔 것을 이제 쓴다.

### 2-2. 없는 것

- `be/src/modules/bets/` — 모듈 자체가 없다
- `bets` 에 `(walletAddress, nonce)` 유니크 — 지금 유니크는 `[eventId, walletAddress]` · `[chainId, txHash, logIndex]` 둘뿐 (`schema.prisma:320`)
- FE 베팅 화면 — `fe/src/features` 에 `bets` 가 없다

### 2-3. 🔴 FE 가 지금 상태로는 올바른 서명을 만들 수 없다

서명 대상에는 **온체인 이벤트 번호**와 **마켓 컨트랙트 주소**가 들어간다(C8, `buildEip712Domain`). 그런데

- 공개 이벤트 목록은 **DB PK 만 내려준다.** DTO 주석이 *"온체인 이벤트 번호(`chainEventId`)가 아니라 이 값이 API 의 식별자다"* 라고 못 박고 있다 (`betting-events-page.response.dto.ts:30`)
- `fe/.env` 의 컨트랙트 주소 자리는 **주석 처리된 채 비어 있다** (`# VITE_<이름>_CONTRACT_ADDRESS=`)

**틀린 값으로도 서명은 정상적으로 만들어진다.** 체인이 역산할 때 다른 주소가 나올 뿐이고, 그 결과는 `SIGNATURE_INVALID` 거절 → 수십 초 뒤 환불이다. **프론트에서는 원인이 보이지 않는다.**

→ 그래서 §3-1 의 결정이 필요했다.

---

## 3. 설계 결정 (사용자 확인 완료)

### D1. 서명 재료를 백엔드가 통째로 만들어 준다

`POST /bets/intents` 가 **서명할 문서 전체**를 돌려주고, FE 는 그대로 지갑에 넘겨 서명만 한다.

- FE 가 채워 넣을 값이 없다 → §2-3 의 두 구멍이 사라진다
- 다른 티켓의 DTO(`betting-events`)를 건드리지 않는다
- 티켓 문구의 **"논스 발급"** 이 말 그대로 성립한다
- **완료 기준 ②를 어기지 않는다** — intents 는 **DB 에 아무것도 쓰지 않는다.** 논스가 영속화되는 지점은 접수 트랜잭션 하나뿐이다

> 사용자가 받은 문서를 고쳐 보낼 수 있다. 그래서 **접수 시점에 §4-3 의 검사를 전부 다시 한다.** 발급은 편의고 판정은 접수와 체인이 한다.

### D2. 서명을 백엔드가 검증한다

`ethers.verifyTypedData` 로 복구한 주소가 토큰 주인의 바인딩 지갑과 같은지 본다.

- 안 해도 자금은 안 샌다(온체인 `BetRejected` → 인덱서 환불). 다만 **접수 성공 → 수십 초 뒤 조용한 실패**가 되고 그동안 잔액이 묶인다
- D1 로 도메인·번호를 서버가 정하므로, 여기서 걸리는 것은 **실제로 남의 서명이거나 본문을 고쳐 보낸 경우**뿐이다

### D3. `@@unique([walletAddress, nonce])` 를 추가한다 ⚠️ 스키마 변경

- `-189` 가 판단을 이 티켓에 넘겼다(결과 문서 §4-4). 지금은 `take: 2` 로 **탐지만** 하고 예방을 못 한다
- 기존 `[eventId, walletAddress]` 는 **같은 경기** 재사용만 막는다. **다른 경기에 같은 논스**는 안 막히는데, 그 경우가 §1-3 의 "2건 → 둘 다 건너뜀"을 만든다
- 온체인 규칙(`isNonceUsed`, 계정당 논스 평생 1회)과 같은 제약이다. DB 가 체인과 다른 말을 하지 않게 한다
- **지금 `bets` 행을 만드는 코드가 없어 실질 0건이다. 마이그레이션이 가장 싼 타이밍이다**

### D4. 거절된 뒤 같은 경기에 다시 걸 수 없다 — 이번 범위에서는 막는다

`[eventId, walletAddress]` 는 상태를 보지 않아서 `REJECTED` + 환불 뒤에도 자리를 차지한다. **온체인보다 엄격하다**(체인은 성공한 베팅만 참가로 친다 — `_bets[...].amount != 0`).

- 완료 기준이 요구한 것은 *"1인 1이벤트 제약을 접수 시점에 검증"* 이고 409 가 문구 그대로다
- D2·D3 를 채택하면 실질적으로 남는 거절 경로는 **만료(체인·릴레이어 장애)** 하나다
- 되게 하려면 `REJECTED` 행을 제자리에서 재활용해야 하는데, 그러면 **늦게 도착한 옛 논스 로그**의 처리(ADR-0006 §결정 3)를 다시 논증해야 한다. 그리고 *"실패한 베팅을 다시 걸 수 있어야 하는가"* 는 제품 결정이다

→ **결과 문서의 "남은 위험"에 명시하고, MR 시점에 후속 티켓 여부를 다시 논의한다.**

### D5. 접수 응답에 `pointBalance` 를 싣는다

충전 API 는 일부러 잔액을 뺐다 — *"결제 성공으로는 잔액이 늘지 않기 때문"*. 베팅은 반대로 **이 트랜잭션에서 실제로 깎인다.** 조건부 갱신의 반환값이라 추가 조회도 없다.

`api_convention` §6-4 가 *"베팅 접수 즉시 차감(선반영)하므로 인출 가능액이 `pointBalance` 와 같다"* 로 이 값의 의미를 이미 정의해 두었다.

→ Swagger 에 **"접수 시점의 값이며 정본은 `GET /me`"** 와 **충전과 다른 이유**를 함께 적는다. 이유를 안 적으면 다음 사람이 "일관성 없다"고 고치려 든다.

### D6. `MAX_BIGINT` 를 공용으로 옮긴다 — 단, 가드가 필요한 곳은 `amount` 가 아니라 `eventId` 다

**처음 계획이 틀렸고 검토 중에 바로잡았다.**

`amount` 는 이 가드가 필요 없다. 경기별 상한 검사(`amount <= maxBet`)가 먼저 돌고, `maxBet` 자체가 `BIGINT` 컬럼값이라 **그 검사를 통과한 금액은 자동으로 컬럼 범위 안**이다. 20자리 금액은 DB 에 닿기 전에 422 로 걸린다.

대신 **`eventId` 에 필요하다.** 경기를 찾으려고 그대로 조회에 들어가므로, 범위를 넘으면 드라이버가 던지고 500 이 난다 — `-277` 이 충전 건 조회 `id` 에서 겪은 것과 **같은 자리**다.

| | 값 | 응답 | 이유 |
|---|---|---|---|
| `eventId` 범위 초과 | 가드 필요 | **404** | *"그런 번호의 경기는 존재할 수 없다"* — 조회 실패와 결론이 같다 (`-277` 과 같은 판단) |
| `amount` 범위 초과 | 가드 불필요 | 422 | `maxBet` 검사가 이미 막는다 |

상수는 지금 `point-transactions.service.ts:52` 에 있는데, `depcruise` 의 `no-cross-module-import` 가 **모듈 간 직접 import 를 error 로 막는다.** 복제하면 숫자와 주석이 두 벌이 되어 언젠가 한쪽만 고쳐진다. **공용으로 옮기는 것이 유일한 선택지다.**

> ⚠️ **금액이 안전한 이유가 "검사 순서"에 의존한다.** 나중에 차감을 앞으로 당기거나 상한 검사를 뒤로 미루면 500 이 조용히 돌아온다. → 코드 주석 + **20자리 금액이 422(500 아님)를 받는 테스트**로 순서를 고정한다.

### D7. 서명 도메인의 마켓 주소 — mock 모드는 코드 폴백을 쓴다. `.env` 를 건드리지 않는다

D1·D2 는 `verifyingContract`(마켓 컨트랙트 주소)가 있어야 동작한다. 그런데 `env.schema.ts` 는 이 값을 **`CHAIN_ADAPTER=rpc` 일 때만 필수**로 두고, 로컬·CI 는 `mock` 으로 돌아 값이 없다.

**필수로 올리지 않는다.** 이유는 둘이다.

1. **팀원 전원이 각자 `.env` 를 고쳐야 한다.** 설정 파일 변경은 공지와 수작업을 강요한다
2. **`.env.example` 이 이미 금지하고 있다** — *"주소는 직접 적지 말고 배포 스크립트가 만든 `contracts/deployments/<chainId>.json` 의 `contracts.<이름>.address` 에서 읽어온다."* 주소는 배포마다 바뀌므로(하드햇은 배포 순서로 주소가 정해진다) 예시 파일에 박으면 다음 배포에 바로 낡은 값이 된다

대신 **서비스에서 폴백한다.**

```ts
// mock 모드 전용 자리표시자. rpc 모드에서는 절대 쓰이지 않는다 —
// env.schema 의 refine 이 "rpc 면 CHAIN_MARKET_ADDRESS 필수" 를 이미 강제하므로
// 실제 체인에 붙는 순간 진짜 주소가 없으면 부팅이 실패한다.
const MOCK_VERIFYING_CONTRACT = '0x0000000000000000000000000000000000000185';
```

- **서명 검증은 두 모드에서 똑같이 돈다.** 앞서 배제한 *"주소가 없으면 검증을 건너뛴다"* 와 다르다 — 달라지는 것은 상수 하나뿐이고, 가짜라는 것이 주소만 봐도 드러난다(티켓 번호를 박았다)
- mock 에는 대조할 체인이 없다. **FE 와 BE 가 같은 문자열만 쓰면 검증이 성립하고, D1 덕분에 그 문자열은 BE 가 내려준다** — 자동으로 같아진다
- 🔴 **이 폴백을 `env.schema` 의 `default` 로 넣으면 안 된다.** 그러면 *"rpc 면 필수"* 검사가 항상 통과해, **진짜 체인에 가짜 주소로 붙는 사고**가 난다. 반드시 서비스에서 `?? 폴백` 으로 처리한다

---

## 4. 무엇을 할 것인가

### 4-1. `POST /api/v1/bets/intents` — 서명 재료 발급 (200, DB 쓰기 없음)

```jsonc
// 요청
{ "eventId": "12", "optionIndex": 0, "amount": "10000" }

// 응답 — 지갑에 그대로 넘길 수 있는 모양
{
  "primaryType": "Bet",
  "domain":  { "name": "PredictionMarket", "version": "1",
               "chainId": 31337, "verifyingContract": "0x…" },
  "types":   { "EIP712Domain": [...], "Bet": [...] },
  "message": { "eventId": "7", "bettor": "0xabc…", "optionIndex": 0,
               "amount": "10000", "nonce": "17320…", "deadline": 1767225600 }
}
```

- **`types` 에 `EIP712Domain` 을 포함한다.** FE 지갑 코드는 라이브러리를 끼지 않고 `provider.request` 로 직접 말을 건다(`fe/src/features/wallet/lib/messageSigning.ts`). `eth_signTypedData_v4` 는 이 항목을 요구한다. 빠지면 **지갑이 서명 창을 띄우지 않는다**
- `message.eventId` 는 **온체인 번호**(`chainEventId`), 요청의 `eventId` 는 **DB PK** — 이름이 겹치므로 Swagger 와 주석에 못 박는다
- `bettor` 는 토큰 주인의 바인딩 지갑. **본문에서 받지 않는다** (충전 API 가 지갑을 안 받는 것과 같은 이유 — 소유권 검사가 아예 없어진다)
- `deadline` = `min(now + 10분, closesAt)` 의 유닉스 초
  - **상한을 `closesAt` 으로 두는 이유**: 그 뒤에는 체인이 어차피 `EVENT_NOT_OPEN` 으로 거절한다. 새 상수를 만들지 않고 도메인 값에서 끌어온다
  - **하한(10분)을 두는 이유**: 배치가 계속 실패해도 그 시간이 지나면 릴레이어가 만료 처리해 **잔액을 되돌려준다.** 상한이 없으면 깎인 잔액이 며칠 묶일 수 있다
  - 환경변수로 빼지 않는다 — 요청받지 않은 설정 옵션을 만들지 않는다(CLAUDE.md §2-2)
- 발급 시점에 §4-3 의 ②~⑥ 을 미리 돌린다(빠른 실패용). 판정은 접수가 한다

### 4-2. `POST /api/v1/bets` — 접수 (201)

```jsonc
// 요청
{ "eventId": "12", "optionIndex": 0, "amount": "10000",
  "nonce": "17320…", "deadline": 1767225600, "signature": "0x…" }

// 응답
{ "id": "31", "status": "QUEUED", "eventId": "12", "optionIndex": 0,
  "amount": "10000", "nonce": "17320…",
  "deadlineAt": "2026-09-04T20:00:00.000Z", "pointBalance": "40000" }
```

- **요청의 `deadline` 은 유닉스 초 정수다.** `api_convention` §5 는 시각을 ISO 8601 로 정했지만, 이 값은 *시각*이기 전에 **서명 대상 정수**다. 형식을 바꾸면 왕복 변환에서 1초라도 어긋나는 순간 서명이 깨진다
- **응답의 `deadlineAt` 은 ISO 8601 이다.** 화면이 읽는 값이라 컨벤션을 따른다. 이름을 다르게 해서 *"서명 입력"과 "표시용 시각"* 을 섞지 않는다
- 금액·ID·논스는 **문자열**(§5 — bigint 정밀도)

### 4-3. 검사 순서 — 이 순서 자체가 안전장치다

```
① DTO 형식                     (정규식·enum)            → 400 VALIDATION_FAILED
② eventId 범위 가드            ← DB 조회 전에 막는다     → 404 NOT_FOUND
③ 이벤트 + 선택지 조회
④ 이벤트 상태 · 화면 마감 전    (closesAt − CLOSE_MARGIN) → 409 BET_EVENT_CLOSED
⑤ optionIndex 존재             (betting_options, C9)    → 400 VALIDATION_FAILED
⑥ 금액 범위                    (minBet ≤ amount ≤ maxBet) → 422 BET_AMOUNT_OUT_OF_RANGE
⑦ deadline 범위                (now+만료마진 < d ≤ closesAt) → 400 VALIDATION_FAILED
⑧ 서명 검증                    (D2)                     → 400 SIGNATURE_INVALID
⑨ 단일 트랜잭션
     조건부 차감                                          → 422 BET_INSUFFICIENT_BALANCE
     bets INSERT (QUEUED)                                 → 409 BET_ALREADY_PLACED
                                                          → 409 BET_NONCE_DUPLICATED
```

**②가 ③보다 앞이고 ⑥이 ⑨보다 앞인 것이 핵심이다**(D6). `amount` 가 DB 로 가는 유일한 지점은 ⑨이고, 그때는 이미 `maxBet` 이하임이 보장돼 있다.

### 4-4. 완료 기준 ①·② — 하나의 트랜잭션

```ts
await this.prisma.$transaction(async (tx) => {
  // ① 조건부 갱신 — where 에 잔액 조건을 넣는 것이 핵심이다.
  //    읽고→비교하고→쓰면 그 사이가 비어 동시 두 요청이 같은 잔액을 보고 둘 다 통과한다.
  //    Prisma 7 은 update 의 where 에 비유니크 필터를 허용한다(불일치 시 P2025).
  const user = await tx.user.update({
    where: { id: userId, pointBalance: { gte: amount } },
    data: { pointBalance: { decrement: amount } },
    select: { pointBalance: true },
  });

  // ② 같은 트랜잭션 — 논스·서명·deadline 이 여기서 처음 영속화된다.
  //    체인 컬럼 4종과 failReason 은 비워 둔다 (C3 — 인덱서 소유).
  const bet = await tx.bet.create({ data: { …, status: QUEUED } });

  return { bet, pointBalance: user.pointBalance };
});
```

- `P2025` → 422 `BET_INSUFFICIENT_BALANCE`
- `P2002` → 어느 유니크인지로 분기: `[eventId, walletAddress]` → 409 `BET_ALREADY_PLACED` / `[walletAddress, nonce]` → 409 `BET_NONCE_DUPLICATED`
- 롤백되면 잔액도 행도 없다 = *"아무 일도 없었다"* 가 정확한 결과

### 4-5. 에러 코드 5종 추가

`api_convention` §4 — *"다른 도메인은 그 도메인의 첫 티켓이 프론트와 맞춰서 정한다"*. **이 티켓이 베팅 도메인의 첫 티켓이다.** FE 에 베팅 코드가 아직 없으므로 여기서 정하고 인계한다. 접두사 규약은 폐기됐으므로 강제 사항이 아니다 — 도메인이 드러나게만 짓는다.

| 코드 | 상태 | 언제 | FE 가 할 일 |
|---|---|---|---|
| `BET_EVENT_CLOSED` | 409 | 마감됐거나 `OPEN` 이 아니다 | 목록 새로고침 |
| `BET_ALREADY_PLACED` | 409 | 1인 1이벤트 위반 | 내 베팅 보여주기 |
| `BET_NONCE_DUPLICATED` | 409 | 논스 재사용 | **intents 부터 다시** |
| `BET_AMOUNT_OUT_OF_RANGE` | 422 | `minBet`·`maxBet` 밖 | 범위 안내 |
| `BET_INSUFFICIENT_BALANCE` | 422 | 조건부 갱신 실패 | 충전 유도 |

`SIGNATURE_INVALID`(400) · `VALIDATION_FAILED`(400) · `NOT_FOUND`(404) 는 **기존 코드를 재사용**한다.

> `api_convention` §2 를 따랐다 — *"리소스 상태 때문이면 409, 요청 값 자체가 규칙 위반이면 422"*, 그리고 표가 **"마감 후 베팅·중복 베팅"을 409 로** 명시한다. 초안에서 422 로 잡았던 것을 바로잡았다.

### 4-6. 파일

```
be/src/common/bigint-range.ts                      신규   MAX_BIGINT + -306 의 주석 이사
be/src/modules/point-transactions/
  point-transactions.service.ts                    수정   지역 상수 → import 로 교체
be/src/modules/bets/
  bets.module.ts                                   신규
  bets.controller.ts                               신규   POST /bets/intents · POST /bets
  bets.service.ts                                  신규   검증 · 조건부 차감 트랜잭션
  bet-signature.ts                                 신규   도메인 조립 · verifyTypedData (D2)
  dto/create-bet-intent.request.dto.ts             신규
  dto/create-bet-intent.response.dto.ts            신규
  dto/create-bet.request.dto.ts                    신규
  dto/create-bet.response.dto.ts                   신규
  bets.service.spec.ts                             신규
be/src/app.module.ts                               수정   BetsModule 등록
be/src/common/errors/codes.ts                      수정   +5
be/prisma/schema.prisma                            수정   @@unique([walletAddress, nonce])
be/prisma/migrations/<ts>_bet_wallet_nonce_unique  신규
be/.env.test · be/.env.example                     수정   CHAIN_MARKET_ADDRESS (§7 확인 필요)
be/test/bet-placement.e2e-spec.ts                  신규
docs/plan|result/backend/S15P21A503-185-*.md       신규
```

`packages/shared` 는 **건드리지 않는다.** 필요한 것이 전부 있다(§2-1).

---

## 5. 검증

| # | 단계 | 확인 방법 |
|---|---|---|
| 1 | **동시 요청이 이중 통과하지 않는다** (①) | e2e — 잔액 10000, 8000짜리 두 요청 `Promise.all` → 하나만 201, 잔액 정확히 2000 |
| 2 | 차감과 행 생성이 갈라지지 않는다 (②) | e2e — 잔액 부족 요청 후 `bets` 0건 · 잔액 불변 |
| 3 | 1인 1이벤트 (③) | e2e — 같은 경기 두 번 → 409 `BET_ALREADY_PLACED`, 두 번째는 차감 없음 |
| 4 | 금액 범위 (③) | e2e — `minBet−1` · `maxBet+1` → 422 |
| 5 | **20자리 금액이 500 이 아니라 422** (D6 순서 고정) | e2e — `"99999999999999999999"` |
| 6 | **범위를 넘은 `eventId` 가 500 이 아니라 404** (D6) | e2e — `eventId: "99999999999999999999"` |
| 7 | 화면 마감 경계 | e2e — `closesAt − CLOSE_MARGIN` 직전/직후 → 201 / 409 |
| 8 | **논스가 10진 정규형으로 저장된다** (C1) | 유닛 — 저장값에 `BigInt(v).toString() === v` |
| 9 | **인덱서가 되짚을 수 있다** (C1·C2 종단) | 통합 — 접수 → `BetPlaced` 픽스처 주입 → `CONFIRMED` 로 전이 |
| 10 | 릴레이어가 집어간다 (C5·C6) | 통합 — 접수 후 `relayer.processBatches()` → 배치에 실림 |
| 11 | 인덱서 소유 컬럼이 비어 있다 (C3) | 유닛 — 생성 직후 체인 4종 `null` |
| 12 | 서명 검증 (D2) | e2e — 남의 키 서명 / 금액을 고친 본문 → 400 |
| 13 | 논스 유니크 (D3) | e2e — 다른 경기에 같은 논스 → 409 |
| 14 | **`bets` 가 있어도 replay 가 돈다** | 기존 `replay.integration-spec.ts` — `-263` 이 예언한 지점이 처음 현실이 된다 |

> **9번이 이 티켓의 진짜 회귀 테스트다.** `-189` 결과 문서가 남긴 최대 위험이 *"논스 표기 규약이 코드로 강제되지 않는다"* 이고, 그 강제를 이 테스트가 대신한다.

MR 직전에 `pnpm lint` · `pnpm typecheck` **각각 한 번**, 그리고 `pnpm test`.

---

## 6. 하지 않을 것

- 배치 편성·전송(`-186`) · 마감 잡(`-187`) · 운송 복구(`-188`) · 확정·거절(`-189`) — 전부 완료됨
- 수령(`-195`) · 인출(`-198`) — 도메인만 공유하고 서명 타입이 다르다
- 마일리지 적립(`-197`)
- **내 베팅 목록 조회** — 별도 티켓
- **FE 코드** — `fe/**` 를 한 줄도 고치지 않는다. FE 신규 작업(타입 서명 함수 · API 모듈 · 화면)은 별도 티켓이고, 에픽 1.4 아래에 **FE 티켓이 아직 없다**
- `betting-events` 모듈의 DTO — D1 덕분에 불필요해졌다
- `contracts/deployments/31337.json` — 로컬 재배포로 수정돼 있으나 **생성물이자 블록체인 파트 영역이다. 커밋에 포함하지 않는다**

---

## 7. 열린 질문 — 확인 필요

### Q1. `CHAIN_MARKET_ADDRESS` 를 mock 모드에서도 필수로 올릴까

D2(서명 검증)와 D1(도메인 발급)은 **마켓 주소가 있어야** 동작한다. 그런데 `env.schema.ts` 는 이 값을 **`CHAIN_ADAPTER=rpc` 일 때만 필수**로 두고 있다. mock 으로 도는 로컬·CI 에는 값이 없다.

- **권장**: `env.schema.ts` 의 `refine` 을 고쳐 **항상 필수**로 올리고, `.env.example` · `.env.test` 에 로컬 hardhat 배포 주소를 채운다
- 근거: 주소가 없으면 베팅 접수가 **부팅은 되는데 호출하면 죽는다.** 설정 누락은 부팅 시점에 드러나야 한다(`CLOSE_MARGIN_SECONDS` 가 같은 이유로 기본값이 없다)
- 대가: **팀원들이 각자 `.env` 에 한 줄 추가해야 한다.** 공지 필요
- 대안(비권장): 주소가 없으면 서명 검증을 건너뛴다 → 조건부 동작은 "검증이 실제로 도는지"를 알 수 없게 만든다

### Q2. (MR 시점) D4 후속 티켓을 만들 것인가

거절된 뒤 재참여 불가 문제. **결과 문서를 쓸 때 다시 꺼낸다.**

---

## 8. 커밋 계획 (허락 받고 진행)

| # | 메시지 | 대상 |
|---|---|---|
| 1 | `docs: [S15P21A503-185] 베팅 접수 API 작업 계획 추가` | 이 문서 |
| 2 | `feat: [S15P21A503-185] bets 논스 유니크 제약 추가` | `schema.prisma` · 마이그레이션 |
| 3 | `refactor: [S15P21A503-185] BIGINT 범위 상수를 공용으로 이동` | `common/bigint-range.ts` · `point-transactions.service.ts` |
| 4 | `feat: [S15P21A503-185] 베팅 접수 API와 잔액 선반영 차감 구현` | `modules/bets/**` · `app.module.ts` · `codes.ts` |
| 5 | `test: [S15P21A503-185] 베팅 접수 동시성·검증 테스트 추가` | `be/test/bet-placement.e2e-spec.ts` |
| 6 | `docs: [S15P21A503-185] 베팅 접수 결과 문서 추가` | `docs/result/backend/…` |

`git add` 는 경로를 개별 지정한다. `contracts/deployments/31337.json` 이 들어가지 않는지 staged diff 로 확인한다.
