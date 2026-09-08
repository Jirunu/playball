# [S15P21A503-185] 베팅 접수 API와 잔액 선반영 차감 — 작업 결과

| | |
|---|---|
| 티켓 | [S15P21A503-185](https://ssafy.atlassian.net/browse/S15P21A503-185) |
| 브랜치 | `feature/S15P21A503-185-bet-placement` ← `develop`(`b6d1f71`) |
| 계획서 | [`docs/plan/backend/S15P21A503-185-bet-placement.md`](../../plan/backend/S15P21A503-185-bet-placement.md) |
| 완료 기준 | ① 조건부 갱신으로 동시 이중 통과 차단 ② 논스 발급과 접수를 한 트랜잭션 ③ 1인 1이벤트·금액 범위를 접수 시점에 검증 |

---

## 1. 만든 것

### 1-1. 엔드포인트 둘

| 메서드 | 경로 | 하는 일 |
|---|---|---|
| `POST` | `/api/v1/bets/intents` | 지갑이 서명할 EIP-712 문서를 통째로 발급한다. **DB 에 아무것도 쓰지 않는다** (200) |
| `POST` | `/api/v1/bets` | 서명을 저장하고 포인트를 선반영 차감하며 대기열에 넣는다 (201) |

발급 단계를 둔 이유는 **프론트가 올바른 서명을 만들 수 없었기 때문**이다. 서명 대상에는 온체인 이벤트 번호와 마켓 컨트랙트 주소가 들어가는데, 공개 목록 API 는 DB 기본키만 내려주고(`betting-events-page.response.dto.ts:30` 이 *"온체인 이벤트 번호가 아니라 이 값이 API 의 식별자다"* 로 못 박고 있다) `fe/.env` 의 컨트랙트 주소 자리는 비어 있다.

**틀린 값으로도 서명은 정상적으로 만들어진다.** 실패는 수십 초 뒤 온체인 `SIGNATURE_INVALID` 거절로만 드러나고 프론트에서는 원인이 보이지 않는다. 서버가 문서를 통째로 주면 그 실패 경로가 사라지고, **다른 티켓의 DTO 를 고치지 않아도 된다.**

### 1-2. 완료 기준 ①·② — 하나의 트랜잭션

```ts
await this.prisma.$transaction(async (tx) => {
  const deducted = await tx.user.updateMany({
    where: { id: userId, pointBalance: { gte: amount } },   // ← 판정과 차감이 한 문장
    data: { pointBalance: { decrement: amount } },
  });
  if (deducted.count === 0) throw BET_INSUFFICIENT_BALANCE;  // 422

  const bet = await tx.bet.create({ /* 논스·서명·deadline 이 여기서 처음 영속화된다 */ });
  const after = await tx.user.findUniqueOrThrow({ select: { pointBalance: true } });
  return { bet, pointBalance: after.pointBalance };
});
```

`-202`(응모 투입)가 마일리지에 쓴 것과 같은 형태다. 읽고→비교하고→쓰면 그 사이가 비어 **동시 두 요청이 같은 잔액을 보고 둘 다 통과한다.**

논스를 위한 **별도 저장소도 발급 단계 저장도 만들지 않았다.** 영속화 지점이 이 트랜잭션 하나뿐이라 *"포인트는 깎였는데 되돌릴 열쇠가 없는"* 상태가 구조적으로 생기지 않는다.

### 1-3. 완료 기준 ③ — 검사 순서가 곧 안전장치다

```
① eventId 범위 가드   → 404   ← DB 조회 전에 막는다
② 이벤트·선택지 조회
③ 상태 · 화면 마감     → 409
④ 선택지 실재          → 400
⑤ 금액 범위            → 422  ← 여기서 amount 가 BIGINT 안에 들어옴이 보장된다
⑥ deadline 범위        → 400
⑦ 서명 검증            → 400
⑧ 트랜잭션: 조건부 차감 → 422 / 접수 행 → 409
```

발급과 접수가 ①~⑤ 를 **공유한다**(`loadBettableEvent`). 갈라지면 발급은 통과하는데 접수가 막히는 조합이 생기고, 사용자는 지갑 승인까지 하고 나서 거절당한다.

### 1-4. 스키마 — `@@unique([walletAddress, nonce])` 추가

마이그레이션 `20260904230946_bet_wallet_nonce_unique` (인덱스 하나).

`-189` 가 판단을 이 티켓에 넘긴 건이다. 기존 `[eventId, walletAddress]` 는 **같은 경기** 재사용만 막고, **다른 경기에 같은 논스**를 쓰는 경우가 남았다. 그러면 인덱서의 유일한 조회 열쇠 `(walletAddress, nonce)` 가 2건을 반환하고, 그 핸들러는 어느 쪽인지 고를 수 없어 **둘 다 건너뛴다** — 확정도 거절도 되지 않고 깎인 포인트가 복구되지 않으며 **예외가 나지 않는다.**

온체인 규칙(`isNonceUsed`, 계정당 논스 평생 1회)과 같은 제약이라 DB 가 체인과 다른 말을 하지 않게 됐다.

### 1-5. 에러 코드 5종

`BET_EVENT_CLOSED`(409) · `BET_ALREADY_PLACED`(409) · `BET_NONCE_DUPLICATED`(409) · `BET_AMOUNT_OUT_OF_RANGE`(422) · `BET_INSUFFICIENT_BALANCE`(422).

`api_convention` §4 가 *"다른 도메인은 그 도메인의 첫 티켓이 프론트와 맞춰서 정한다"* 로 정했고 베팅 도메인의 첫 티켓이 이것이다. FE 에 베팅 코드가 아직 없어 여기서 정하고 인계한다. 409/422 구분은 같은 문서 §2 를 따랐다 — **리소스 상태 때문이면 409, 요청 값 자체가 규칙 위반이면 422.** 표가 *"마감 후 베팅·중복 베팅"* 을 409 로 명시한다(계획 초안의 422 를 바로잡았다).

`SIGNATURE_INVALID` · `VALIDATION_FAILED` · `NOT_FOUND` 는 기존 코드를 재사용했다.

### 1-6. 계획서에서 바뀐 것 — 가드가 필요한 곳은 `amount` 가 아니라 `eventId` 였다

`amount` 에는 `MAX_BIGINT` 가드가 **필요 없다.** 경기별 상한 검사(`amount <= maxBet`)가 쿼리보다 먼저 돌고, `maxBet` 자체가 `BIGINT` 컬럼값이라 그 검사를 통과한 금액은 자동으로 범위 안이다. 충전에는 그런 상한이 없어서 `-306` 이 가드를 유일한 방어로 두었던 것이다.

대신 **`eventId` 에 필요했다.** 경기를 찾으려고 그대로 조회에 들어가므로 범위를 넘으면 드라이버가 던져 500 이 된다 — `-277` 이 충전 건 조회에서 겪은 자리와 같다. 응답은 404 다(*"가리킬 수 있는 경기가 없다"* 는 조회 실패와 결론이 같다).

`MAX_BIGINT` 는 `be/src/common/bigint-range.ts` 로 옮겼다. `depcruise` 의 `no-cross-module-import` 가 모듈 간 직접 import 를 error 로 막아 가져다 쓸 수 없고, 복제하면 숫자와 주석이 두 벌이 되어 언젠가 한쪽만 고쳐진다.

### 1-7. `.env` 를 건드리지 않았다

서명 도메인에 필요한 마켓 주소는 `CHAIN_ADAPTER=rpc` 일 때만 필수라 mock 으로 도는 로컬·CI 에는 없다. **필수로 올리지 않았다** — 팀원 전원이 각자 `.env` 를 고쳐야 하고, `.env.example` 이 *"주소는 직접 적지 말고 `contracts/deployments/<chainId>.json` 에서 읽어온다"* 로 하드코딩을 이미 금지하고 있다(배포마다 주소가 바뀐다).

대신 서비스에서 `?? MOCK_VERIFYING_CONTRACT`(`0x…0185`)로 메운다. **서명 검증은 두 모드에서 똑같이 돈다** — 달라지는 것은 상수 하나뿐이고, mock 에는 대조할 체인이 없으며 FE 는 그 값을 서버에게 받으므로 항상 일치한다. `rpc` 모드는 기존 refine 이 실제 주소를 강제하므로 폴백이 닿지 않는다.

---

## 2. 검증 결과

| 대상 | 결과 |
|---|---|
| `be/test/bet-placement.e2e-spec.ts` | **34/34 통과** |
| `be/src/modules/bets/bet-signature.spec.ts` | **7/7 통과** |
| 백엔드 유닛 전체 (`pnpm --filter be test`) | **512/512 통과 (29 스위트)** |
| 백엔드 e2e 전체 (`pnpm --filter be test:e2e`) | **350 통과 (21 스위트, 스킵 1)** |
| `pnpm lint` | 통과 |
| `pnpm --filter be typecheck` | 통과 |
| **로컬 실 체인 수동 확인** (hardhat + `CHAIN_ADAPTER=rpc`) | **전 구간 통과** — 아래 §2-1 |

### 2-1. 실 체인 왕복 — mock 이 아니라 진짜 체인에서 한 번 돌렸다

e2e 는 `CHAIN_ADAPTER=mock` 이라 체인이 실제로 응답하지 않는다. 그래서 로컬 hardhat 을 띄우고
`rpc` 모드로 한 바퀴 돌렸다.

```
관리자 이벤트 생성 → 온체인 → 인덱서 반영(OPEN)
포인트 충전       → 민팅  → 체인 balanceOf 30000
서명 재료 발급    → 지갑 서명 → 접수 (betId=1, 차감 확정)
릴레이어 배치     → placeBetBatch → BetPlaced
인덱서            → CONFIRMED (block 7)
```

확인된 값 — `bets` id=1 `CONFIRMED` · optionIndex 0 · amount 10000,
`user01` 잔액 80000(시드 60000 + 충전 30000 − 베팅 10000).

**서명이 실제 컨트랙트를 통과했다.** 도메인·타입·논스·`deadline` 이 온체인 검증과
어긋나지 않는다는 뜻이고, `approve` 없이 예치되는 것도 확인됐다(`PointToken.transferFrom`
이 `msg.sender == market` 만 본다).

> 확인 과정에서 **운영상 함정 두 개**가 드러났다. 코드 문제는 아니지만 시연 전에 알아야 한다.
>
> 1. **하드햇을 새로 띄우면 인덱서 커서가 체인보다 앞선다.** `커서 >= safeHead` 에 걸려
>    그 주소를 영원히 건너뛴다 — 트랜잭션은 채굴되는데 프로젝션만 조용히 멈춘다.
>    `indexer_cursors` 를 비우면 블록 1부터 다시 훑어 복구된다
> 2. **온체인 이벤트 번호가 1번부터 다시 시작해 옛 행과 충돌한다.** `chainEventId` 가
>    UNIQUE 라 새 로그가 옛 행을 덮어쓰는데, 그때 **옛 `status` 가 남아** 새 이벤트가
>    `CLOSED` 로 보인다. 체인을 재시작하면 체인 유래 행도 함께 비워야 한다

핵심 단언 몇 가지:

- **동시 요청** — 잔액 10000 에 8000 두 건을 `Promise.all` 로 밀면 `[201, 422]` 이고 잔액은 정확히 2000, 접수 행은 1건. **서로 다른 두 경기로 해야 한다** — 같은 경기면 1인 1이벤트 UNIQUE 가 먼저 걸려 차감 경합을 보지 못한다
- **논스 정규형** — 저장값이 `BigInt(v).toString() === v` 를 만족한다. 어긋나면 예외 없이 조회 0건이 되므로 테스트가 유일한 방어다
- **확정 결합** — 접수 → `BetPlaced` 픽스처 주입 → `CONFIRMED` 전이 · 좌표 기록 · 잔액 불변. `-189` 결과 문서가 남긴 최대 위험(*"논스 표기 규약이 코드로 강제되지 않는다"*)을 이 테스트가 대신 강제한다
- **20자리 금액은 422, 20자리 `eventId` 는 404** — 둘 다 500 이 아니다. 앞의 것은 검사 순서를 고정하는 테스트다
- **서명 위조·본문 변조** — 남의 키 서명, 금액만 바꾼 본문 모두 400 이고 **차감이 일어나지 않는다**

---

## 3. 인덱서 통합 테스트 2건 실패 — 원인 규명 후 `.env.test` 한 줄로 고쳤다

`pnpm --filter be test:e2e` 전체를 돌리다 드러났다. **코드 결함이 아니라 로컬 설정이 테스트로 새어 들어온 것이었다.**

```
indexer.integration-spec.ts            › 확정 블록 수만큼 뒤에서 따라간다   Expected 0,   Received 1
indexer-invariants.integration-spec.ts › 확정 머리를 넘지 않는다            Expected 16n, Received 21n
```

### 3-1. 원인

두 실패 모두 **확정 마진(`CHAIN_CONFIRMATIONS`)이 0 으로 동작**해서 생겼다. 커서가 안전선이 아니라 체인 머리까지 전진한 것을 DB 에서 확인했다(높이 4 · 커서 4 · 블록 1 의 이벤트가 적재됨).

값이 0 이 된 경로는 이렇다.

```
ConfigModule 병합:  { ...be/.env 를 읽은 값, ...process.env }
                            ↑                      ↑
                  CHAIN_CONFIRMATIONS=0     .env.test 가 주입한 6개 (이 키 없음)
```

`ConfigModule.forRoot()` 는 `ignoreEnvFile` 을 끄지 않아 **cwd(`be/`)의 `.env` 를 함께 읽는다.** `.env.test` 가 이 키를 정하지 않으므로 `process.env` 에도 없고, 결국 **로컬 `be/.env` 의 값이 이긴다.** 로컬 하드햇은 `CHAIN_CONFIRMATIONS=0` 을 써야 하므로(`.env.example` 이 그렇게 안내한다 — 하드햇은 트랜잭션이 있을 때만 블록을 만들어, 0 이 아니면 인덱서가 아무것도 처리하지 못한다) **개발 서버를 돌리려고 `.env` 를 만든 사람은 전부 이 두 테스트가 실패한다.**

스펙의 주석이 *".env.test 는 `CHAIN_CONFIRMATIONS` 를 정하지 않아 기본값 5 다"* 로 전제하고 있는데, `.env` 가 있는 순간 그 전제가 깨진다.

> 확인 절차: 셸에 `CHAIN_CONFIRMATIONS=5` 를 넣으면(= `process.env` 가 이기면) 두 스펙 18개가 전부 통과했다. zod 스키마 자체는 정상이다 — `undefined → 5`, `'' → 0` 을 직접 실행해 확인했다.

### 3-2. 고친 방법

`be/.env.test` 에 한 줄을 넣어 **테스트를 로컬 설정에서 격리했다.**

```
CHAIN_CONFIRMATIONS=5
```

- 소스 코드는 건드리지 않았다. 인덱서(`-258`·`-56`)는 다른 담당 영역이다
- `.env` 가 없는 환경에서는 원래 기본값이 5 였으므로 **기존 동작을 바꾸지 않고 되돌린 것**이다
- 왜 이 줄이 필요한지를 파일 주석에 남겼다 — 없으면 같은 혼란이 반복된다

**검증**: 셸 덮어쓰기 없이 두 스펙 18개 통과, 이어서 백엔드 e2e 전체 **21스위트 350개 통과**(스킵 1건은 실제 체인이 필요한 `rpc-chain.integration-spec`).

### 3-3. 프론트 타입 오류 1건 — 이쪽은 고치지 않았다

```
fe/src/features/betting-events/api/publicBettingEventsApi.ts(83,5)
  TS2322: Property 'aiSummary' is missing in type ... but required in type 'BettingEvent'
```

`pnpm typecheck`(워크스페이스 전체)가 여기서 멈춘다. **이 브랜치는 `fe/` 파일을 한 개도 바꾸지 않았다**(`git status --short -- fe` 가 비어 있다).

**원인은 규명됐다.** `-300`(정산 완료 이벤트 AI 요약 표시)이 공용 타입 `BettingEvent` 에 `aiSummary: string | null` 을 **필수 필드로** 추가하면서, 그 값을 만들어 주는 세 곳 중 둘만 고쳤다.

| 생산자 | `aiSummary` |
|---|---|
| `adminBettingEventsApi.ts:129` | ✅ 채움 |
| `mockBettingEventsAdapter.ts` (5곳) | ✅ 채움 |
| **`publicBettingEventsApi.ts`** | ❌ **누락 — 여기서 타입이 깨진다** |

`-298`(사용자 이벤트 목록)이 먼저 머지되고 `-300` 이 뒤에 들어오면서 그 파서를 놓친 것으로 보인다.

**그리고 백엔드는 `aiSummary` 를 어디서도 내려주지 않는다**(`be/src` 전체 검색 0건). 즉 프론트 타입이 아직 없는 API 필드를 필수로 선언한 상태이고, 고쳐진 `adminBettingEventsApi` 조차 실제로는 항상 `null` 을 만든다. **타입만 맞출지, 백엔드 응답에 그 필드를 넣는 티켓이 필요한지 FE·BE 가 합의해야 한다.**

프론트는 다른 담당 영역이라 고치지 않았다.

---

## 4. 남은 위험

| 위험 | 내용 |
|---|---|
| ✅ **거절된 뒤 같은 경기에 다시 걸 수 없다** | `[eventId, walletAddress]` UNIQUE 가 상태를 보지 않아 `REJECTED`+환불 뒤에도 자리를 차지했다. **온체인보다 엄격했다**(체인은 성사된 베팅만 참가로 친다). 실질적으로 물리는 경우는 **체인·릴레이어 장애로 만료 거절이 난 뒤** 하나다 — 나머지 거절 사유는 접수 검증이 먼저 막는다. → **[S15P21A503-315](https://ssafy.atlassian.net/browse/S15P21A503-315) 에서 거절된 행을 제자리 재활용하는 방식으로 해소했다** |
| **`users.pointBalance` 는 거울이다** | 원본은 체인 `balanceOf`. DB 만 보고 차감하므로 어긋나면 온체인 `INSUFFICIENT_BALANCE` 로 드러난다 (`-165` 가 이미 보고한 기존 한계) |
| **`CLOSE_MARGIN_SECONDS > RELAYER_EXPIRY_MARGIN_SECONDS` 를 코드가 강제하지 않는다** | 접수는 화면 마감(`closesAt − CLOSE_MARGIN`)까지 받고, 발급 만료 상한은 `closesAt` 이며, 접수는 `now + EXPIRY_MARGIN` 보다 뒤일 것을 요구한다. 로컬(15 > 10)·Sepolia(60 > 10)는 만족하지만 **뒤집으면 마감 직전 접수가 전부 400 이 된다.** 두 값의 관계를 검증하는 장치가 없다 |
| **발급 단계의 중복·잔액 검사는 조언일 뿐이다** | 발급과 접수 사이에 잔액이 바뀌면 접수에서 막힌다. 최종 판정은 조건부 갱신과 UNIQUE 가 하므로 안전성 문제는 아니지만, 사용자는 서명 뒤 422 를 볼 수 있다 |
| **실 체인 확인은 로컬 hardhat 1회다** | §2-1 에서 `rpc` 모드로 전 구간을 확인했다. 다만 Sepolia 처럼 블록 시간이 있고 리오그가 가능한 환경은 확인하지 못했다 — 그쪽은 `-268` 범위다 |
| **체인 재시작 시 수동 정리가 필요하다** | §2-1 의 함정 둘. 자동으로 감지·복구하는 장치가 없다. 시연 리허설 때 밟을 가능성이 높다 |

---

## 5. 하지 않은 것

- **`fe/**` 를 한 줄도 고치지 않았다.** FE 신규 작업(타입 서명 함수 · API 모듈 · 화면)은 별도 티켓이고, **에픽 1.4 아래에 FE 티켓이 아직 없다**
- 내 베팅 목록 조회 — [S15P21A503-205](https://ssafy.atlassian.net/browse/S15P21A503-205)(마이페이지 잔액·이력 조회)에 포함돼 있다
- 배치 편성·전송(`-186`) · 마감 잡(`-187`) · 확정·거절(`-189`) — 이미 완료된 티켓
- 수령(`-195`) · 인출(`-198`) · 마일리지 적립(`-197`)
- `betting-events` 모듈의 DTO — 서명 재료를 서버가 만들면서 불필요해졌다
- `env.schema.ts` · `.env.example` — §1-7. **`.env.test` 는 한 줄 고쳤다**(§3-2)
- **인덱서 소스** — 실패 원인이 설정이었으므로 코드는 건드리지 않았다 (§3)
- **프론트 타입 오류** — §3-3

---

## 6. FE 담당자에게 넘기는 것

1. **`POST /bets/intents` 응답을 그대로 `eth_signTypedData_v4` 에 넘긴다.** 조립하거나 채워 넣을 값이 없다
2. **`types.EIP712Domain` 이 들어 있다.** ethers 의 `signTypedData` 를 쓴다면 그 항목만 빼야 한다 — 주 타입 추론이 모호해져 던진다
3. **`nonce` 와 `deadline` 은 받은 값 그대로** 접수 요청에 실어야 한다. 표기를 바꾸면 서명이 깨진다. `deadline` 은 **유닉스 초 정수**이고 ISO 문자열이 아니다
4. 에러 코드 5종의 화면 분기 — 특히 `BET_NONCE_DUPLICATED` 는 **`intents` 부터 다시** 받아야 하는 유일한 경우다
5. 컨트랙트 주소·체인 ID 를 `.env` 에 넣을 필요가 없다
