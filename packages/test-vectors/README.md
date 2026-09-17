# test-vectors

컨트랙트 테스트와 백엔드 테스트가 **같은 파일을 읽는다.** (규칙 1 — 도메인 규칙을 백엔드에서 재구현하지 않는다)

## 왜 코드가 아니라 데이터인가

`packages/shared`(`@app/shared`)와 목적이 다르다.

| | `@app/shared` | `test-vectors` |
|---|---|---|
| 무엇 | 빌드되는 TypeScript 패키지 | JSON 데이터. 빌드 없음 |
| 노리는 것 | 여러 쪽이 **같은 함수를 호출**하게 | 두 구현이 **같은 답을 내는지 대조** |
| 소비자 | `be` · `fe` | `be` · `contracts` |

정산 산식은 공유할 수가 없다 — Solidity 가 `@app/shared` 를 import 할 방법이 없어서 컨트랙트와
인덱서가 각자 구현해야 한다. 그래서 공유 가능한 것이 함수가 아니라 **정답표**뿐이다.

두 구현은 서로를 부르지 않고(인덱서는 조회 없이 로그만 본다 — ADR-0002), 갈라져도 각자의 테스트는
통과한다. 화면에 뜬 금액과 지갑에 들어온 금액만 달라진다. 그 사고를 잡는 장치가 이 파일들이다.

## 파일

| 경로 | 담는 것 |
|---|---|
| `payout/settlement.json` | 정산 산식 — 배당·환불 금액. 시나리오 8개 |
| `payout/preview.json` | 현재 풀 기준 팀별 배당률 — 스냅샷 4개, 산정 불가 입력 5건, 종결 상태 및 정산 산식 대조 (`-316`) |
| `betting/acceptance.json` | 베팅 수락 경계 — 금액 범위·마감 시각. 답이 금액이 아니라 수락/거절이다 |
| `eip712/signing.json` | `PredictionMarket` 도메인(name·version)과 타입 3종(Bet·Claim·Withdraw) (`-558`) |
| `eip712/player-card-signing.json` | `PlayerCard` 도메인과 타입 1종(MintCard) (`-700`) |
| `eip712/reject-reasons.json` | 온체인 거절 사유 번호 ↔ 코드. 문구는 담지 않는다 (`-558`) |

`payout/settlement.json` 의 시나리오는 **인덱스로 참조된다.** 순서를 바꾸거나 중간에 끼워 넣지 말고
뒤에 이어 붙인다.

**`preview.json`은 팀별 순풀·선택지 풀과 표시용 배당률의 정답표다.** 개인 수령액은 반환하지 않는다. 정산 산식 일치는 `settlementConsistency`의 시나리오 번호로 기존 `settlement.json`을 참조한다. 소비자는 컨트랙트 테스트와 백엔드의 `betting-events.service.spec.ts` 둘이다 — 백엔드는 `snapshots[].options` 의 세 반환값을 목에 심고 `expectedOddsBp` 와 대조한다.

## 읽는 방법

양쪽 다 상대경로 `readFileSync` 다. 워크스페이스 패키지(`@app/test-vectors`)가 아니다 —
`package.json` 이 없고, `be` 도 `contracts` 도 의존성에 갖고 있지 않다.

```ts
const vectors = JSON.parse(
  readFileSync(resolve(__dirname, '<상대경로>/packages/test-vectors/payout/settlement.json'), 'utf8'),
) as SettlementVectorsData;
```

| 읽는 쪽 | 파일 |
|---|---|
| 백엔드 | `be/src/indexer/handlers/settle.spec.ts` · `be/test/bet-placement.e2e-spec.ts` |
| 컨트랙트 | `contracts/test/PredictionMarket.ts` |
| `@app/shared` | `packages/shared/src/eip712.spec.ts` · `reject-reasons.spec.ts` — **`eip712/` 만** |

> 패키지화(`@app/test-vectors` + 양쪽 `import`)는 검토했고 **미뤘다.** `contracts/tsconfig.json` 은
> `resolveJsonModule` 이 켜져 있어 바로 되지만 `be/tsconfig.json` 에는 없어서, 백엔드는 그대로
> `readFileSync` 로 남고 양쪽 방식이 갈린다. 별도 티켓으로 분리한다. (S15P21A503-192 계획서 §7-①)

