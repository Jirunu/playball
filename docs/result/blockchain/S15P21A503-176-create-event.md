# S15P21A503-176 — 이벤트 생성 컨트랙트 함수 구현 (결과)

| 항목 | 값 |
|---|---|
| 티켓 | [S15P21A503-176](https://ssafy.atlassian.net/browse/S15P21A503-176) `[BE] 이벤트 생성 컨트랙트 함수 구현` |
| 상위 에픽 | [S15P21A503-5](https://ssafy.atlassian.net/browse/S15P21A503-5) `[DEV] 1.1 관리자가 예측 주제를 생성할 수 있다.` |
| 브랜치 | `feature/S15P21A503-176-create-event` (`develop` 기준) |
| 계획서 | [`docs/plan/blockchain/S15P21A503-176-create-event.md`](../../plan/blockchain/S15P21A503-176-create-event.md) |
| 파트 폴더 | `blockchain` (티켓 라벨은 `BE` 지만 바뀐 파일은 전부 `contracts/` 다) |

**한 줄 결과** — `PredictionMarket.createEvent` 가 스텁에서 벗어났다. 관리자만 부를 수 있고,
이벤트를 온체인 장부에 저장한 뒤 `EventCreated` 로그를 발행한다. 컨트랙트 테스트 101건 통과.

---

## §0. 개념 정리 — 이 문서에 계속 나오는 것들

이 저장소를 처음 보는 사람을 위해 네 가지만 먼저 잡는다.

| 용어 | 뜻 |
|---|---|
| **스텁(stub)** | 함수 선언(이름·인자·반환 타입)만 있고 본문은 `revert` 하는 껍데기. `-151` 티켓이 **ABI 를 먼저 확정**하려고 이 컨트랙트 전체를 스텁으로 만들어 뒀다 |
| **ABI** | 컨트랙트의 함수·이벤트·에러 목록을 적은 JSON. 밖에서 컨트랙트를 부르려면 이것이 필요하다. `contracts/abi/*.json` 으로 커밋되어 있다 |
| **인덱서** | 체인의 로그를 읽어 DB 테이블을 채우는 백엔드 컴포넌트. **DB 프로젝션의 단일 기록자**다(ADR-0002) |
| **프로젝션** | 체인 로그에서 파생시킨 DB 테이블. `betting_events` · `betting_options` 가 이 티켓의 로그에서 나온다 |

**가장 중요한 전제 하나.** 인덱서는 컨트랙트에 **질문하지 않는다.** 로그(이벤트)만 읽는다.
그래서 화면에 필요한 값은 전부 로그에 실려 있어야 한다 — 나중에 조회로 메꾸려 하면
과거 블록을 다시 훑는 재구축(replay)이 그때의 상태를 복원할 수 없다.

---

## §1. 구조 — 무엇이 어디에 생겼나

### 1-1. 이 티켓이 채운 자리

에픽 `-5` 의 조각은 이미 다 있었고 **가운데만 비어 있었다.**

```
[FE] 관리자 생성 폼 (-38)
        ↓
[BE] 관리자 API (-177·-191)  ─── 대기소에 제목·라벨 저장 ───┐
        ↓ createEvent 트랜잭션                              │
★ PredictionMarket.createEvent  ← 이 티켓 ★                │
        ↓ EventCreated 로그                                 │
[BE] 인덱서 핸들러 (-178)  ←─── 해시 재계산해 대조 ──────────┘
        ↓
betting_events 1줄 + betting_options optionCount 줄
```

이 함수는 지금까지 `NotImplemented()` 로 되돌렸다. 즉 **체인에 예측 이벤트가 생길 경로가
아예 없었고**, 완성돼 있던 `-178` 인덱서 핸들러는 입력이 영영 오지 않는 상태였다.

### 1-2. 바뀐 파일

| 파일 | 변경 | 줄 |
|---|---|---|
| [`contracts/contracts/PredictionMarket.sol`](../../../contracts/contracts/PredictionMarket.sol) | `createEvent` 본문 구현 · 이벤트 장부 상태 추가 · 검증 에러 3종 추가 · 주석 갱신 | +100 / −28 |
| [`contracts/abi/PredictionMarket.json`](../../../contracts/abi/PredictionMarket.json) | 재생성 (**에러 3개만 늘었다**) | +15 |
| [`contracts/test/PredictionMarket.ts`](../../../contracts/test/PredictionMarket.ts) | §10 `createEvent` 동작 테스트 9건 추가 · 머리말 갱신 | +196 / −10 |
| [`contracts/scripts/deploy-local.ts`](../../../contracts/scripts/deploy-local.ts) | 배포 후 안내 문구가 사실과 달라져 갱신 | +4 / −3 |

**백엔드·프론트엔드는 한 줄도 바뀌지 않았다.** 함수와 이벤트의 표면이 그대로여서다 (§3-2).

### 1-3. 컨트랙트에 생긴 것

```solidity
// 상태 — 이벤트 장부
struct Event { bytes32 metadataHash; uint64 closesAt; uint8 optionCount;
               uint256 minBet; uint256 maxBet; }
mapping(uint256 => Event) private _events;      // eventId → 이벤트 (id 는 1부터)
uint256 private _eventCount;                    // 마지막 id 이자 개수

// 커스텀 에러 — 생성 인자 검증
error InvalidClosesAt();     error InvalidOptionCount();     error InvalidBetRange();
```

**조회 함수는 하나도 늘지 않았다.** 이유는 §2-3 에 있다.

---

## §2. 코드 — 무엇을 왜 그렇게 썼나

### 2-1. `createEvent` 본문 — 티켓 완료 기준 셋을 그대로 따라간다

완료 기준은 셋이었다.

> 표시 문자열은 올리지 않고 해시만 커밋하며, **관리자만** 호출할 수 있고
> **생성 로그에 선택지 개수가 포함된다.**

```solidity
function createEvent(
    bytes32 metadataHash, uint64 closesAt, uint8 optionCount,
    uint256 minAmount, uint256 maxAmount
) external returns (uint256 eventId) {
    if (msg.sender != _admin) revert NotAdmin();                          // ← 완료 기준 ②

    if (closesAt <= block.timestamp) revert InvalidClosesAt();            // ← §2-2
    if (optionCount < 2) revert InvalidOptionCount();
    if (minAmount == 0 || maxAmount < minAmount) revert InvalidBetRange();

    eventId = ++_eventCount;                                              // ← §2-4

    _events[eventId] = Event({ metadataHash: metadataHash, closesAt: closesAt,
                               optionCount: optionCount,
                               minBet: minAmount, maxBet: maxAmount });

    emit EventCreated(eventId, metadataHash, closesAt,
                      optionCount, minAmount, maxAmount);                 // ← 완료 기준 ③
}
```

**완료 기준 ①(표시 문자열을 올리지 않는다)은 코드가 아니라 시그니처가 지킨다.** 인자가
`bytes32 metadataHash` 하나뿐이라 제목을 올릴 자리가 없다. 이 함수는 사람이 읽는 값을
**가질 수 없다.** 제목·설명·라벨은 백엔드 대기소(`pending_event_metadata`)에 남고,
인덱서가 그것으로 해시를 다시 계산해 대조한다(`-178`).

시그니처는 `-151` 이 확정한 것이므로 이 티켓의 역할은 **그것을 바꾸지 않는 것**이었다.
그래서 "지금 지켜지고 있다" 로 끝내지 않고 테스트로 못 박았다 (§3-1 의 첫 테스트).

**권한 검사가 이 컨트랙트의 첫 권한 검사다.** `_admin` 은 `-173` 이 저장해 뒀지만
지금까지 아무 함수도 그 값으로 판정하지 않았다. `-173` 결과 문서의 인계표가 이 티켓을
지목했고(`admin() 은 저장돼 있다. onlyAdmin 검사를 넣어야 한다`), 여기서 이행했다.

### 2-2. 검증 4종 — "로그는 되돌릴 수 없다" 에서 나온다

완료 기준은 권한만 요구한다. 검증을 더한 것은 **사용자 확인을 받은 결정**이다(계획서 §7).

근거는 하나다. **로그가 한 번 나가면 되돌릴 방법이 없다.** 인덱서가 그것으로 프로젝션을
만들고, 이 컨트랙트에는 이벤트를 고치거나 지우는 함수가 없다(ADR-0002). 그래서
"이 값으로 만들어지면 그 이벤트는 영영 쓸모없다" 는 것만 골라 막았다.

| 검사 | 막지 않으면 무슨 일이 나나 |
|---|---|
| `closesAt > block.timestamp` | 태어날 때 이미 마감된 이벤트. 화면에는 뜨는데 아무도 베팅할 수 없다 |
| `optionCount >= 2` | 인덱서가 `betting_options` 를 그 개수(=0·1개)만큼 만든다. 고를 것이 없는 예측 |
| `minAmount > 0` | 0 포인트 베팅이 허용된다 |
| `maxAmount >= minAmount` | 어떤 금액도 범위를 통과할 수 없다. `-184` 가 전건을 `AMOUNT_OUT_OF_RANGE` 로 거절한다 |

**넣지 않은 검사 둘**, 그리고 그 이유.

- `metadataHash != 0` — 해시가 틀리면 인덱서가 재계산 대조에서 거른다(`-178`).
  컨트랙트가 한 번 더 볼 이유가 약하다.
- `optionCount` 상한 (예: 10 이하) — **기획 결정인데 어디에도 없다.** `uint8` 의 255 가
  자연 상한이고 인덱서도 255 를 상한으로 파싱한다. 없는 정책을 컨트랙트가 발명하지 않는다.

`block.timestamp` 를 마감 판정에 쓴다. 채굴자가 초 단위로 밀 수 있지만 마감이 분·시간
단위라 영향이 없다.

### 2-3. **조회 함수를 늘리지 않았다** — 기존 테스트가 그렇게 요구한다

`contracts/test/PredictionMarket.ts` 에 `-151` 이 넣어 둔 테스트가 있다.

```ts
it('external 함수는 계획한 10개뿐이다', () => { … });
// 초과도 실패시킨다. 조회용 헬퍼가 슬쩍 늘면 백엔드가 그것에 기대기 시작한다.
```

그래서 `getEvent()` · `eventCount()` 를 만들지 않았고, **`public` 상태 변수도 쓰지 않았다** —
`public` 은 getter 를 자동으로 만들어 같은 테스트를 깨뜨린다. 상태는 전부 `private` 이다.

**노출하지 않아도 되는 이유**는 §0 의 전제 그대로다. 인덱서는 조회를 하지 않고 로그만 본다.
같은 컨트랙트 안의 후속 함수(`-184`·`-190`)는 `_events` 를 직접 읽으면 된다.

### 2-4. eventId 는 1부터 증가하는 순번

`eventId = ++_eventCount` 로 1, 2, 3 … 이 된다. **사용자 확인을 받은 결정**이다(계획서 §7).

인덱서는 이 값을 `betting_events.chainEventId`(VarChar(100) 문자열)로 그대로 받고
**값의 의미를 묻지 않는다** — `args.ts` 가 "불투명 문자열이다" 라고 적어 뒀다. 그래서
해시를 써도 됐지만 순번을 골랐다.

- 시연·디버깅에서 `chainEventId=1` 이 `0x9f2c…` 보다 읽기 쉽다.
- 저장이 `mapping(uint256 => Event)` 하나로 끝나고, 존재 판정이 `id <= _eventCount` 다.
- **0 을 쓰지 않는다.** `uint256` 의 기본값이 0 이라, 0 을 유효한 id 로 쓰면 "없는 이벤트" 와
  "0번 이벤트" 가 구분되지 않는다. `betting_events` 의 `BIGSERIAL` 도 1부터다.

### 2-5. 저장 구조에 정산 필드를 미리 넣지 않았다

`-190`(정산·취소)은 `settled` · `winningOptionIndex` 를, `-184`(베팅)는 풀 집계를 같은
구조체에 더해야 한다. **지금 넣지 않았다.** 여기서 쓰지 않는 필드이고, 그 값의 모양은
그것을 구현하는 티켓이 정하는 편이 낫다. Solidity 구조체는 재배포뿐이라 나중에 더해도
마이그레이션 비용이 없다.

### 2-6. `_stub()` 은 남았다

`settle` · `cancel` · `placeBetBatch` · `claimFor` · `withdrawFor` 다섯이 아직 쓴다.
`NotImplemented` 에러도 그대로다. 마지막 함수가 구현되면 그때 사라진다.

### 2-7. 사실과 달라진 주석·출력을 고쳤다

내 변경 때문에 **틀린 말이 된 것들**만 고쳤다. 범위를 넓힌 것이 아니다.

| 위치 | 원래 | 지금 |
|---|---|---|
| `.sol` 머리말 | "이 파일은 스텁입니다" | 함수별 구현 상태 표시 (`createEvent` ✅) |
| `.sol` `admin()` | "**아직 검사에 쓰이지 않습니다**" | `createEvent` 가 판정한다 |
| `.sol` 권한 변수 블록 | "권한 검사와 토큰 호출은 넣지 않았습니다" | `_admin` 은 `createEvent` 가 쓴다 |
| `test` 머리말 | "**이 테스트는 기능을 확인하지 않는다**" | ABI 계약(§1~9) + 동작(§10) 두 층 |
| `deploy-local.ts` 출력 | "PredictionMarket 의 쓰기 함수는 아직 NotImplemented() 로 되돌립니다" | createEvent 만 동작한다 |

---

## §3. 검증 결과 — 실제로 돌린 것

### 3-1. 컨트랙트 테스트 — 101건 통과

```
pnpm --filter contracts test
  → 101 passing (3s)      (실패 0)
```

`-151`·`-173` 이 만든 기존 92건이 **하나도 깨지지 않았다.** 특히 이 셋이 중요하다.

| 기존 테스트 | 지킨 것 |
|---|---|
| `createEvent(…) 의 셀렉터가 0xb1dadca5 다` | 백엔드 `-153` 이 박아 둔 값과 같다 → 트랜잭션이 이 함수에 닿는다 |
| `EventCreated(…) 의 topic0 이 고정값과 같다` | 인덱서가 로그를 골라 받는 키가 그대로다 |
| `external 함수는 계획한 10개뿐이다` | 조회를 늘리지 않았다 (§2-3) |

새로 더한 9건 (§10 `createEvent`):

| 테스트 | 무엇을 지키나 |
|---|---|
| createEvent 인자와 EventCreated 로그에 문자열 타입이 없다 | **완료 기준 ①.** 나중에 "제목도 올리자" 는 변경이 들어오면 여기서 깨진다 |
| 관리자가 부르면 EventCreated 를 인자 그대로 발행한다 | **완료 기준 ③.** `optionCount` 포함 6개 값 전부 대조 |
| 반환값이 로그의 eventId 와 같다 | `-191` 이 반환값으로 대기소 줄을 맞춘다. 다르면 메타가 영영 결합되지 않는다 |
| eventId 는 1부터 1씩 늘어난다 | §2-4 |
| 관리자가 아니면 NotAdmin 으로 되돌린다 | **완료 기준 ②.** 릴레이어·제3자 둘 다 막힌다 |
| 권한 실패는 이벤트를 만들지 않는다 | 되돌림이 카운터까지 되돌리는지 |
| 마감이 과거면 InvalidClosesAt | §2-2. `0` · 과거 · **같은 초** 셋 다 |
| 선택지가 2개 미만이면 InvalidOptionCount | §2-2. 0·1 거부, 2·255 통과 |
| 베팅 범위가 성립하지 않으면 InvalidBetRange | §2-2. 정액 베팅(min == max)은 통과한다 |

> 마감 시각을 리터럴(`1800000000`)로 쓰지 않고 `블록 시각 + 1시간` 으로 계산한다.
> 리터럴은 언젠가 과거가 되어 테스트가 **날짜 때문에** 깨진다.

### 3-2. ABI 재생성 — 에러 3개만 늘었다

```
pnpm --filter contracts export-abi
git diff contracts/abi/PredictionMarket.json
  → +15줄: InvalidBetRange · InvalidClosesAt · InvalidOptionCount 세 항목뿐
```

**함수·이벤트 표면은 한 글자도 바뀌지 않았다.** 그래서 백엔드의
`ADMIN_FUNCTIONS`(`rpc-admin-tx.adapter.ts`)와 `MARKET_EVENT_FRAGMENTS`(`watched-events.ts`)를
고칠 것이 없다. `abi/PredictionMarket.json 이 컴파일 산출물과 같다` 테스트가 재생성을
잊지 않았는지 확인한다.

### 3-3. 컴파일 — 경고 0

```
pnpm --filter contracts compile
  → Compiled 1 Solidity file successfully (evm target: paris).
```

`-151` 이 씨름했던 `stateMutability` 경고(2018)가 나오지 않는다. 본문이 실제로 상태를
쓰므로 `nonpayable` 이 자연스럽게 유지된다 — `_stub()` 의 자기 대입 트릭이 필요 없어졌다.

### 3-4. 타입체크 · 린트 — 통과

```
pnpm typecheck    → contracts · packages/shared · fe · be 전부 Done
pnpm lint         → be · packages/shared Done
```

**첫 `pnpm typecheck` 은 `be` 에서 실패했다.** 원인은 이 변경과 무관한 **로컬 환경 문제**였다.

- `@nestjs/jwt` 가 `be/package.json` 에 있는데 설치돼 있지 않았다
- `schema.prisma` 에 `tokenVersion` 이 있는데 생성된 Prisma Client 가 낡았다

`pnpm install --frozen-lockfile` 과 `pnpm generate` 로 환경을 맞춘 뒤 다시 돌려 통과했다.
**lockfile 은 바뀌지 않았고**(`git diff pnpm-lock.yaml` 무변경), 생성물은 gitignore 대상이라
커밋에 들어가지 않는다. 이 티켓은 새 의존성을 추가하지 않았다.

`contracts` 는 루트 `lint` 대상이 아니다 (`pnpm lint` = `be` + `@app/shared`).
`-173` 결과 문서가 이미 남긴 사실이고 이 티켓이 바꿀 사안이 아니다.

### 3-5. 그 외 확인

- **임시 파일·비밀값 없음**
- **하위 폴더에 lockfile 을 만들지 않았다**
- **생성물을 직접 편집하지 않았다** — `abi/*.json` 은 `export-abi` 스크립트로 다시 뽑았다
- **다른 파트 영역을 건드리지 않았다** — 바뀐 파일 4개가 전부 `contracts/` 다

---

## §4. 아직 안 끝난 것 · 남은 위험

### 4-1. 완료 기준은 셋 다 채웠다

| # | 완료 기준 | 어디서 지키나 | 상태 |
|---|---|---|---|
| ① | 표시 문자열은 올리지 않고 해시만 커밋 | 시그니처에 문자열 인자가 없다 + 테스트가 고정 | ✅ |
| ② | 관리자만 호출할 수 있다 | `msg.sender != _admin` → `NotAdmin` | ✅ |
| ③ | 생성 로그에 선택지 개수가 포함된다 | `EventCreated` 의 `optionCount` 를 실제로 발행 | ✅ |

### 4-2. **체인에서 끝까지 돌려 보지 못했다** ⚠️ 가장 큰 남은 위험

검증은 전부 **하드햇 인메모리 체인**에서 했다. 다음 두 가지는 **확인하지 못했다.**

1. **로컬 노드에 배포한 뒤 백엔드가 실제로 트랜잭션을 보내 성공하는 것**
   (`pnpm chain:node` → `pnpm chain:deploy:local` → `rpc-admin-tx.adapter` 호출)
2. **인덱서가 그 로그를 받아 `betting_events` · `betting_options` 를 만드는 것**

2번이 성립하려면 대기소에 메타를 넣는 관리자 API(`-177`·`-191`)가 있어야 하는데
**아직 없다.** 대기 줄이 없으면 `-178` 핸들러는 `warn` 을 남기고 그 이벤트를 건너뛴다
(설계상 정상 동작이다). 즉 **끝까지 이어지는 확인은 `-191` 이 들어와야 가능하다.**

셀렉터·topic0 을 양쪽에서 리터럴로 고정하고 있어 "조용히 어긋나는" 실패는 막혀 있지만,
그것이 실제 연결을 확인한 것과 같지는 않다.

### 4-3-1. `eventId` 를 백엔드가 얻는 경로 — 리뷰 중 드러나 합의됐다

이 티켓이 만든 문제가 아니라 **처음으로 드러낸** 문제다. 리뷰에서 제기했고
백엔드 담당자가 방식을 확인해 주어 해소됐다. 남은 항목은 아래 표 셋뿐이다.

**반환값은 백엔드에 도달하지 않는다.** 상태를 바꾸는 함수를 트랜잭션으로 부르면 반환값이
호출자에게 돌아오지 않는다 — 트랜잭션은 나중에 블록에 실리고, 그때 남는 영수증에는
**로그만** 담긴다. `admin-tx.port.ts` 의 `SentTx` 가 `{ chainId, txHash, nonce }` 뿐이고
주석이 "**영수증이 아니다**" 라고 못 박은 것이 그 사실이다.

`returns (uint256)` 를 읽을 수 있는 것은 둘뿐이다.

| 방법 | 지금 쓰는 곳 |
|---|---|
| 다른 **컨트랙트**가 같은 트랜잭션 안에서 부를 때 | 없다 |
| `eth_call` **모의 실행** (상태를 바꾸지 않는다) | 테스트의 `staticCall` |

**그래서 무엇이 문제였나.**

인덱서(`-178`)는 `pending_event_metadata.chainEventId` 로 대기 줄을 찾는다. 그런데
대기 줄을 **트랜잭션 전에** 만들면 그 시점에 `eventId` 가 없다 — 채굴돼야 정해진다.

```
-177 관리자 API : 대기 줄 INSERT (chainEventId 가 필요하다)  ← 이 시점에 eventId 는 없다
      ↓ 트랜잭션 전송 → txHash 만 받는다
      ↓ … 채굴 …
-178 인덱서     : 대기 줄을 chainEventId 로 찾는다           ← 못 찾으면 건너뛴다
```

**순번 방식 때문이 아니다.** 해시로 만들어도 관리자 API 가 미리 알 수 없는 것은 같다.
`eth_call` 로 미리 떠볼 수는 있지만, 그 사이에 다른 `createEvent` 가 먼저 채굴되면
값이 어긋난다 — 예측이지 보장이 아니다.

**해결은 `-177`·`-191` 의 몫이다.** 이 컨트랙트에서 할 일은 없다. 후보는 셋이었다.

| # | 방법 | 판정 |
|---|---|---|
| 1 | 전송 후 영수증의 `EventCreated` 로그에서 `eventId` 를 꺼내 대기 줄을 채운다 | ✅ **백엔드 채택** |
| 2 | 인덱서가 `chainEventId` 대신 `txHash` 로 대기 줄을 찾게 `-178` 을 고친다 | 미채택 |
| 3 | 컨트랙트가 id 를 인자로 받는다 | ❌ **불가능.** 시그니처가 `-153`·`-151` 로 고정 |

> **⟲ 정정 (2026-09-03, S15P21A503-177) — 아래 "확정된 흐름" 은 채택되지 않았다.**
>
> 관리자 API 를 착수하면서 재검토했고 **2안 계열로 갔다.** 대기 줄의 결합 키를
> `chainEventId` → `metadataHash` 로 옮겨, **전송 전에** 대기 줄을 넣는다.
> 아래 §4-3-1 의 나머지 서술(반환값이 도달하지 않는다 · 예측이 아니라 보장이 필요하다)은
> 그대로 유효하다. 바뀐 것은 **그 제약을 어떻게 푸느냐**뿐이다.
>
> | 1안(아래)이 남기는 것 | `metadataHash` 안 |
> |---|---|
> | 크래시 창 — 전송 성공 후 INSERT 전에 죽으면 **제목·라벨이 사라지고 장기 잔류에도 안 뜬다** | 없다. 메타가 먼저 디스크에 있다 |
> | reorg — `wait(1)` vs 인덱서 5컨펌 | 무관 |
> | 응답 시간 — 채굴을 기다리면 "즉시 응답" 방침과 충돌 | 그대로 즉시 응답 |
> | `-153` 의 `AdminTxPort`·목 어댑터 변경 필요 | 불필요 |
>
> `metadataHash` 는 관리자 API 가 직접 계산해 트랜잭션에 실어 보내고 로그에도 그대로
> 실려 오므로, **양쪽이 처음부터 같은 값을 안다** — 채굴을 기다릴 이유가 없다.
> 인덱서 핸들러의 조회 키 전환은 [S15P21A503-264](https://ssafy.atlassian.net/browse/S15P21A503-264) 가 맡는다.
> 근거: `docs/plan/backend/S15P21A503-177-admin-create-event.md` §7-1.

#### ~~확정된 흐름 (백엔드 확인, 2026-09-02)~~ — 위 정정 참조

```
① 트랜잭션 전송  →  ② 영수증 수신  →  ③ txHash 대조  →  ④ 대기 줄 INSERT
                        └ EventCreated 로그에서 eventId 를 꺼낸다
```

`eventId` 를 **확정된 뒤에** 쓰므로 예측이 필요 없다. 위에 적은 경합(관리자 둘이 같은
번호를 예측하는 상황)이 성립하지 않는다. `txHash` 대조도 필요하다 — 한 블록에
`EventCreated` 가 여럿일 수 있어 자기 트랜잭션의 로그만 골라야 한다.

**순서 경합은 여유가 있다.** 인덱서는 체인 머리를 바로 따라가지 않고 확정 블록 수만큼
뒤에서 따라간다 — `indexer.service.ts` 의 `safeHead = latest - CHAIN_CONFIRMATIONS`
(기본 5). 블록 100 의 로그를 인덱서가 보는 것은 블록 105 이후이므로, 관리자 API 가
그 사이에 대기 줄을 넣으면 된다.

#### 그래도 `-177`·`-191` 이 정해야 하는 것 셋

| # | 항목 | 내용 |
|---|---|---|
| ① | **크래시 창** ⚠️ | 트랜잭션은 성공했는데 대기 줄 INSERT 전에 API 서버가 죽으면 **제목·라벨이 사라진다** — 그 시점에 메모리에만 있기 때문이다. 실패 창이 트랜잭션 앞에서 **뒤로 옮겨간** 것이다. 대안: 전송 직전에 `txHash` 로 줄을 만들고 영수증 후 `chainEventId` 를 UPDATE 하면 없어진다. 단 `chainEventId` 가 지금 `NOT NULL @unique` 라 **스키마 변경이 필요하다** |
| ② | **reorg 깊이** | `tx.wait()` 는 기본 1 컨펌인데 인덱서는 5 컨펌을 기다린다. 그 사이 재편성이 나면 `eventId` 가 달라진다. `tx.wait(CHAIN_CONFIRMATIONS)` 로 깊이를 맞추면 없어진다 |
| ③ | **응답 시간** | `admin-tx.port.ts` 의 `SentTx` 주석이 "관리자 API 는 이 값을 받아 **즉시 응답**한다" 고 정해 뒀다. 채굴을 기다리면 그 방침과 부딪힌다 — 뒷일을 백그라운드로 돌리든 주석의 방침을 바꾸든 하나는 정해야 한다 |

> **구현 시 함정.** 영수증에 오는 것은 반환값이 아니라 **로그**다. `receipt.logs` 에서
> `EventCreated` 를 찾아 `parseLog` 로 꺼내야 한다 — 위 "반환값은 도달하지 않는다" 가
> 여기에도 그대로 적용된다.

### 4-3. 인계 사항

| 티켓 | 이 티켓이 넘기는 것 |
|---|---|
| `-191` 관리자 API | **`eventId` 는 반환값이 아니라 `EventCreated` 로그에서 꺼내야 한다.** ⟲ 다만 대기 줄 결합에는 그것이 필요 없어졌다 — `-177` 이 결합 키를 `metadataHash` 로 옮겨 **크래시 창 · reorg 깊이 · 응답 시간** 셋이 함께 해소됐다(§4-3-1 정정) |
| `-191` 관리자 API | `AdminTxFailure` 에 `NOT_ADMIN` 을 쪼갤 근거가 이제 **동작한다.** 다만 ethers 는 ABI 를 모르는 커스텀 에러에 `reason` 을 채우지 않으므로 `ADMIN_FUNCTIONS` 에 `'error NotAdmin()'` 조각을 더해야 한다 (`-151` 결과 §4-2 가 예고한 그대로) |
| `-191` 관리자 API | **검증 에러 3종이 새로 생겼다** — `InvalidClosesAt` · `InvalidOptionCount` · `InvalidBetRange`. 관리자 화면에 사유를 보여주려면 같은 방식으로 조각을 선언해야 한다 |
| `-184` 베팅 배치 | `_events[eventId]` 로 `closesAt` · `optionCount` · `minBet` · `maxBet` 를 읽어 판정한다. 존재 판정은 `id != 0 && id <= _eventCount` |
| `-190` 정산·취소 | `settled` · `cancelled` · `winningOptionIndex` 를 `struct Event` 에 **추가해야 한다.** 이 티켓은 넣지 않았다 (§2-5). `settle`·`cancel` 의 `onlyAdmin` 도 그쪽 몫이다 |

### 4-4. 하지 않은 것 (계획대로)

| 항목 | 누가 |
|---|---|
| `settle` · `cancel` 본문과 권한 검사 | `-190` |
| `placeBetBatch` · `claimFor` · `withdrawFor` 본문 | `-184` · `-195` · `-198` |
| 정산·풀 집계 필드 | `-184` · `-190` |
| 조회 함수 추가 | — (ABI 계약이 10개로 고정) |
| `AdminTxFailure` 에 `NOT_ADMIN` 추가 | `-191` |
| 관리자 API · 대기소 메타 저장 | `-177` · `-191` |
| `DemoEmitter.sol` 삭제 | `-178` 예정으로 기록돼 있다. 이 티켓 범위 밖 |

### 4-5. 환경 메모

로컬 Node 가 **v24.18.0** 인데 `.nvmrc` · `engines` 는 22.x 를 요구한다. 검증은 전부
통과했지만 **CI 와 다른 런타임에서 돌린 결과**다. `-173` 결과 문서도 같은 사실을 남겼다.
저장소 설정을 고칠 사안이 아니라 로컬 환경 문제다.
