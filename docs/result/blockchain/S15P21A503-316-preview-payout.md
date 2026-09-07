# S15P21A503-316 — 현재 풀 기준 팀별 예상 배당률 조회 (결과)

- 티켓: [S15P21A503-316](https://ssafy.atlassian.net/browse/S15P21A503-316)
- 제목: [블록체인] 현재 풀 기준 팀별 예상 배당률 조회 함수 구현
- 브랜치: `feature/S15P21A503-316-preview-payout`
- 계획서: [316번 계획](../../plan/blockchain/S15P21A503-316-preview-payout.md)
- 결과: `previewOdds(eventId, optionIndex)`를 구현해 개인 베팅 금액 없이 현재 풀 기준 팀별 배당률의 분자·분모를 조회할 수 있게 했다.

## 1. 구조 — 어떤 데이터가 어디에서 화면으로 이어지는가

### 1-1. 기능의 목적과 배당률의 의미

사용자가 알고 싶은 것은 “이 이벤트에서 현재 A팀과 B팀의 배당이 각각 몇 배인가”이다. 이 값은 특정 사용자의 베팅 금액과 무관하게, 각 팀에 현재 모인 금액으로 결정된다.

참가자가 낸 금액의 합을 **풀(pool)**이라고 한다. 전체 풀에서 수수료를 뺀 **순풀(netPool)**을 적중한 팀의 참가자들이 자기 지분에 따라 나눠 받는다. 따라서 한 팀의 원금 포함 배당률은 `순풀 / 그 팀의 풀`이다.

| 항목 | 예시 값 |
|---|---:|
| A팀 풀 | 20,000 |
| B팀 풀 | 10,000 |
| 전체 풀 | 30,000 |
| 수수료 | 1,500 |
| 순풀 | 28,500 |
| A팀 예상 배당률 | 28,500 / 20,000 = 1.425배 |
| B팀 예상 배당률 | 28,500 / 10,000 = 2.85배 |

1.425배는 원금의 1.425배를 수령한다는 의미다. 순이익이 원금의 1.425배라는 뜻이 아니다. 이 값은 현재 풀의 비율이며, 이후 베팅이 체결되면 달라진다. 신규 베팅 금액을 미리 풀에 더한 견적이나 확정 수령액은 아니다.

### 1-2. 전체 데이터 흐름과 파트별 책임

```text
사용자 베팅 → placeBetBatch → 컨트랙트에 현재 풀 저장
                                  │
                         previewOdds(eventId, optionIndex)
                                  │
                     available / netPool / optionPool
                                  │
                       서버 체인 어댑터의 eth_call       ← 317번 후속 구현
                                  │
                     각 팀의 oddsBp 계산 및 API 응답     ← 317번 후속 구현
                                  │
                       목록·상세 화면의 팀별 배율 표시   ← FE 연동
```

316번에서 구현한 것은 **컨트랙트 조회 함수, ABI, 공용 벡터와 테스트**까지다. 서버가 실제로 이 함수를 호출하거나 화면에 새 값을 표시하는 작업은 포함하지 않았다.

| 영역 | 맡는 일 | 현재 상태 |
|---|---|---|
| 컨트랙트 | 현재 온체인 풀을 읽고 기존 수수료 규칙으로 순풀 계산 | 구현 완료 |
| ABI | 호출할 함수의 입력·출력 형식 제공 | 갱신 완료 |
| 서버 | 온체인 ID 매핑, 같은 블록 조회, 표시용 배당률 계산 | 317번 후속 작업 |
| FE | 팀 라벨에 배당률 연결, 산정 불가는 `—` 표시 | 후속 연동 |

현재 서버 상세 API에는 DB 풀로 계산한 `options[].oddsBp`가 있지만, 목록 API에는 배당률이 없다. 317번 티켓은 상세 계산을 새 조회 계약으로 교체하고 목록에도 팀별 배당률을 제공하도록 수정했다. 이 때문에 316번 완료만으로 화면 연동까지 끝났다고 볼 수는 없다.

### 1-3. 컨트랙트 내부의 읽기 구조

새 저장소를 만들지 않고 기존 베팅·이벤트 관리 코드가 기록한 값을 읽는다.

| 읽는 값 | 저장 위치 | 조회에서 쓰는 목적 |
|---|---|---|
| 생성된 이벤트 수 | `_eventCount` | eventId가 실제 생성 범위인지 검사 |
| 전체 풀 | `_events[eventId].totalPool` | 수수료와 순풀 계산 |
| 선택지 수 | `_events[eventId].optionCount` | optionIndex 범위 검사 |
| 상태 | `_events[eventId].state` | 취소·정산 상태 처리 |
| 적중 선택지 | `_events[eventId].winningOptionIndex` | 정산 후 패배 선택지 제외 |
| 선택지별 풀 | `_optionPool[eventId][optionIndex]` | 배당률 분모, 빈 풀 검사 |

`previewOdds`는 `view` 함수다. 베팅을 접수하거나 토큰을 이동하지 않고, 논스도 소비하지 않는다. RPC의 `eth_call`로 읽을 때 사용자의 트랜잭션 제출이나 서명은 필요하지 않다.

### 1-4. 변경 파일의 배치

```text
contracts/
├─ contracts/PredictionMarket.sol     팀별 배당률 조회 함수
├─ abi/PredictionMarket.json          생성한 ABI
├─ test/PredictionMarket.ts           ABI·행동·정산 산식 테스트
└─ README.md                         구현 현황
packages/test-vectors/
├─ payout/preview.json                조회용 공용 정답표
├─ payout/settlement.json             기존 정산 정답표를 참조 (수정 없음)
└─ README.md                         벡터 구성·소비자 안내
docs/
├─ plan/blockchain/S15P21A503-316-preview-payout.md
└─ result/blockchain/S15P21A503-316-preview-payout.md
```

기존 브랜치와 문서 파일명은 유지했다. 실제 공개 함수명과 설명은 `previewOdds`에 맞췄다.

## 2. 작업한 코드 — PredictionMarket.sol

### 2-1. 함수 입력과 반환값

[구현 파일](../../../contracts/contracts/PredictionMarket.sol)의 조회 함수 구역에 다음 함수를 넣었다.

```solidity
function previewOdds(
    uint256 eventId,
    uint8 optionIndex
) external view returns (bool available, uint256 netPool, uint256 optionPool)
```

| 항목 | 의미 |
|---|---|
| `eventId` | 조회할 온체인 이벤트 ID. DB의 내부 ID와 혼동하면 안 된다 |
| `optionIndex` | 조회할 팀에 대응하는 0부터 시작하는 선택지 번호 |
| `available` | 해당 선택지의 배당률 산정 가능 여부 |
| `netPool` | 수수료를 차감한 순풀, 배당률의 분자 |
| `optionPool` | 해당 선택지에 모인 금액, 배당률의 분모 |

한 번 호출하면 선택지 하나의 값을 반환한다. 두 팀의 값을 보려면 각각의 `optionIndex`로 조회한다. 팀명은 이 함수가 반환하지 않으며 서버의 선택지 메타데이터와 연결해야 한다.

이전 미커밋 구현인 `previewPayout(eventId, optionIndex, amount)`에서 `amount` 입력과 `payout` 반환을 제거했다. 따라서 `amount == 0`, `amount > optionPool`, 개인 수령액의 `payout == 0` 조건도 사라졌다. 베팅하지 않은 사용자에게도 같은 팀 배당률을 제공하기 위한 변경이다.

### 2-2. 이벤트·선택지 존재 검사

```solidity
if (eventId == 0 || eventId > _eventCount) return (false, 0, 0);

Event storage betEvent = _events[eventId];
if (optionIndex >= betEvent.optionCount) return (false, 0, 0);
```

이벤트 ID는 1부터 생성되므로 0과 생성 개수를 초과하는 값은 거부한다. 이 검사를 먼저 해야 존재하지 않는 매핑 항목의 기본값을 정상 이벤트의 데이터처럼 읽지 않는다.

선택지 번호는 0부터 시작하므로 선택지가 2개라면 0과 1만 유효하다. 범위 밖 입력은 커스텀 에러를 발생시키는 대신 산정 불가를 반환한다.

### 2-3. 종결 상태 처리

```solidity
if (betEvent.state == EventState.CANCELLED) return (false, 0, 0);
if (
    betEvent.state == EventState.SETTLED &&
    optionIndex != betEvent.winningOptionIndex
) {
    return (false, 0, 0);
}
```

| 상태 | 처리 |
|---|---|
| OPEN, 마감 전 | 풀이 유효하면 산정 |
| 마감 후 정산 전 | 풀이 유효하면 산정. 이 함수는 closesAt으로 조회를 막지 않음 |
| CANCELLED | 모든 선택지 산정 불가 |
| SETTLED, 적중 선택지 | 풀이 유효하면 산정 |
| SETTLED, 패배 선택지 | 산정 불가 |

취소는 원금 환불 대상이고 예상 배당과 의미가 다르다. 정산 후 패배 선택지를 제외하는 정책은 기존 합의를 유지했다. 따라서 결과 화면에서 패배 팀의 “마감 당시 배당률”을 보여주는 용도로는 이 함수를 사용할 수 없다.

이 상태 검사가 있다고 해서 `available=true`를 “이 사용자에게 지급 가능”으로 해석해서는 안 된다. 조회는 사용자의 베팅 기록이나 이미 수령했는지를 검사하지 않는다.

### 2-4. 풀 조회와 수수료 재사용

```solidity
uint256 pool = _optionPool[eventId][optionIndex];
if (pool == 0) return (false, 0, 0);

uint256 total = betEvent.totalPool;
uint256 net = total - _rake(total, pool);
if (net == 0) return (false, 0, 0);

return (true, net, pool);
```

빈 선택지는 배당률의 분모가 0이므로 먼저 제외한다. 이후 기존 `_rake`를 호출해 순풀을 계산한다. `_rake`의 둘째 인자는 정산에서는 적중 팀의 풀이고, 여기서는 “조회한 팀이 적중한다고 가정했을 때의 풀”이다.

기존 수수료 구현은 다음과 같다. 이 함수를 수정하거나 새 수수료 함수를 추가하지 않았다.

```solidity
return winnerPool == 0 ? totalPool : totalPool - ((totalPool * 95) / 100);
```

정수 내림 때문에 `floor(totalPool * 5 / 100)`을 수수료로 따로 계산하면 같은 답이 나오지 않을 수 있다.

```text
전체 풀 10,001
기존 규칙: 순풀 floor(10,001 × 95 / 100) = 9,500
           수수료 10,001 - 9,500 = 501
5% 별도 내림: 수수료 500 → 순풀 9,501 (기존 정산과 다름)
```

`net == 0` 조건은 나눠줄 순풀이 없는 경우를 센티널로 처리하기 위한 것이다. 개인 지급액이 0으로 내림되는 조건과는 다르다. 예를 들어 순풀 1, 선택지 풀 2이면 배당률은 0.5배로 산정 가능하지만 개인 1포인트에 대한 수령액은 0으로 내려간다. 현재 구현은 이 경우 `true, 1, 2`를 반환한다.

### 2-5. false와 숫자 0의 정확한 의미

산정 불가 조건은 모두 `(false, 0, 0)`으로 통일했다. 이는 산정 불가일 때 숫자 필드를 사용하지 않도록 정의한 반환 규칙이다. **이벤트 오류의 원인을 구분하는 장치는 아니다.**

없는 이벤트, 빈 풀, 취소 이벤트는 반환값만으로 구분할 수 없다. 호출자는 먼저 `available`을 검사하고, false이면 표시용 센티널을 사용해야 한다. 원인 구분이 필요하면 별도 이벤트 정보로 확인해야 한다.

또한 오타로 입력한 ID가 실제 다른 이벤트를 가리키면 정상 결과가 나올 수 있다. 이 함수는 호출자가 원래 의도한 이벤트까지 판별하지 않는다.

## 3. 작업한 코드 — ABI와 공용 테스트 벡터

### 3-1. ABI 갱신

[PredictionMarket ABI](../../../contracts/abi/PredictionMarket.json)는 `pnpm --filter contracts export-abi`로 재생성했다. JSON을 직접 편집하지 않았다.

| ABI 항목 | 새 계약 |
|---|---|
| 함수명 | `previewOdds` |
| 입력 타입 | `uint256`, `uint8` |
| 출력 순서 | `bool available`, `uint256 netPool`, `uint256 optionPool` |
| 상태 변경 가능성 | `view` |

기존 기반 코드의 공개 함수 10개에 조회 함수 하나가 추가되어 11개가 됐다. 앞선 미커밋 `previewPayout`과는 이름·인자·반환 개수가 다르므로 해당 호출 코드와 호환되지 않는다. 새 ABI 파일만 교체해도 기존 배포의 실행 코드가 바뀌지는 않으므로 실제 연동에는 새 함수가 포함된 배포가 필요하다.

### 3-2. preview.json 구성

[공용 벡터](../../../packages/test-vectors/payout/preview.json)는 실제 베팅으로 구성할 풀과 그 풀에서 기대하는 조회 결과를 담는다.

| 구역 | 담는 데이터 | 사용하는 검증 |
|---|---|---|
| `returns` | 시그니처, 반환 순서, 산정 불가 형태 | 호출 계약 대조 |
| `formula` | 순풀·표시용 oddsBp 산식 | 소비자 구현 안내 |
| `snapshots` | 베팅 목록, 전체·선택지 풀, 기대 순풀·oddsBp | 정상값과 내림 경계 |
| `terminalStates` | 취소·정산 후 선택지별 산정 가능 여부 | 종결 상태 처리 |
| `unavailableInputs` | 없는 ID·선택지, 빈 선택지 입력 | false 및 숫자 0 반환 |
| `settlementConsistency` | 기존 정산 시나리오 번호 | 실제 정산과 산식 일치 |

금액은 JSON 문자열로 저장하고 테스트에서 `BigInt`로 변환한다. `reasonCode`는 테스트 설명용 데이터이며 컨트랙트가 반환하는 값이 아니다. false일 때 벡터에 기록된 원래 풀과 관계없이 실제 반환 숫자는 둘 다 0이다.

| 스냅샷 | 핵심 기대값 | 필요한 이유 |
|---|---|---|
| A | 두 팀 1.425배·2.85배, 세 번째 선택지는 빈 풀 | 선택지에 따라 분모가 달라지는지 확인 |
| B | 전체 10,001 → 수수료 501·순풀 9,500 | 수수료 별도 내림 오류와 oddsBp 내림 확인 |
| C | 전체 1 → 순풀 0 → 산정 불가 | 순풀이 없는 극단 입력 처리 |
| D | 순풀 1 / 선택지 풀 2 → oddsBp 5000 | 개인 수령액과 팀 배당률의 조건을 분리 |

개인 예상 수령액 목록과 amount 경계 입력은 제거했다. 정산 기대값은 기존 `settlement.json`을 복제하지 않고 시나리오 1·2·5·6·8을 번호로 참조한다. 현재 preview.json을 실제로 읽는 코드는 컨트랙트 테스트이며, 서버 테스트의 소비는 317번에 남아 있다.

## 4. 작업한 코드 — PredictionMarket.ts 테스트

### 4-1. 테스트 준비 과정

[테스트 파일](../../../contracts/test/PredictionMarket.ts)의 `previewOdds (S15P21A503-316)` 블록은 저장소 값을 직접 덮어쓰지 않고 실제 컨트랙트 경로로 풀을 구성한다.

1. `deployWired()`가 PointToken과 PredictionMarket을 배포하고 연결한 뒤 테스트 참가자에게 포인트를 발행한다.
2. `buildSnapshot()`이 벡터의 선택지 수·금액 범위로 이벤트를 생성한다.
3. `place()`가 참가자별 EIP-712 베팅 서명을 만들고 릴레이어의 `placeBetBatch`로 제출한다.
4. 마켓 토큰 잔액이 벡터의 전체 풀과 같은지 먼저 확인한다.
5. `preview()`가 세 반환값을 이름 있는 객체로 바꿔 기대값과 비교한다.

이 준비 과정으로 베팅 집계와 조회가 실제로 연결되는지 확인한다. `expectUnavailable()`은 플래그만 보는 대신 `{ available: false, netPool: 0n, optionPool: 0n }` 객체 전체를 비교한다.

### 4-2. 17개 테스트가 확인하는 동작

| 분류 | 개수 | 확인 내용 |
|---|---:|---|
| 스냅샷 A·B·C·D | 4 | 선택지별 순풀·풀·배당률·수수료, 산정 불가 |
| ABI 반환 계약 | 1 | 금액 입력 제거, 출력 이름과 순서 |
| 미참여자 조회 | 1 | 베팅하지 않은 별도 계정도 두 팀에 대해 같은 응답 수신 |
| 추가 베팅 | 1 | 체결 후 양 팀의 배당률 변화 |
| 수수료 내림 오류 | 1 | 전체 10,001에서 잘못된 순풀 9,501 배제 |
| 종결 상태 | 2 | 취소와 정산 후 선택지별 처리 |
| 잘못된 입력·빈 풀 | 1 | 범위 밖 ID·선택지, 빈 선택지, 참가 0건 이벤트 |
| 마감 후 조회·무상태 | 1 | 정산 전 조회 유지, 잔액·논스·조회값 불변 |
| 정산 산식 일치 | 5 | 기존 공용 시나리오에서 실제 Claimed 금액 대조 |
| 합계 | 17 | 새 조회 계약 검증 |

기존 ABI 대조 테스트는 커밋할 JSON과 컴파일 산출물이 같은지도 확인한다. 공개 함수 목록의 `FUNCTIONS`에는 `previewOdds(uint256,uint8): view`를 등록했고 함수 수 검사를 11개로 맞췄다.

### 4-3. 추가 베팅에 따른 변화 검증

처음 두 팀에 1,000씩 베팅하면 전체 풀 2,000, 순풀 1,900으로 양 팀이 모두 1.9배다. 그다음 새 참가자가 A팀에 2,000을 실제로 베팅한다.

| 시점 | A팀 풀 | B팀 풀 | 순풀 | A팀 oddsBp | B팀 oddsBp |
|---|---:|---:|---:|---:|---:|
| 최초 | 1,000 | 1,000 | 1,900 | 19000 | 19000 |
| 추가 체결 후 | 3,000 | 1,000 | 3,800 | 12666 | 38000 |

A팀 표시 배율은 1.2666배, B팀은 3.8배가 된다. 이 테스트는 함수가 고정된 배율을 반환하거나 예전 풀을 사용하는 오류를 확인한다. 신규 금액을 가정하는 시뮬레이션 테스트가 아니라 실제 체결 후 재조회 테스트다.

### 4-4. 정산 산식 일치 검증

정산 테스트는 적중 선택지의 값을 정산 전에 읽고, 마감 후 `settle`을 호출한 뒤 같은 값이 유지되는지 확인한다. 이어 각 적중자의 베팅 금액으로 지급액을 파생하고 기존 벡터 및 실제 `Claimed` 로그와 비교한다.

```ts
const payout = BigInt(bet.amount) * before.netPool / before.optionPool;
expect(payout).to.equal(BigInt(bet.expectedPayout));
await expect(claim(market, relayer, accounts[index]!, 1n, nonce))
  .to.emit(market, 'Claimed')
  .withArgs(1n, accounts[index]!.address, payout);
```

위 코드는 테스트 흐름의 발췌이며 `nonce`는 테스트에서 생성하는 수령용 논스다. 개인 지급액을 조회 함수의 반환값에 다시 넣은 것이 아니다.

표시용 oddsBp는 이미 내림된 값이라 정산 대조에 다시 사용하지 않는다. 예를 들어 순풀 9,500, 풀 3,000에서 oddsBp는 31666이다. 해당 풀 전체인 3,000에 대한 지급액은 원래 분수로 계산하면 9,500이지만, 표시값으로 `floor(3000 × 31666 / 10000)`을 계산하면 9,499가 된다. 금액 대조에는 원래 분자·분모를 유지한다.

## 5. 검증 결과

아래는 구현 변경 후 실제 수행한 검증 기록이다. Node v22.23.2와 저장소 pnpm을 사용했다. 기본 셸은 Node 24였지만 fnm으로 해당 검증 프로세스를 Node 22에서 실행했다.

| 명령 | 결과 |
|---|---|
| `pnpm --filter contracts export-abi` | 컴파일 및 ABI 재생성 성공 |
| `pnpm --filter contracts test` | 전체 196개 통과, previewOdds 블록 17개 포함 |
| `pnpm lint` | 1회 실행, 통과 |
| `pnpm typecheck` | 1회 실행, 전체 워크스페이스 통과 |
| `git diff --check` | 통과 |

루트 lint는 BE·shared를 검사하며 Solidity 린터는 포함하지 않는다. 컨트랙트는 컴파일·타입 검사·전체 테스트로 검증했다. 구현 검증 후에는 계약 설명 주석을 정정했다.

이번 결과 문서 상세화에서는 실행 코드를 바꾸지 않았으므로 테스트·lint·typecheck를 반복 실행하지 않았다. 문서의 코드 발췌·수치·테스트 구성을 실제 파일과 대조했다. 서버 API·FE 화면과 배포된 컨트랙트의 RPC 연동은 이번 검증 대상에 포함되지 않았다.

## 6. 서버 연동 계약과 남은 작업

### 6-1. 317번에서 연결할 조회 흐름

[317번 티켓](https://ssafy.atlassian.net/browse/S15P21A503-317)은 현재 풀 기준 팀별 예상 배당률 API 연동으로 수정했다. 서버는 DB 이벤트 ID를 온체인 eventId로 매핑하고, 동일 조회 기준 블록을 사용해 각 팀의 값을 읽어야 한다. 서로 다른 블록에서 조회하면 두 호출 사이의 베팅 체결로 풀이 달라질 수 있다.

다음은 후속 구현을 위한 호출 예시다. 현재 BE에 구현된 코드가 아니다.

```ts
const [available, netPool, optionPool] = await market.previewOdds(
  onChainEventId, optionIndex, { blockTag },
);
const oddsBp = available
  ? ((netPool * 10000n) / optionPool).toString()
  : '0';
```

`oddsBp`는 10000이 1배인 정수 문자열이다. 서버는 수수료를 다시 계산하지 않고 표시 배율만 파생한다. FE는 문자열의 정밀도를 유지하며 배수로 표시하고, 센티널 "0"은 0배가 아닌 `—`로 처리해야 한다.

### 6-2. 완료 범위와 제한

| 항목 | 현재 결과 또는 남은 작업 |
|---|---|
| 컨트랙트 팀별 조회 | 구현 및 테스트 완료 |
| ABI·공용 벡터·문서 공유 | 파일 갱신 완료 |
| 서버 상세 API | 기존 DB 산식을 온체인 조회로 교체해야 함 |
| 서버 목록 API | 선택지별 oddsBp와 조회 기준 블록 제공 필요 |
| QUEUED 금액 | 온체인 풀에 포함되지 않음. DB 집계와 섞지 않아야 함 |
| RPC 실패 | available=false와 구분해 별도 오류 정책 적용 필요 |
| 실제 배포 | 이번 작업에서는 재배포하지 않음. 새 함수를 포함한 배포 필요 |
| 서버 벡터 소비·RPC 테스트 | 317번에서 구현·검증 필요 |
| 개인 수령액·신규 베팅 견적 | 이번 조회 계약의 범위 밖 |
| 정산 후 패배 팀의 과거 배당률 | 기존 종결 상태 정책에 따라 제공하지 않음 |

316번의 조회 계약은 마련됐지만 사용자가 목록·상세 화면에서 온체인 기준 배당률을 보는 전체 흐름은 후속 서버·FE 연동이 필요하다. Jira 316번 제목·설명·완료 기준과 317번 연동 요구사항을 수정했으며, 316번은 머지 전 진행 중 상태로 관리한다. 커밋·push·MR·머지는 아직 수행하지 않았다.