## `eip712/` 는 정답표가 아니라 거울이다 (S15P21A503-558)

나머지 파일과 성격이 다르므로 따로 적는다.

`payout/`·`betting/` 은 **어느 쪽도 원천이 아닌 정답표**다. 컨트랙트와 인덱서가 각자 구현한 산식을
공통의 답과 대조한다.

`eip712/` 는 그렇지 않다. **원천이 `packages/shared/src/eip712.ts` · `reject-reasons.ts` 로 정해져
있고**(BE 가 그 상수를 실제로 import 해서 쓴다), 이 JSON 은 그것을 옮겨 적은 뒤 검사받는 사본이다.

```text
packages/shared/src/eip712.ts          ← 사람이 고치는 곳은 여기 하나
     ↕  eip712.spec.ts 가 "같은가" 를 단언                     (be 레인)
packages/test-vectors/eip712/*.json    ← 거울
     ↓  contracts/test/*.ts 가 이 값으로 서명                  (contracts 레인)
contracts/contracts/*.sol 의 typehash 가 검증한다
```

**도메인이 둘이라 거울도 둘이다** (S15P21A503-700).

| 거울 | 도메인 | 소비자 |
|---|---|---|
| `signing.json` | `PredictionMarket` — 베팅·수령·인출 | `contracts/test/PredictionMarket.ts` |
| `player-card-signing.json` | `PlayerCard` — 카드 발행 | `contracts/test/PlayerCard.ts` |

**파일을 합치지 않았다.** 도메인이 다르면 서명이 서로 호환되지 않는다 — 마켓용 서명을
`PlayerCard` 에 넣어도 복원 주소가 달라져 거부된다. 파일이 둘인 편이 그 사실에 가깝고,
합치면 `signing.json` 을 읽는 기존 테스트와 `eip712.spec.ts` 의 *"타입이 정확히 세 종류다"*
단언까지 함께 고쳐야 한다.

**왜 파일을 거쳐야 하나.** `contracts` 워크스페이스는 `@app/shared` 를 의존성으로 갖지 않는다.
넣으면 락파일 변경과 `pnpm build` 선행이 따라온다 — JSON 은 빌드가 없다. 그래서 상수를 import
하는 대신 파일을 공유한다.

**한쪽만 고치면 어디가 깨지나.**

| 고친 것 | 깨지는 곳 |
|---|---|
| `eip712.ts` 만 | `be` 레인의 `pnpm --filter @app/shared test` — 거울 대조 실패 |
| 거울만 | `contracts` 레인 — 그 값으로 만든 서명을 `.sol` 이 거부 |
| `.sol` 의 typehash 만 | `contracts` 레인 — 같은 이유 |

> ⚠️ **거울에 값을 "추가" 하지 마라.** 원천에 없는 것을 넣으면 `eip712.spec.ts` 가 깨진다.
> 거울은 원천을 따라가는 쪽이지 앞서가는 쪽이 아니다.

## 금액은 문자열이다

**반드시 문자열로 직렬화하고 `BigInt` 로 파싱한다.** `number` 로 읽는 순간 컨트랙트의 uint256 연산과
어긋난다. `optionIndex`·`offsetFromClosesAt` 처럼 금액이 아닌 작은 정수만 숫자로 둔다.

## 산식 (현재 확정본)

```text
rake    = winnerPool == 0 ? totalPool : totalPool - floor(totalPool * 95 / 100)
netPool = totalPool - rake
payout  = floor(staked * netPool / winnerPool)
```

- 나눗셈은 **마지막에 한 번만.** 비율을 먼저 내리면 대부분의 배분이 0 이 된다.
- 반올림은 항상 **내림**(ADR-0005 §6). 남는 먼지(dust)는 컨트랙트에 남고 재분배하지 않는다.
- 적중자가 0명이면 풀 전체가 수수료다 — 나눠 줄 대상이 없어 `netPool` 이 0 이 된다.
- 취소는 수수료 없이 원금 그대로 환불한다.

원본 구현: [`PredictionMarket.sol`](../../contracts/contracts/PredictionMarket.sol) `_rake` · `claimFor` /
[`settle.ts`](../../be/src/indexer/handlers/settle.ts)
