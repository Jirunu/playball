# S15P21A503-192 — 정산 테스트 벡터 작성 (결과)

| 항목 | 값 |
|---|---|
| 티켓 | [S15P21A503-192](https://ssafy.atlassian.net/browse/S15P21A503-192) · [BE] 정산 테스트 벡터 작성 |
| 상위 에픽 | [S15P21A503-95](https://ssafy.atlassian.net/browse/S15P21A503-95) — [DEV] 1.6 정산액이 결정된다 |
| 브랜치 | `feature/S15P21A503-192-settlement-test-vectors` |
| 계획서 | [`docs/plan/backend/S15P21A503-192-settlement-test-vectors.md`](../../plan/backend/S15P21A503-192-settlement-test-vectors.md) |

**한 줄 결과** — 컨트랙트와 백엔드가 **실제로 같은 두 JSON 파일을 읽어** 정산 산식과 베팅 수락 경계를
대조하게 만들었다. 벡터 값을 한 글자 고치면 양쪽이 함께 깨지는 것으로 검증했다.

---

## 0. 개념 정리

이 문서에 계속 나오는 말들이다.

| 말 | 뜻 |
|---|---|
| **정산 산식** | 적중자에게 얼마를 줄지 정하는 계산. `payout = floor(staked × netPool / winnerPool)` |
| **rake** | 풀에서 떼는 수수료 5%. `totalPool - floor(totalPool × 95 / 100)` |
| **netPool** | 나눠 줄 돈. `totalPool - rake` |
| **dust(먼지)** | 내림(floor) 때문에 나눠 주고 남은 잔돈. 재분배하지 않고 컨트랙트에 남는다 |
| **인덱서** | 체인 로그를 읽어 DB를 채우는 백엔드 컴포넌트. **조회를 하지 않고 로그만 본다**(ADR-0002) |
| **온체인 마감** | `closesAt`. 컨트랙트가 베팅을 받지 않기 시작하는 시각 |
| **화면 마감** | `closesAt − CLOSE_MARGIN_SECONDS`. 백엔드가 접수를 막기 시작하는 시각. **온체인보다 이르다** |
| **공용 벡터** | 컨트랙트 테스트와 백엔드 테스트가 함께 읽는 JSON 정답표 |

### 왜 "정답표"라는 것이 필요한가

정산 산식은 **두 곳에 각각 구현되어 있다.**

```text
   컨트랙트 (Solidity)                    백엔드 인덱서 (TypeScript)
   PredictionMarket.claimFor              settle.ts handleEventSettled
   → 실제로 토큰을 옮긴다                  → 화면에 뜰 금액을 DB에 쓴다
            │                                        │
            └────────── 서로를 부르지 않는다 ─────────┘
                    (Solidity 가 @app/shared 를 import 할 수 없다)
```

두 식이 갈라져도 **각자의 테스트는 통과한다.** 화면에 뜬 금액과 지갑에 들어온 금액만 달라진다.
공유할 수 있는 것이 함수가 아니라 **정답표**뿐인 이유이고, 이 티켓이 만든 것이 그 표다.

---

## 1. 구조 — 무엇이 어디에 생겼는가

```text
packages/test-vectors/
├── README.md                     ← 갱신 (내용이 사실과 달랐다)
├── payout/settlement.json        ← 시나리오 4개 → 8개
└── betting/acceptance.json       ← 신규. 수락 경계

be/
├── src/indexer/handlers/settle.spec.ts     ← 확장 시나리오 4개 추가
└── test/bet-placement.e2e-spec.ts          ← 수락 경계를 벡터에서 읽음

contracts/
└── test/PredictionMarket.ts      ← 리터럴 → 파일 읽기로 교체 + 확장 시나리오 4개
```

### 1-1. 누가 무엇을 읽는가

| 파일 | 컨트랙트 | 백엔드 |
|---|---|---|
| `payout/settlement.json` | `contracts/test/PredictionMarket.ts` | `be/src/indexer/handlers/settle.spec.ts` |
| `betting/acceptance.json` | `contracts/test/PredictionMarket.ts` | `be/test/bet-placement.e2e-spec.ts` |

읽는 방법은 **양쪽 다 상대경로 `readFileSync`** 다. 워크스페이스 패키지(`@app/test-vectors`)로
만들지 않았다 — 근거는 §4-1.

### 1-2. 9개 필수 케이스가 어디로 갔나

| # | 필수 케이스 | 어디 | 상태 |
|---|---|---|---|
| 1 | 정상 양방 | `settlement.json` 시나리오 1 | 기존 |
| 2 | 승자 풀 0 | 시나리오 3 | 기존 |
| 3 | **독식** | 시나리오 5 | **신규** |
| 4 | 먼지 발생 조합 | 시나리오 2 + **8** | 기존 + **신규** |
| 5 | **참가 0건** | 시나리오 7 | **신규** |
| 6 | **마감 경계 앞뒤** | `acceptance.json` `closing` | **신규** |
| 7 | **금액 범위 경계** | `acceptance.json` `amountRange` | **신규** |
| 8 | 취소 | 시나리오 4 | 기존 |
| 9 | **한쪽 쏠림** | 시나리오 6 | **신규** |

**기존 시나리오 1~4 의 값은 한 글자도 바꾸지 않았다.** 현재 코드와 일치함을 손계산으로 확인했고,
양쪽 테스트가 인덱스로 참조하고 있어 순서를 흔들면 안 된다.

### 1-3. 왜 파일을 둘로 나눴나

`#6 마감 경계` · `#7 금액 범위 경계`는 **정산 산식이 아니다.**

|  | 정산 산식 | 수락 경계 |
|---|---|---|
| 묻는 것 | 얼마를 주나 | 이 요청을 받나 |
| 답 | 금액 | 수락 / 거절 |
| 필요한 필드 | `totalPool`·`expectedPayout`·`dust` | `amount`·`accepted`·`offsetFromClosesAt` |

`settlement.json` 스키마에 끼우면 그 두 시나리오만 모든 금액 필드가 비는 기형이 된다.
그래서 `betting/acceptance.json` 을 따로 만들었다.

---

## 2. 코드 — 파일별로 무엇을 왜

### 2-1. `packages/test-vectors/payout/settlement.json` — 시나리오 4개 추가

| # | 이름 | totalPool | winnerPool | rake | netPool | 결과 |
|---|---|---|---|---|---|---|
| 5 | 독식 | 10000 | 1000 | 500 | 9500 | `1000 → 9500`. dust 0 |
| 6 | 한쪽 쏠림 | 10000 | 10000 | 500 | 9500 | `2000→1900` `3000→2850` `5000→4750`. dust 0 |
| 7 | 참가 0건 | 0 | 0 | 0 | 0 | `bets: []` |
| 8 | 먼지 누적 | 10000 | 3000 | 500 | 9500 | `1000→3166` ×3. 합 9498, **dust 2** |

각 시나리오가 **혼자만 잡을 수 있는 것**이 있다.

- **#6 한쪽 쏠림** — 전원이 적중해도 수수료 5%는 빠진다. 이 케이스가 없으면
  *"아무도 안 틀렸으니 원금 그대로"* 로 구현해도 **다른 어떤 테스트도 깨지지 않는다.**
- **#7 참가 0건** — `_rake(0, 0)` 이 `winnerPool == 0` 가지를 타 0을 낸다. 특수 분기 없이
  0 나눗셈이 발생하지 않음을 증명한다.
- **#8 먼지 누적** — 시나리오 2와 **풀이 완전히 같고 승자 수만 다르다**(2명 dust 1 → 3명 dust 2).
  절사가 승자 수만큼 쌓인다는 사실은 한 케이스로는 말할 수 없다.
- **#5 독식** — 승자가 하나면 netPool 전부가 그에게 간다.

### 2-2. `packages/test-vectors/betting/acceptance.json` — 신규

**금액 범위**는 양쪽 판정식이 글자 그대로 같다.

```text
컨트랙트  PredictionMarket.sol:1263   amount < betEvent.minBet || amount > betEvent.maxBet
백엔드    bets.service.ts:408         amount < event.minBet   || amount > event.maxBet
```

`minBet 1000` · `maxBet 10000` 에 대해 경계 4점을 못 박았다 — `999 거절` / `1000 수락` /
`10000 수락` / `10001 거절`. 양 끝은 **포함**이다.

> 이전에는 컨트랙트가 `MAX` 수락만 확인하고 **`MIN` 정확히는 확인하지 않았다.**

**마감 경계**는 ⚠️ **양쪽이 다르다. 그것이 이 벡터의 핵심 산출물이다.**

| 쪽 | 기준 | 식 |
|---|---|---|
| 컨트랙트 | 온체인 마감 | `block.timestamp >= closesAt` → 닫힘 |
| 백엔드 | 화면 마감 | `now >= closesAt − CLOSE_MARGIN_SECONDS` → 닫힘 |

**의도된 차이다.** 화면에서 먼저 닫아야 릴레이어가 묶음을 체인에 올릴 시간이 남는다.
그래서 벡터는 두 값을 같게 강요하지 않고 **두 열로 나란히** 적는다.

```text
offset   -16      -15       -1        0       +1     ← closesAt 기준 초
chain    열림     열림      열림     닫힘     닫힘
backend  열림     닫힘      닫힘     닫힘     닫힘
                  └──────────┘
              여기가 릴레이어의 여유 구간
```

컨트랙트 테스트는 `chainOpen` 열만, 백엔드 테스트는 `backendOpen` 열만 책임진다.

### 2-3. `contracts/test/PredictionMarket.ts` — 이 티켓의 핵심 변경

**문제였던 것**: 컨트랙트 테스트는 벡터를 **읽지 않았다.** 값을 리터럴로 적고 주석으로만 가리켰고,
[기존 주석](../../../contracts/test/PredictionMarket.ts)이 *"contracts 워크스페이스는
`@app/test-vectors` 에 의존하지 않는다"* 고 명시하고 있었다. 벡터가 바뀌어도 컨트랙트 테스트는
**옛날 값으로 조용히 통과**했다.

**고친 것** — 세 가지다.

1. **최상위 `describe` 에 벡터 로더를 뒀다.** `loadVector()` + `scenario(n)` + `expectedPayout(n, i)`
   세 헬퍼로, 시나리오를 **1-기반 번호**로 집는다 (벡터 파일·문서·백엔드 테스트가 쓰는 번호와 같다).

2. **기존 5개 테스트의 리터럴을 벡터 읽기로 교체했다.** 구조와 나머지 단언(잔액 변화·먼지 잔존·
   `NothingToClaim` 되돌림)은 그대로 두고 **숫자의 출처만** 바꿨다.

   | 테스트 | 바뀐 것 |
   |---|---|
   | §13 확정 로그 | `withArgs(1n, 0, 10_000n, 4_000n, 500n)` → 시나리오 1의 세 값 |
   | §14 시나리오 1 | `2_375n`·`7_125n` → `expectedPayout(1, 1)`·`expectedPayout(1, 2)` |
   | §14 시나리오 2 | `3_166n`·`6_333n`·`501n` → 벡터 값 + `rake + dust` |
   | §14 시나리오 3 | `5_000n` → `BigInt(s3.rake)` |
   | §14 시나리오 4 | `3_000n`·`5_000n` → `expectedPayout(4, n)` |

3. **확장 시나리오 5~8 을 위한 `runScenario()` 를 새로 넣었다.** 벡터의 `bets` 순서대로 계정을
   배정하고 베팅 → 마감 → 확정 → 전원 수령까지 돌린 뒤, 지급액·`totalDistributed`·
   `rake + dust` 잔액을 전부 대조한다. **시나리오를 파일에 추가하면 테스트가 따라 늘어난다.**

또 두 가지를 함께 바꿨다.

- **`deployWired` 에 `dave` 를 추가**했다. 시나리오 8이 **승자 3명 + 미적중 1명**이라 계정이 넷
  필요하다 (한 계정은 한 이벤트에 한 번만 걸 수 있다 — `ALREADY_PARTICIPATED`). 반환값에 필드를
  더한 것뿐이라 기존 20여 개 테스트는 영향받지 않는다.
- **수락 경계 테스트 2개를 `placeBetBatch` 절에 추가**했다. 기존 금액 범위 테스트를 벡터 기반으로
  교체하고, 마감 경계 테스트를 새로 넣었다.

> **`time.increaseTo` 가 아니라 `time.setNextBlockTimestamp` 다.** 처음에 `increaseTo` 로 썼다가
> 실패했다 — `increaseTo(t)` 는 블록을 하나 채굴해 시각을 `t` 로 만들고, 우리 트랜잭션은 **그 다음
> 블록(`t + 1`)** 에 들어간다. 1초가 밀려서 경계를 정확히 짚을 수 없다. 이 함정은 코드 주석에도
> 남겼다.

### 2-4. `be/src/indexer/handlers/settle.spec.ts`

`runPayoutScenario()` 헬퍼를 추가하고 시나리오 5~8 을 돌린다. **기존 네 테스트는 손대지 않았다** —
그쪽은 시나리오마다 확인하는 것이 달라서(`updateMany` 필터·마일리지 인자·상태 전이) 목 조립을
펼쳐 쓴 편이 읽힌다. 확장 넷은 확인 대상이 `payoutAmount` 하나뿐이라 묶었다.

지급액 외에 **벡터의 장부를 되짚는 단언**을 넣었다.

```ts
const distributed = [...payouts.values()].reduce((a, b) => a + b, 0n);
expect(distributed).toBe(BigInt(scenario.totalDistributed));
expect(BigInt(scenario.netPool) - distributed).toBe(BigInt(scenario.dust));
```

벡터가 스스로 적어 둔 `totalDistributed`·`dust` 가 실제 산출과 맞는지 확인한다 — 벡터에 오타가
들어가는 것을 막는다.

### 2-5. `be/test/bet-placement.e2e-spec.ts`

수락 경계를 `acceptance.json` 에서 읽는다. 케이스별 `it.each` 라 실패하면 어느 경계인지 이름으로
바로 보인다.

**두 가지를 조심해야 했다.**

1. **새로 만드는 이벤트를 정리 목록에 등록해야 한다.** 이 파일은 다른 e2e 파일과 DB를 공유하고
   `removeEvents()` 가 `CHAIN_EVENT_IDS` 에 있는 것만 지운다. 케이스마다 이벤트를 새로 만들므로
   그 id 들을 벡터 길이에서 파생시켜 목록에 넣었다 — 벡터에 케이스를 더해도 자동으로 따라간다.

2. **마감 케이스에 `SLACK_MS = 3000` 을 뒀다.** e2e 는 시계를 옮길 수 없어 `closesAt` 을 옮겨
   "지금"이 원하는 지점에 오게 하는데, 벡터의 `-16` 은 화면 마감 **1초 전**이라 요청이 1초만
   늦어도 닫힌 쪽으로 넘어가 테스트가 흔들린다. 열려 있어야 하는 케이스에만 3초를 더했다
   (닫힌 케이스는 시간이 흐를수록 더 닫히므로 필요 없다).

   ⚠️ **그래서 이 테스트가 고정하는 것은 "정확히 그 1초" 가 아니라 여유가 적용된다는 사실이다.**
   정확한 ±1초 경계는 [`betting-events.service.spec.ts:496-518`](../../../be/src/modules/betting-events/betting-events.service.spec.ts#L496-L518)
   의 단위 테스트가 본다. 컨트랙트 쪽은 `setNextBlockTimestamp` 로 정확히 짚는다.

### 2-6. `packages/test-vectors/README.md`

기존 내용이 **사실과 달랐다** — *"산식이 확정되면 `payout/*.json` 부터 채운다. 아직 확정 전이라
픽스처는 비어 있다"*. 산식은 확정됐고 파일도 차 있었다. `@app/shared` 와의 역할 차이, 두 파일의
용도, 읽는 방법, 현재 산식을 적었다.

---

## 3. 검증 결과

### 3-1. 실제로 돌린 명령

| 명령 | 결과 |
|---|---|
| `pnpm --filter contracts test` | **178 passing** |
| `pnpm --filter be exec jest src/indexer/handlers/settle.spec.ts` | **11 passed** (기존 7 + 신규 4) |
| `pnpm --filter be test:e2e -- bet-placement` | **45 passed** |
| `pnpm test` (전체) | shared 50 · contracts 178 · be unit 516 · be e2e 361 passed (13 skipped · 6 todo) — **실패 0** |
| `pnpm typecheck` | 4개 워크스페이스 전부 Done |
| `pnpm lint` | Done |

### 3-2. 🔴 진짜 완료 판정 — 벡터를 틀리게 하면 양쪽이 깨지는가

값을 읽는 척만 하고 실제로는 리터럴이면 위 테스트는 전부 통과한다. **그래서 일부러 벡터를
망가뜨려 봤다.**

`settlement.json` 시나리오 1의 `expectedPayout` 을 `2375` → `2376` 으로,
`acceptance.json` 의 `10001` 케이스를 `accepted: false` → `true` 로 바꾸고 돌린 결과:

```text
컨트랙트  1) 적중자에게 배당을 지급하고 Claimed 를 남긴다 — 공용 벡터 시나리오 1
            AssertionError: Error in "Claimed" event: Error in the 3rd argument
            assertion: expected 2375 to equal 2376
          2) 금액 범위 경계 4점 — 공용 벡터 betting/acceptance.json
            AssertionError: Expected event "BetPlaced" to be emitted, but it wasn't
          176 passing, 2 failing

백엔드    ● 공유 테스트 벡터 시나리오 1 배당금을 정확히 산출한다
            Expected: 2376n
            Received: 2375n
          Tests: 1 failed, 10 passed
```

**한 글자 고쳤더니 컨트랙트와 백엔드가 함께 깨졌다.** `-192` 이전이었다면 컨트랙트 쪽은 리터럴
`2_375n` 이라 조용히 통과했을 자리다. 이것이 완료 기준 *"같은 파일을 읽어 계산 일치를 증명한다"*
의 실증이다.

검증 후 두 벡터 파일은 원래 값으로 되돌렸고, `git status` 로 임시 파일이 남지 않은 것을 확인했다.

---

## 4. 결정 기록

### 4-1. 왜 `@app/test-vectors` 패키지로 만들지 않았나

**B안(패키지화)을 실제로 검증했다.** `contracts/tsconfig.json` 은 `resolveJsonModule: true` 가 이미
켜져 있고 `moduleResolution: "node"` 라 `exports` 맵 없이도 subpath 가 해석된다 — **추가 설정 없이
동작한다.** 타입도 JSON 리터럴에서 추론되고, 원소 모양이 다른 필드는 `T | undefined` 로 잡혀
지금 손으로 하는 좁히기와 같은 형태가 된다.

그럼에도 A안(상대경로 `readFileSync`)을 택한 이유:

- `be/tsconfig.json` 에는 `resolveJsonModule` 이 **없다.** B로 가도 백엔드는 `readFileSync` 로
  남고, 그 옵션을 켜는 것은 BE 전역 컴파일러 설정 변경이라 이 티켓 범위 밖이다.
- 그러면 **컨트랙트는 `import`, 백엔드는 `readFileSync`** 로 양쪽 방식이 갈려 B가 노린 이점이
  절반만 온다.
- 티켓 범위(벡터를 채운다) 대비 `pnpm-lock.yaml` 변경과 `contracts` 최초의 워크스페이스 의존성
  도입이 크다.

> **후속 제안**: B-전체(양쪽 `import` + `be/tsconfig.json` 에 `resolveJsonModule`)가 최종적으로
> 옳은 모습이다. README 선언과도 맞고, `as` 캐스팅이 사라져 JSON 필드명 오타를 `tsc` 가 잡는
> 실질 이득이 있다. **별도 chore 티켓 분리를 권한다.**

### 4-2. 파트 경계

산출물이 `contracts/test/PredictionMarket.ts` 를 건드린다 — 블록체인 파트 영역이다.
**작업 전에 확인받고 진행했다.** 컨트랙트 **소스(`.sol`)는 한 줄도 바꾸지 않았고**, 테스트의
기대값 출처만 리터럴에서 파일로 옮겼다.

---

## 5. 아직 안 끝난 것 / 남은 위험

### 5-1. 완료 기준 대비

**9개 필수 케이스 전부와 "같은 파일을 읽어"까지 충족했다.** 못 채운 항목은 없다.

### 5-2. 남은 위험

| 위험 | 내용 |
|---|---|
| **마감 경계의 BE 쪽 정밀도** | e2e 는 시계를 옮길 수 없어 3초 slack 을 뒀다(§2-5). 화면 마감 ±1초를 정확히 짚지는 않는다 — 그 정밀도는 별도 단위 테스트가 담당한다. 컨트랙트 쪽은 `setNextBlockTimestamp` 로 정확하다 |
| **`CLOSE_MARGIN_SECONDS` 이중 관리** | 벡터가 `15` 를 고정하고 `.env.test` 도 `15` 를 갖는다. 테스트가 둘이 같은지 확인하는 단언을 넣어 어긋나면 즉시 깨지지만, 값 자체는 여전히 두 곳에 있다 |
| **시나리오 인덱스 참조** | 양쪽 테스트가 `scenarios[n]` 으로 집는다. **중간에 끼워 넣으면 조용히 다른 시나리오를 검증하게 된다.** README 와 벡터 주석에 "뒤에 이어 붙인다" 를 적어 두었지만 코드로 강제되지는 않는다 |
| **DB 정산 전환 미완** | `PredictionMarket.sol` 주석이 적어 둔 대로 적중자 0명 정산에서 체인과 DB 가 다른 값을 말하는 구간이 있다 — `-290`·`-291` 의 몫이고 이 티켓 범위 밖이다 |

### 5-3. 실행하지 못한 검증

없다. `pnpm lint` · `pnpm typecheck` · `pnpm test`(e2e 포함) 전부 로컬에서 돌렸다.

> ⚠️ 다만 로컬 Node 가 **v24.18.0** 이고 프로젝트 요구는 **22.x** 다(`engines`). 모든 명령이
> `Unsupported engine` 경고를 내면서도 통과했다. **이 티켓이 만든 문제는 아니지만** CI(22.x)와
> 다른 런타임에서 검증했다는 사실은 남는다.
