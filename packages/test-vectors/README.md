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

> 패키지화(`@app/test-vectors` + 양쪽 `import`)는 검토했고 **미뤘다.** `contracts/tsconfig.json` 은
> `resolveJsonModule` 이 켜져 있어 바로 되지만 `be/tsconfig.json` 에는 없어서, 백엔드는 그대로
> `readFileSync` 로 남고 양쪽 방식이 갈린다. 별도 티켓으로 분리한다. (S15P21A503-192 계획서 §7-①)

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
