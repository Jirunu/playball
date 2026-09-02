# S15P21A503-176 — 이벤트 생성 컨트랙트 함수 구현 (계획서)

| 항목 | 값 |
|---|---|
| 티켓 | [S15P21A503-176](https://ssafy.atlassian.net/browse/S15P21A503-176) |
| 제목 | `[BE] 이벤트 생성 컨트랙트 함수 구현` |
| 유형 · 우선순위 | 작업 · High |
| 상위 에픽 | [S15P21A503-5](https://ssafy.atlassian.net/browse/S15P21A503-5) `[DEV] 1.1 관리자가 예측 주제를 생성할 수 있다.` |
| 담당 (Jira) | 이정태 |
| 상태 | 진행 중 (이미 그 상태였다 — 변경하지 않았다) |
| 브랜치 | `feature/S15P21A503-176-create-event` (`develop` 기준) |
| 파트 폴더 | `blockchain` (티켓 라벨은 `BE` 지만 바뀌는 파일은 전부 `contracts/` 다 — `-173` 과 같은 상황) |

**티켓 완료 기준 (원문)**

> Slice 1.1.2. 메타 해시와 마감 시각, 선택지 개수, 최소·최대 금액으로 이벤트를 온체인에 생성한다.
> 완료 기준: 표시 문자열은 올리지 않고 해시만 커밋하며, 관리자만 호출할 수 있고
> 생성 로그에 선택지 개수가 포함된다.

완료 기준을 셋으로 쪼개면 이렇다.

| # | 완료 기준 | 어디서 지키나 |
|---|---|---|
| ① | 표시 문자열을 올리지 않고 **해시만** 커밋한다 | 인자가 `bytes32 metadataHash` 하나뿐이다 (`-151` 이 확정한 시그니처). 이 티켓은 그것을 **바꾸지 않는 것**으로 지킨다 |
| ② | **관리자만** 호출할 수 있다 | `msg.sender != _admin` → `revert NotAdmin()`. `-173` 이 저장한 `_admin` 을 처음으로 **판정에 쓴다** |
| ③ | **생성 로그에 선택지 개수가 포함된다** | `EventCreated` 의 `optionCount`. 이미 이벤트 선언에 있다 — 이 티켓은 실제로 `emit` 한다 |

---

## 1. 왜 이 작업이 필요한가

### 1-1. `createEvent` 는 지금 되돌리기만 한다

[`contracts/contracts/PredictionMarket.sol:298`](../../../contracts/contracts/PredictionMarket.sol) 의
`createEvent` 는 `-151` 이 커밋한 **스텁**이다. 인자를 한 번씩 참조하고 `_stub()` 을 불러
`NotImplemented()` 로 되돌린다. 즉 **체인에 예측 이벤트가 생길 수 있는 경로가 없다.**

### 1-2. 이 함수가 막고 있는 것 — 위아래가 이미 다 만들어져 있다

에픽 `-5`(관리자 예측 주제 생성)의 앞뒤 조각은 이미 develop 에 들어와 있고, **가운데만 비어 있다.**

```
[FE] 관리자 생성 폼 (-38)  →  [BE] 관리자 API (-177·-191)  →  ★ createEvent (-176) ★
                                                                      ↓ EventCreated 로그
                                          [BE] 인덱서 핸들러 (-178)  →  betting_events + betting_options
```

| 이미 있는 것 | 이 함수의 무엇에 기대나 |
|---|---|
| [`be/.../rpc-admin-tx.adapter.ts`](../../../be/src/clients/chain/adapters/rpc-admin-tx.adapter.ts) `-153` | `createEvent(bytes32,uint64,uint8,uint256,uint256)` 셀렉터 `0xb1dadca5` 로 트랜잭션을 보낸다. **지금 보내면 revert 한다** |
| [`be/src/indexer/handlers/event-created.ts`](../../../be/src/indexer/handlers/event-created.ts) `-178` | `EventCreated` 로그를 받아 대기소 메타와 결합해 프로젝션을 만든다. **로그가 나온 적이 없다** |
| [`packages/shared`](../../../packages/shared/src/metadata-hash.ts) `-154` | `computeMetadataHash` 가 만든 해시를 컨트랙트가 커밋하고, 인덱서가 재계산해 대조한다 |

`-178` 은 완성돼 있는데 **입력이 영영 오지 않는 상태**다. 이 티켓이 그 입력을 만든다.

### 1-3. `-173` 이 저장만 해 둔 권한을 처음으로 쓴다

`-173` 결과 문서 §4-4 의 인계표가 이 티켓을 지목한다.

> | `-176` `createEvent` | `admin()` 은 저장돼 있다. `onlyAdmin` 검사를 넣어야 한다 |

`_admin` 은 `-159`(로컬 배포)가 "관리자 계정 설정" 을 못 해서 `-173` 으로 이관된 항목이었다.
저장은 됐지만 **아직 아무 함수도 그 값으로 판정하지 않는다.** 이 티켓이 첫 소비자다.

---

## 2. 현재 상태

### 2-1. 있는 것

| 있는 것 | 위치 | 상태 |
|---|---|---|
| `createEvent` 시그니처·셀렉터 | `PredictionMarket.sol` | 확정 (`-151`). ABI 파일·백엔드·테스트가 `0xb1dadca5` 를 못 박고 있다 |
| `EventCreated` 이벤트 선언 | 같은 파일 | 확정 (`-151`). topic0 `0xe14b…75a8` 를 양쪽 테스트가 고정 |
| `_admin` · `_token` · `_relayer` | 같은 파일 | 저장·조회만 (`-173`). **판정에 쓰이지 않는다** |
| 커스텀 에러 `NotAdmin` 외 14종 | 같은 파일 | 선언만. 아무도 `revert` 하지 않는다 |
| ABI 계약 테스트 | `contracts/test/PredictionMarket.ts` | 통과 중. **external 함수가 10개를 넘으면 실패한다** |

### 2-2. 없는 것

- **이벤트를 담을 저장 구조가 없다.** `-151` 은 "이벤트·베팅 저장 구조는 후속 티켓이 정합니다"
  라고 명시적으로 비워 뒀다. 이 티켓이 그 구조를 **처음 정한다.**
- **eventId 를 만드는 규칙이 없다.** 인덱서는 로그의 `eventId` 를 `betting_events.chainEventId`
  (VarChar(100) 문자열)로 그대로 쓴다 — 값의 의미를 묻지 않는다. 그래서 규칙은 컨트랙트가 정한다.
- **입력 검증이 없다.** 마감이 이미 지난 이벤트, 선택지 0개짜리 이벤트를 막는 것이 아무 데도 없다.

---

## 3. 설계 판단 — 결정이 필요한 지점

### 3-1. eventId 는 1부터 증가하는 카운터 (제안)

로그의 `eventId` 는 인덱서가 `chainEventId` 로 그대로 받는 **불투명 문자열**이다
([`args.ts:139`](../../../be/src/indexer/handlers/args.ts) — "불투명 문자열이다").
따라서 해시든 순번이든 인덱서는 상관하지 않는다. 순번을 고르는 이유:

- 사람이 읽을 수 있다. 시연·디버깅에서 `chainEventId=1` 이 `0x9f2c…` 보다 낫다.
- 저장 구조가 `mapping(uint256 => Event)` 하나로 끝난다. 존재 판정이 `id <= _eventCount` 다.
- **0 을 쓰지 않는다.** `uint256` 의 기본값이 0 이라, 0 을 유효한 id 로 쓰면 "없는 이벤트" 와
  "0번 이벤트" 가 구분되지 않는다. DB 의 `BIGSERIAL` 도 1부터다.

### 3-2. 검증은 어디까지 하나 ⚠️ **확인이 필요하다**

완료 기준은 권한(②)만 요구한다. 그런데 **로그는 되돌릴 수 없다** — 잘못된 값으로 한 번
발행되면 인덱서가 그것으로 프로젝션을 만들고, 컨트랙트에는 수정 함수가 없다(ADR-0002).
그래서 "이 값으로 만들어지면 그 이벤트는 영영 쓸모없다" 는 것만 골라 막는 것을 제안한다.

| 검사 | 막지 않으면 | 새 에러 |
|---|---|---|
| `closesAt > block.timestamp` | 태어날 때 이미 마감된 이벤트. 아무도 베팅할 수 없는데 화면에는 뜬다 | `InvalidClosesAt` |
| `optionCount >= 2` | 선택지 0·1개짜리 예측. 인덱서가 `betting_options` 를 그만큼(=0개) 만들고 FE 가 빈 목록을 받는다 | `InvalidOptionCount` |
| `minAmount > 0` | 0 포인트 베팅이 허용된다 | `InvalidBetRange` |
| `maxAmount >= minAmount` | 어떤 금액도 범위를 통과할 수 없다 (`-184` 가 전건 `AMOUNT_OUT_OF_RANGE` 로 거절) | `InvalidBetRange` |

**넣지 않을 것으로 제안하는 검사**

- `metadataHash != 0` — 해시가 틀리면 인덱서가 재계산 대조에서 걸러낸다(`-178`).
  컨트랙트가 한 번 더 볼 이유가 약하다.
- `optionCount` 상한 (예: 10 이하) — **기획 결정이고 어디에도 없다.** uint8 이라 255 가 자연
  상한이고 인덱서도 255 를 상한으로 파싱한다. 없는 정책을 컨트랙트가 발명하지 않는다.

> **질문 1.** 위 4개 검사를 넣는 데 동의하는가? "완료 기준에 없으니 권한만 보고 나머지는
> 백엔드 검증(`-191`)에 맡긴다" 도 성립하는 선택이다. 그 경우 컨트랙트는 관리자를 신뢰한다.

### 3-3. 저장 구조는 `createEvent` 가 쓰는 값만 담는다 (제안)

`-190`(정산·취소)은 `settled` · `cancelled` · `winningOptionIndex` 를, `-184`(베팅)는 풀 집계를
같은 구조체에 더해야 한다. **지금 미리 넣지 않는다** — 쓰지 않는 필드를 예상으로 만드는 것이고
(CLAUDE.md §2-2), Solidity 구조체에 필드를 더하는 것은 재배포뿐이라 마이그레이션 비용도 없다.

```solidity
struct Event {
    bytes32 metadataHash;
    uint64 closesAt;
    uint8 optionCount;
    uint256 minBet;
    uint256 maxBet;
}
mapping(uint256 => Event) private _events;
uint256 private _eventCount;
```

### 3-4. **external 함수를 늘리지 않는다** ⚠️ 제약

`contracts/test/PredictionMarket.ts` 의 `'external 함수는 계획한 10개뿐이다'` 가 **초과도 실패**
시킨다. 그러므로 `getEvent()` · `eventCount()` 같은 조회를 추가하지 않는다.
`public` 상태 변수도 getter 가 생기므로 쓰지 않는다 — 전부 `private` 이다.

조회가 없어도 문제가 없는 이유: 인덱서는 조회를 하지 않고 **로그만** 본다(ADR-0002).
`-184`·`-190` 은 같은 컨트랙트 안에서 `_events` 를 직접 읽는다.

---

## 4. 무엇을 할 것인가 — 파일 단위

### 4-1. `contracts/contracts/PredictionMarket.sol` (수정)

| 무엇 | 내용 |
|---|---|
| 상태 추가 | `struct Event` · `mapping(uint256 => Event) private _events` · `uint256 private _eventCount` |
| 에러 추가 | `InvalidClosesAt` · `InvalidOptionCount` · `InvalidBetRange` (§3-2 결정에 따름) |
| `createEvent` 본문 | `onlyAdmin` 검사 → 입력 검증 → `_eventCount` 증가 → 저장 → `emit EventCreated` → `eventId` 반환 |
| 주석 정리 | 파일 상단 "쓰기 함수 본문은 후속 티켓이 채웁니다" 목록에서 `createEvent → -176` 줄을 **완료로 갱신**. `admin()` 조회의 "아직 검사에 쓰이지 않습니다" 를 사실에 맞게 고친다 |

`_stub()` 은 **남긴다** — `settle`·`cancel`·`placeBetBatch`·`claimFor`·`withdrawFor` 가 아직 쓴다.
`NotImplemented` 에러도 남는다.

**건드리지 않는 것**: 시그니처 · `EventCreated` 선언 · 기존 에러 15종 · constructor · 조회 4종.

### 4-2. `contracts/abi/PredictionMarket.json` (재생성)

에러를 추가하면 **JSON ABI 가 바뀐다.** `pnpm --filter contracts export-abi` 로 다시 뽑는다.
첫 번째 테스트(`abi/… 가 컴파일 산출물과 같다`)가 이것을 잊으면 잡아 준다.

함수·이벤트 표면은 그대로이므로 백엔드의 `ADMIN_FUNCTIONS`·`MARKET_EVENT_FRAGMENTS` 는
**고칠 것이 없다.**

### 4-3. `contracts/test/PredictionMarket.ts` (테스트 추가)

기존 9개 절은 ABI 계약을 지키는 것이라 **그대로 둔다.** 뒤에 `createEvent` 동작 절을 더한다.

| 테스트 | 무엇을 지키나 |
|---|---|
| 관리자가 부르면 `EventCreated` 를 발행한다 | 완료 기준 ③ — 인자 6개 값 전부 대조 |
| 로그의 `optionCount` 가 인자와 같다 | 완료 기준 ③ (인덱서가 이 값으로 행을 만든다) |
| 관리자가 아니면 `NotAdmin` 으로 되돌린다 | 완료 기준 ② (릴레이어·제3자 둘 다) |
| eventId 가 1부터 1씩 는다 | §3-1 |
| 검증 4종이 각각 되돌린다 | §3-2 (동의를 받은 것만) |
| 반환값이 로그의 eventId 와 같다 | `-191` 이 반환값을 대기소 매칭에 쓸 수 있다 |
| **external 함수는 여전히 10개다** | 기존 테스트가 자동으로 지킨다 |

기존 `'쓰기 함수는 NotImplemented 로 되돌린다'` 는 `cancel` 로 확인하므로 계속 통과한다.

---

## 5. 검증

| # | 단계 | 확인 방법 |
|---|---|---|
| 1 | 컴파일 | `pnpm --filter contracts compile` — 경고 0 (특히 `stateMutability` 경고 2018) |
| 2 | ABI 재생성 | `pnpm --filter contracts export-abi` 후 `git diff` 로 **에러 항목만** 늘었는지 확인 |
| 3 | 컨트랙트 테스트 | `pnpm --filter contracts test` — 기존 40여 건 + 신규 전부 통과 |
| 4 | 셀렉터·topic0 불변 | 위 테스트의 2·4번 절이 `0xb1dadca5` · `0xe14b…75a8` 를 확인 |
| 5 | 타입체크 | MR 직전 `pnpm typecheck` **한 번** (`-r` 이라 contracts 포함) |
| 6 | 린트 | MR 직전 `pnpm lint` **한 번** (be · shared 대상. contracts 는 대상이 아니다 — `-173` 결과 §3-4 가 남긴 사실) |

`pnpm test`(백엔드)는 이 변경의 대상이 아니다. 백엔드 파일을 건드리지 않는다.

---

## 6. 하지 않을 것

| 항목 | 왜 | 누가 |
|---|---|---|
| `settle` · `cancel` 본문 | 다른 티켓의 완료 기준이다 | `-190` |
| `placeBetBatch` · `claimFor` · `withdrawFor` 본문 | 〃 | `-184` · `-195` · `-198` |
| 정산·풀 집계 필드를 구조체에 미리 추가 | 예상에 근거한 코드 (§3-3) | `-184` · `-190` |
| 조회 함수 추가 | ABI 계약이 10개로 고정 (§3-4) | — |
| `AdminTxFailure` 에 `NOT_ADMIN` 추가 (백엔드) | `-151` 결과 §4-2 가 `-191` 로 넘겼다. 소비자가 없으면 검증할 수 없다 | `-191` |
| `PointToken` 호출 (예치·배당) | `createEvent` 는 돈을 움직이지 않는다 | `-184` |
| `DemoEmitter.sol` 삭제 | 이 티켓 범위 밖. `-178` 예정으로 기록돼 있다 | `-178` |
| 관리자 API·대기소 메타 저장 | 백엔드 몫 | `-177` · `-191` |

---

## 7. 열린 질문 — **답을 받았다 (2026-09-02)**

1. **§3-2 의 검증 4종을 넣는가?** (`closesAt` 미래 · `optionCount >= 2` · `minAmount > 0` ·
   `maxAmount >= minAmount`) 완료 기준에는 권한만 있다. 넣으면 "잘못 만들어진 이벤트" 가
   체인에 남는 것을 막고, 안 넣으면 컨트랙트가 관리자를 신뢰하고 검증을 `-191` 에 맡긴다.
   → **✅ 넣는다.** 제안대로 4종 전부. 커스텀 에러 3종이 늘고 ABI 를 다시 뽑는다.
2. **eventId 를 1부터 시작하는 순번으로 하는가?** (§3-1) 다른 후보는 해시나 관리자가 넘긴 값이다.
   → **✅ 1부터 증가하는 순번.** `eventId = ++_eventCount`. 0 은 "없는 이벤트" 로 비워 둔다.
