# S15P21A503-317 — 현재 풀 기준 팀별 예상 배당률 API 연동 (결과)

| 항목 | 값 |
|---|---|
| 티켓 | [S15P21A503-317](https://ssafy.atlassian.net/browse/S15P21A503-317) |
| 제목 | [BE] 현재 풀 기준 팀별 예상 배당률 API 연동 |
| 브랜치 | `feature/S15P21A503-317-preview-odds-api` (`develop` @ `405a63c` 기준) |
| 계획서 | [317번 계획](../../plan/backend/S15P21A503-317-preview-odds-api.md) |
| 결과 | 배당률의 정본을 **서버 상수에서 컨트랙트로 옮겼다.** 상세는 온체인 조회값으로 바뀌었고 목록에는 배당률이 새로 생겼다. |

---

## 0. 이 문서에 계속 나오는 말

| 말 | 뜻 |
|---|---|
| **풀(pool)** | 참가자들이 낸 금액의 합. 전체 풀과 선택지(팀)별 풀이 따로 있다 |
| **순풀(netPool)** | 전체 풀에서 수수료를 뺀 몫. 적중한 팀의 참가자들이 나눠 받는 돈 |
| **배당률** | `순풀 ÷ 그 팀의 풀`. **원금을 포함한 배율**이다 (1.425배 = 원금의 1.425배를 받는다) |
| **`oddsBp`** | 배당률을 기준점(basis point) 정수 문자열로 담은 값. `10000` 이 1.00배다 |
| **센티널** | 정상값과 절대 겹치지 않는 약속된 값. 여기서는 `"0"` 이며 *"산정할 배당이 없다"* 를 뜻한다 |
| **`blockTag`** | 어느 블록 시점의 체인 상태를 읽을지 지정하는 값 |
| **온체인 `eventId`** | 컨트랙트가 아는 이벤트 번호. **DB 기본키(`id`)와 다른 값이다** |

---

## 1. 구조 — 무엇이 어디로 바뀌었나

### 1-1. 바뀐 것은 "배당률을 누가 계산하는가" 하나다

```text
[이전]
DB 확정 베팅 합계 ──> 서버가 × 95 / 100 ──> 순풀 ──> 배당률
                      ↑ 수수료율이 서버 상수로 있었다

[이후]
컨트랙트가 센 풀 ──> 컨트랙트가 수수료 차감 ──> previewOdds 가 순풀·선택지 풀 반환
                                                       │
                                        서버는 나눗셈만 한다 ──> 배당률
```

서버 코드에서 사라진 것이 이 변경의 핵심이다.

```ts
// 삭제됨 — betting-events.service.ts
const NET_POOL_NUMERATOR = 95n;
const NET_POOL_DENOMINATOR = 100n;
function deriveOddsBp(pool: bigint, netPool: bigint): string { ... }
```

같은 사실(수수료율)에 정본이 둘이면 언젠가 갈라지고, 갈라지는 순간 **화면에 뜬 배당과 지갑에
들어오는 금액이 달라진다.** 이제 서버는 수수료율을 알지 못한다.

### 1-2. 계층별 책임

```text
GET /api/v1/betting-events          GET /api/v1/betting-events/:id
              │                                    │
              └──────────  BettingEventsService  ──┘
                                   │
                       fetchOdds() — 블록 하나로 묶어 조회
                                   │
                              ChainPort (포트)
                          ┌────────┴────────┐
                 RpcChainAdapter        MockChainAdapter
                 (eth_call)             (테스트가 답을 심는다)
```

| 파일 | 이번에 맡은 일 |
|---|---|
| `chain.port.ts` | `previewOdds` 선언과 `PreviewOdds` 타입 |
| `adapters/rpc-chain.adapter.ts` | 실제 `eth_call` |
| `adapters/mock-chain.adapter.ts` | 심어 둔 값만 답한다. 기본은 산정 불가 |
| `betting-events.service.ts` | 온체인 아닌 행 거르기 · 한 블록으로 묶기 · 나눗셈 · 실패 처리 |
| `dto/*.response.dto.ts` | 응답 필드와 Swagger 설명 |
| `betting-events.module.ts` | `ChainModule` 배선 |

### 1-3. 응답에 생긴 필드

| 응답 | 필드 | 뜻 |
|---|---|---|
| 목록 `items[].options[]` | `oddsBp` | **새로 생겼다.** 상세의 같은 이름 필드와 뜻·계산이 같다 |
| 목록 (페이지 단위) | `oddsBlockNumber` | 이 페이지의 배당률을 읽은 블록. `null` 이면 못 물어봤다 |
| 상세 (최상위) | `oddsBlockNumber` | 같은 뜻 |
| 상세 `options[].oddsBp` | — | 필드는 그대로, **값의 출처만** DB → 온체인으로 바뀌었다 |

목록과 상세는 같은 서비스 메서드를 쓰므로, **관리자 목록(`/admin/betting-events`)에도 같은
필드가 함께 생겼다.** 두 경로를 갈라 놓지 않는 것이 기존 설계다.

### 1-4. "값이 없다" 와 "모른다" 를 가르는 방법

배당률이 비는 경우는 성격이 다른 둘이다. 화면에는 둘 다 `—` 로 뜨지만 **응답에서는 구분된다.**

| 상황 | `oddsBp` | `oddsBlockNumber` |
|---|---|---|
| 정상 | `"14250"` 등 | `"1042"` |
| 산정 불가 (아래 다섯 중 하나) | `"0"` | `"1042"` |
| 체인에 못 물어봄 (노드 장애) | `"0"` | **`null`** |

산정 불가 다섯은 컨트랙트가 정한다 — ① 아무도 안 걺 ② 순풀 0 ③ 취소된 이벤트 ④ 정산 후
패배 선택지 ⑤ 온체인에 없는 이벤트. **컨트랙트가 다섯을 같은 값으로 답하므로 서버도 사유를
추정하지 않는다.**

---

## 2. 작업한 코드 — 조회 창구

### 2-1. `ChainPort` — `blockTag` 를 기본값 없이 받는다

```ts
export interface PreviewOdds {
  available: boolean;
  netPool: bigint;    // 배당률의 분자
  optionPool: bigint; // 배당률의 분모
}

previewOdds(
  marketAddress: string,
  eventId: bigint,
  optionIndex: number,
  blockTag: bigint,
): Promise<PreviewOdds>;
```

배당률 하나를 화면에 띄우려면 **선택지마다 한 번씩** 호출해야 한다. 호출 사이에 베팅이
체결되면 이런 일이 생긴다.

```text
두산 조회:  순풀 28,500  (베팅 전)
 LG  조회:  순풀 38,000  (베팅 후)
→ 전체 풀이 30,000이면서 동시에 40,000인, 존재한 적 없는 판
```

기본값을 두면 호출자가 빠뜨려도 **아무 신호가 없다.** 그래서 인자로 강제했다.

마켓 주소를 인자로 받는 것은 기존 `isNonceUsed` 와 같은 모양이다. 이 포트는 특정 컨트랙트에
묶이지 않은 조회 계층이고, 어댑터가 마켓 주소를 알 이유가 없다.

### 2-2. `RpcChainAdapter` — 최소 ABI 하나

```ts
const PREVIEW_ODDS_ABI = [
  'function previewOdds(uint256 eventId, uint8 optionIndex) external view returns (bool available, uint256 netPool, uint256 optionPool)',
] as const;
```

기존 `NONCE_VIEW_ABI` 옆에 뒀다. 이벤트 로그 디코딩용 조각(`WATCHED_EVENTS`)과 섞지 않는다 —
저쪽은 `Interface`, 이쪽은 `eth_call` 용이라 쓰임이 다르다.

⚠️ **반환 이름과 순서가 계약이다.** `netPool` 과 `optionPool` 이 뒤바뀌어도 컴파일도 목 테스트도
통과하고, 화면에는 그럴듯한 숫자가 뜬다.

```text
정상:   28,500 / 20,000 = 1.42배
뒤집힘: 20,000 / 28,500 = 0.70배   ← 에러 없음, 조용히 틀림
```

이것을 잡는 것은 §4-3의 실체인 테스트뿐이다.

### 2-3. `MockChainAdapter` — 수수료 산식을 재현하지 않는다

```ts
setPreviewOdds(eventId: bigint, optionIndex: number, result: PreviewOdds): void
```

돌려줄 세 값을 **그대로** 받는다. 목이 자기 산식을 가지면 컨트랙트가 바뀌어도 목 위의 테스트는
계속 통과한다. 심어 두지 않은 조합은 산정 불가로 답한다 — 온체인 풀이 없는 환경에서 그럴듯한
값을 지어내면 로컬 화면에 **가짜 배당**이 뜬다.

`blockTag` 인자는 아예 받지 않는다. 목은 블록별 과거 상태를 보관하지 않아 답이 같고, 쓰지 않는
인자를 선언하면 *"블록을 지켰다"* 는 인상만 남는다. 같은 블록을 썼는지는 서비스 스펙이 호출
인자를 직접 검사한다.

---

## 3. 작업한 코드 — 서비스

### 3-1. `fetchOdds()` — 이 티켓의 실제 일감

나눗셈은 한 줄이다. 어려운 것은 그 옆의 셋이다.

```ts
const blockNumber = await this.chain.getLatestBlockNumber();   // ① 응답당 한 번

const entries = await Promise.all(
  rows.flatMap((row) =>
    DECIMAL.test(row.chainEventId)                             // ② 온체인 행만
      ? row.options.map(async (option) => {
          const preview = await this.chain.previewOdds(
            this.marketAddress,
            BigInt(row.chainEventId),                          //   DB id 가 아니다
            option.optionIndex,
            blockNumber,                                       //   모두 같은 블록
          );
          return [oddsKey(row.id, option.optionIndex), toOddsBp(preview)] as const;
        })
      : [],
  ),
);
```

**① 한 블록으로 묶는다.** 목록은 한 페이지 최대 100건 × 선택지지만 블록 조회는 1회다.

**② 온체인 번호가 아닌 행은 묻지 않는다.** DB에는 두 종류가 섞여 있다.

| | `chainEventId` | 정체 |
|---|---|---|
| 진짜 | `"7"` | 인덱서가 `EventCreated` 로그에서 채운 값 |
| 시드 | `"seed-1"` | 개발용으로 DB에만 넣은 행 |

`BigInt("seed-1")` 은 던진다. 그대로 두면 목록 조회가 500이 된다. 정산·취소 경로가 쓰던
`DECIMAL` 검사를 그대로 쓰되, **거기서는 에러로 답하고 여기서는 "배당 없음" 으로 답한다.**
조회 실패가 아니라 물어볼 대상이 아니므로 `blockNumber` 는 그대로 남는다.

**③ 한 건이라도 실패하면 전부 버린다.**

```ts
} catch (cause) {
  this.logger.warn(`배당률 조회 실패 — 배당 없이 응답한다: ${String(cause)}`, ...);
  return ODDS_UNREACHABLE;   // blockNumber: null
}
```

일부만 살리면 그 칸의 센티널이 *"배당이 없다"* 인지 *"못 물어봤다"* 인지 구분되지 않는다.
묶음 단위로 블록 번호를 비워 두 사실을 갈라 놓는다.

**요청 전체를 실패시키지 않는 이유**는 목록·상세가 **비로그인도 여는 대문 화면**이기 때문이다.
제목·마감·풀은 DB에 멀쩡히 있는데 배당 한 칸 때문에 화면 전체를 죽이는 것은 과하다.
(계획서 Q1에서 결정)

### 3-2. `toOddsBp()` — 수수료가 아니라 나눗셈만

```ts
function toOddsBp(preview: PreviewOdds): string {
  if (!preview.available) return ODDS_UNAVAILABLE;
  return ((preview.netPool * BASIS_POINT_SCALE) / preview.optionPool).toString();
}
```

곱셈을 먼저 하고 나눗셈은 마지막 한 번만 한다. 비율을 먼저 내리면 대부분의 배분에서 0이 된다.
`available` 이 `false` 면 함께 온 숫자를 **쓰지 않는다** — 컨트랙트가 그 자리에 의미 없는 값을
싣기로 했기 때문이다.

### 3-3. `pool` 은 여전히 DB 값이다

상세 응답의 `pool` · `poolShareBp` · `totalPool` 은 그대로 DB 집계(확정 베팅만)다.
`previewOdds` 가 **전체 풀을 돌려주지 않아** `poolShareBp` 를 만들 수 없다.

⚠️ 그래서 한 응답 안에 **출처가 다른 두 값**이 있다. 인덱서가 밀린 구간에서는 잠시 어긋날 수
있고, 이 사실을 `oddsBp` 의 Swagger 설명에 적었다.

---

## 4. 작업한 코드 — 검증 장치

### 4-1. 정답표를 한 곳에 둔다 — `preview.json`

이 저장소에는 컨트랙트와 서버가 **같은 파일을 보고 채점하는** 구조가 이미 있었다. 서버 스펙이
읽던 파일을 바꿨다.

| | 서버가 푸는 문제 | 읽는 정답표 |
|---|---|---|
| 이전 | "순풀이 얼마인가" | `payout/settlement.json` |
| 이후 | "이 세 숫자로 배당률이 얼마인가" | `payout/preview.json` |

각 반이 자기 답안지를 만들면 **둘 다 만점인데 답이 다른** 상태가 되고 아무도 모른다.
특히 스냅샷 B가 그 자리를 지킨다.

```text
전체 풀 10,001
컨트랙트:     10,001 − floor(10,001 × 95/100) = 수수료 501 → 순풀 9,500
"5%만 빼면":  floor(10,001 × 5/100)           = 수수료 500 → 순풀 9,501
```

누가 수수료 계산을 서버로 되돌리면 이 스냅샷에서 깨진다.

### 4-2. 목이 볼 수 있는 것

`betting-events.service.spec.ts` 가 확인하는 것:

| 확인 | 어떻게 |
|---|---|
| 벡터 스냅샷 4개의 `expectedOddsBp` 일치 | 세 반환값을 심고 응답과 대조 |
| 종결 상태(취소·정산 후 패배)의 센티널 | `terminalStates` 벡터 |
| 산정 불가일 때 숫자를 쓰지 않음 | `available:false` 인데 숫자를 실어 심어도 센티널 |
| 모든 선택지가 같은 `blockTag` · 블록 조회 1회 | 호출 인자 기록을 직접 단언 |
| 체결 후 갱신 (서버 캐시 없음) | 반환값을 바꿔 재조회 |
| RPC 실패 → `blockNumber: null` + 나머지 정상 | 조회를 던지게 함 |
| 온체인 아닌 행 → 조회 안 함, 블록은 유지 | `chainEventId: 'seed-1'` |
| 목록에 `oddsBp` · `oddsBlockNumber` | 두 선택지 값 대조 |

### 4-3. 목이 절대 볼 수 없는 것 — 실체인

목은 우리가 정한 순서대로 답하므로 **반환 순서가 뒤바뀌어도 통과한다.**
`rpc-chain.integration-spec.ts` 의 기존 실체인 배치 블록에 조회 테스트를 붙였다. 그 블록은 이미
실제 컨트랙트에 이벤트를 만들고 베팅 2건을 제출하며, 한 건은 잔액 부족으로 **거절**된다.

```text
User A  300 → 선택지 0   통과
User B  700 → 선택지 1   거절 (INSUFFICIENT_BALANCE)

previewOdds(eventId, 0) === { available: true, netPool: 285n, optionPool: 300n }
previewOdds(eventId, 1) === { available: false, netPool: 0n, optionPool: 0n }
```

이 한 줄이 세 가지를 동시에 증명한다.

1. **필드 순서** — `optionPool` 자리에 300이 온다. 뒤바뀌면 285가 와서 실패한다
2. **거절 금액이 풀에 없다** — 섞였다면 순풀이 `floor(1000 × 0.95) = 950` 이 된다
3. **함수 이름·인자 순서·`blockTag`** 를 실제 노드가 받아들인다

없는 선택지와 없는 이벤트가 **되돌리지 않고** 산정 불가로 답하는 것도 함께 본다.

⚠️ 이 블록은 `CHAIN_E2E_*` 환경변수가 없으면 통째로 건너뛴다. 체인을 안 띄운 팀원의
테스트를 깨지 않기 위한 기존 관례다.

---

## 5. 검증 결과

Node v22.23.2(fnm), 저장소 pnpm, 실 테스트 DB(`db-test`, 5443)에서 수행했다.

| 명령 | 결과 |
|---|---|
| `pnpm test` (shared → contracts → be 단위 → be e2e) | **전부 통과.** e2e 28 suite / 488 통과, 29 skip(opt-in), 6 todo |
| `pnpm lint` | 1회 실행, 통과 |
| `pnpm typecheck` | 1회 실행, 워크스페이스 전체 통과 |
| `pnpm depcruise` | 위반 없음 (234 모듈 / 935 의존) — `modules → clients/chain` 이 규칙에 맞음 |

`betting-events.service.spec.ts` 는 벡터 4스냅샷 + 종결 2케이스가 `it.each` 로 늘어난다.

### 5-1. 실체인 조회 검증 — 실제로 돌렸다

기본 `pnpm test` 는 `CHAIN_E2E_*` 가 없어 이 블록을 건너뛴다. 로컬 체인을 띄우고 **`previewOdds`
가 포함된 컨트랙트를 새로 배포한 뒤** 별도로 실행했다.

```bash
pnpm chain:node
```
```bash
pnpm chain:deploy:local
```

배포 스크립트가 커밋된 ABI와 배포 코드의 일치를 확인한다 —
*"조회 함수 응답 확인 — 커밋된 ABI 와 배포 코드가 일치합니다."*

```text
PointToken        0x5FbDB2315678afecb367f032d93F642f64180aa3
PredictionMarket  0xe7f1725E7734CE288F8367e1Bb143E90bb3F0512
```

| 실행 | 결과 |
|---|---|
| `jest --config ./test/jest-e2e.json test/rpc-chain` | 15/15 통과 (실체인 블록 포함) |
| 같은 명령 `-t "previewOdds"` | 1 통과 / 14 skip — **새 조회 테스트가 실제로 돌았음을 확인** |

즉 §4-3이 노리는 **반환 필드 순서 · 함수 이름 · `blockTag` 수용 · 거절 금액 배제**가 실제 배포된
컨트랙트에 대해 확인됐다. 개인키는 `pnpm chain:node` 출력에서 실행 시에만 읽어 넘겼고 저장소에
남기지 않았다.

> ⚠️ 로컬 체인을 재시작하면 인덱서 커서에 옛 블록 번호가 남아 조용히 멈춘다. 재배포 후
> `be/.env` 의 `CHAIN_MARKET_ADDRESS` · `CHAIN_POINT_TOKEN_ADDRESS` 갱신과 커서 정리가 함께
> 필요하다.

`contracts/deployments/31337.json` 은 이 검증을 위한 재배포로 갱신됐다. **로컬 배포 기록이라
이 티켓의 변경으로 보지 않으며 커밋하지 않는다.**

### 5-2. 수동 확인 — 실제 제품 흐름으로 화면까지

로컬 체인 · 백엔드 · 프론트를 모두 띄우고 **실제 API 만 써서** 처음부터 끝까지 태웠다.

```text
관리자 이벤트 생성 API → 인덱서 EventCreated → DB 이벤트 행
  → 베팅 서명 재료 발급 → EIP-712 서명 → 베팅 접수 API
  → 릴레이어 배치 제출 → 인덱서 BetPlaced 확정
  → 배당률 조회
```

`GET /api/v1/betting-events/10` 응답과 상세 화면이 일치했다.

| 선택지 | `pool` (DB 확정분) | `poolShareBp` | `oddsBp` (온체인) | 화면 |
|---|---:|---:|---:|---|
| 두산 베어스 | 20,000 | 6666 | `"14250"` | 1.42배 · 66.66% · 20,000 포인트 |
| LG 트윈스 | 10,000 | 3333 | `"28500"` | 2.85배 · 33.33% · 10,000 포인트 |

`totalPool` 30,000 · `oddsBlockNumber` `"100"`. 목록 응답도 같은 값과 같은 블록을 실었다.

**서로 다른 경로로 온 두 숫자가 맞아떨어진 것**이 이 확인의 핵심이다 — 왼쪽 두 열은 DB 집계이고
`oddsBp` 는 컨트랙트가 돌려준 순풀 28,500 을 나눈 값이다.

### 5-3. 확인 중 드러난 화면 문제

같은 화면에서 **DB 베팅 행이 없고 온체인 풀만 있는 이벤트**를 열면 이렇게 나온다.

```text
아직 참여가 없습니다. 첫 참여가 들어오면 풀 비율과 배당률이 표시됩니다.

  두산 베어스   1.42배   — · 0 포인트
  LG 트윈스     2.85배   — · 0 포인트
```

*"배당률이 표시됩니다"* 라고 쓰면서 이미 배당률을 보여준다. `EventOddsPanel` 이 빈 상태를
`totalPool`(DB)로 판정하는데 배당률은 체인에서 오기 때문이다. **이 티켓이 만든 이음새다** —
이전에는 두 값의 출처가 같아서 어긋날 수 없었다.

정상 운영에서는 인덱서가 밀린 짧은 구간에서만 나타난다. 화면 문구를 고치는 것은 FE 범위다.

---

## 6. 남은 위험과 하지 않은 것

### 6-1. 남은 위험

| 위험 | 내용 |
|---|---|
| **목록 조회 비용** | 한 페이지 최대 100건 × 선택지 = `eth_call` 200회. ethers `JsonRpcProvider` 가 JSON-RPC 요청을 자동 배치해 왕복은 접히지만, **캐시는 두지 않았다.** 노드 부하가 문제가 되면 그때 캐시를 논의한다 — 미리 넣으면 "언제 무효화하나" 라는 새 문제가 생긴다 |
| **mock 모드에서 배당률이 안 뜬다** | 로컬 기본값(`CHAIN_ADAPTER=mock`)에서는 온체인 풀이 없어 모든 `oddsBp` 가 `"0"` 이다. 시드 데이터는 `chainEventId="seed-N"` 이라 조회 대상도 아니다. **배당률을 보려면 로컬 체인을 띄우고 `CHAIN_ADAPTER=rpc` 로 돌려야 한다.** (계획서 Q2에서 수용 결정) |
| **두 출처의 잠시 어긋남** | `pool`(DB 확정분)과 `oddsBp`(온체인)가 인덱서 지연 구간에서 다를 수 있다. `oddsBlockNumber` 가 뒤쪽의 시점이다 |
| **화면 빈 상태 문구와 배당률이 어긋난다** | `EventOddsPanel` 이 빈 상태를 `totalPool`(DB)로 판정해, 위 구간에서 *"아직 참여가 없습니다"* 와 실제 배당률이 같이 뜬다(§5-3에서 재현). **FE 후속 티켓이 필요하다** |
| **목록 `oddsBp` 의 소비자가 아직 없다** | 목록 카드(`BettingEventCard`)는 라벨만 그린다. 상세 표시는 -321 이 했지만 목록용 FE 티켓은 없다 |
| **관리자 목록도 조회 비용을 낸다** | 공개 목록과 같은 서비스 메서드를 쓰므로 관리자 목록에도 배당률이 붙는다. 갈라 놓지 않은 것이 기존 설계다 |
| **RPC 실패가 화면에서는 구분되지 않는다** | 응답에는 `oddsBlockNumber: null` 로 남지만, 프론트가 그 값을 읽어 다르게 표시하지는 않는다. 현재는 둘 다 `—` 다 |

### 6-2. 하지 않은 것

- **`netPool` · `optionPool` 원자료 노출.** 개인 예상 수령액을 화면이 계산할지 서버가 낼지가
  미결이라 지금 넣지 않았다. 판단 근거는 [계획서 §5-1](../../plan/backend/S15P21A503-317-preview-odds-api.md)에
  남겼다 — 응답 필드 추가는 비파괴적이라 결정된 뒤 붙여도 늦지 않다.
- **개인 예상 수령액 · 신규 베팅 견적.** 후자는 [S15P21A503-319](https://ssafy.atlassian.net/browse/S15P21A503-319).
- **프론트엔드 변경.** `fe/src/features/betting-events/lib/odds.ts` 의 `formatOdds` 가 센티널
  `"0"` 을 이미 `unavailable` 로 분기하므로 FE 코드는 손대지 않았다. `oddsBlockNumber` 는
  프론트가 무시해도 되는 추가 필드다.
- **컨트랙트 코드 변경.** 조회 함수는 316번이 이미 넣었다. 검증을 위해 로컬 체인에 재배포만
  했고(§5-1), 그 산출물은 커밋하지 않는다.

### 6-3. 곁가지로 고친 것

`betting-event-detail.response.dto.ts` 의 `totalPool` 설명이 *"접수(`QUEUED`) 베팅을 포함하므로"*
라고 적혀 있었으나 코드(`POOLED_BET_STATUSES = [CONFIRMED]`)는 확정만 센다. 바로 옆 문단
(`oddsBp`)을 고치는 김에 **함께 바로잡았다.** (계획서 Q3에서 결정)

`packages/test-vectors/README.md` 의 *"현재 이 파일의 소비자는 컨트랙트 테스트이며 백엔드
연동은 후속 작업이다"* 도 이번에 사실이 아니게 되어 갱신했다.

---

## 7. 남은 절차

MR 생성과 머지는 아직 하지 않았다. Jira 티켓은 `진행 중` 이며, 머지 후 `완료` 로 옮긴다.

### 7-1. 후속으로 필요한 것

| 항목 | 이유 |
|---|---|
| FE — 목록 카드에 배당률 표시 | 이 응답이 내려주는 `options[].oddsBp` 를 쓰는 화면이 없다 |
| FE — 빈 상태 문구 판정 | §5-3 의 모순. 빈 상태를 `totalPool` 로만 판정하지 않도록 |
| 개인 예상 수령액 | 화면이 계산할지 서버가 낼지 미정. 서버가 낸다면 `netPool`·`optionPool` 노출이 필요하다(§5-1 계획서 참조) |
