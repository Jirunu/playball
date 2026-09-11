# clients

외부 경계의 포트 + 어댑터.

포트 인터페이스만 공개하고 어댑터 구현체는 **DI 토큰으로만 주입**한다.
`modules/`, `relayer/`, `indexer/` 에서 `clients/*/adapters/` 를 직접 import 하는 것은 금지다.
정규화는 어댑터 안에서 끝낸다 — 나가는 값은 `uint256` → 10진수 string, `bytes32` → 0x hex,
들어오는 값은 `Date` → unix seconds 처럼 **양방향 모두** 어댑터가 맞춘다.

| 포트 | 파일 | 방향 | 어댑터 | 설명 |
|---|---|---|---|---|
| `chain` | `chain/chain.port.ts` | 읽기 | `mock` · `rpc` | 블록 헤더, 로그 조회, 논스 사용 여부 |
| `admin-tx` | `chain/admin-tx.port.ts` | **쓰기** | `mock` · `rpc` | 관리자 단건 트랜잭션 (이벤트 생성, 정산, 취소) |
| `relayer-tx` | `chain/relayer-tx.port.ts` | **쓰기** | `mock` · `rpc` | 사용자 배치 베팅 대리 전송 및 영수증 조회 |
| `finality` | `chain/finality.port.ts` | 읽기 | `mock` · `rpc` | 관측한 블록의 최종 확정 판정 (확인 수 + 해시 대조) |
| `ai` | `ai/ai.port.ts` | 읽기 | `http` · `fallback` | 경기 사전 정보 조회 (AI 서버 `GET /api/pregame`) |
| `noti` | 없음 | — | — | 부를 쪽이 생기면 만든다 |

**부를 쪽이 없는 포트는 만들지 않는다.** 규칙 4 를 라이브러리뿐 아니라 포트에도 적용한다.
`NOTI_ADAPTER` env 자리는 이미 있으므로, 필요해지면 배선만 하면 된다.

---

## AI 조회 — `ai`

경기 사전 정보를 만드는 것은 AI 서버다. 백엔드는 그것을 받아 `ai_contents` 에 캐시한다
(S15P21A503-504). **AI 판단을 재현하지 않는다** — 팀명 정규화도 가드레일도 AI 안에서 끝난다.

### 인터페이스

```ts
interface AiPort {
  fetchPregameBrief(params: { awayTeam: string; homeTeam: string }): Promise<PregameBrief>;
}

interface PregameBrief {
  away: PregameTeamBrief;  // AI 응답의 *_a
  home: PregameTeamBrief;  // AI 응답의 *_b
}
```

- **`a`/`b` 를 원정/홈으로 바꾸는 것이 어댑터의 일이다.** 보낼 때 `awayTeam → team_a` 로
  맞추고 받을 때 되돌린다. 호출자가 a/b 가 누구였는지 다시 따지지 않는다.
- **값은 AI 가 준 문자열 그대로다.** 순위·승률을 숫자로 파싱하지 않는다 — 화면에 그대로
  나갈 값이라 BE 가 뜻을 재해석할 이유가 없다.
- **응답을 zod 로 검증한다.** 사전 정보는 경기당 한 번만 저장되므로, 형식이 어긋난 채로
  통과하면 그 상태가 그대로 굳는다.

### 실패

`AiError` 하나로 던진다. **`failure` 분류가 없다** — 부르는 곳이 수집 잡 하나뿐이고 연결
실패든 404 든 5xx 든 대응이 같다(저장하지 않고 다음 실행에 재시도). 상태 코드는 `message`
에 실어 로그로 구분한다. 실패를 HTTP 응답으로 바꿔야 하는 챗봇(S15P21A503-182)이 분류가
필요해지는 자리다.

### 어댑터 선택

`AI_ADAPTER=http` 면 `AI_BASE_URL` 이 필수다(env 검증이 강제). `fallback` 은 AI 서버 없이
백엔드가 뜨고 e2e 가 돌게 하는 고정 응답이며 **던지지 않는다** — `mock` 체인 어댑터들과 같은
판단이다. 타임아웃은 `AI_PREGAME_TIMEOUT_MS`(기본 60초)로 챗봇용 `AI_TIMEOUT_MS`(3초)와
따로 잡는다.

---

## 체인 쓰기 경로 1 — `admin-tx`

관리자가 `createEvent` · `settle` · `cancel` 을 **릴레이 배치를 거치지 않고** 직접 보내는 통로다.
배치 릴레이어는 사용자 서명을 모으느라 지연이 설계에 포함돼 있고, 관리자 조작은 건수가 하나이며
즉시성이 필요하다.

`chain` 포트와 한 인터페이스로 합치지 않았다. 인덱서는 `chain.port.ts` 만 알아야 하고,
쓰기 메서드를 보게 되는 순간 그 전제가 깨진다. 폴더는 공유한다 — 같은 컨트랙트를 향하므로
주소 · chainId · ABI 배선을 나누면 두 벌이 된다.

### ADR-0002 위반이 아니다

[ADR-0002](../../../docs/adr/0002-indexer-single-writer.md)와 아키텍처 규칙 2의 대상은
**온체인 유래 데이터를 DB에 쓰는 일**이다. 이 포트는 **DB를 한 줄도 건드리지 않는다** —
체인에 보내고 `txHash` 를 돌려주는 것이 전부고, 상태 전이는 여전히 인덱서가 로그를 보고 한다.
쓰기 경로는 릴레이어 배치 전송과 관리자 직접 전송 둘로 명확히 분리되어 있다.

### 인터페이스

```ts
interface AdminTxPort {
  createEvent(params: CreateEventParams): Promise<SentTx>;
  settle(eventId: bigint, winningOption: number): Promise<SentTx>;
  cancel(eventId: bigint): Promise<SentTx>;
}

interface CreateEventParams {
  metadataHash: string; // 0x + 64 hex. 공유 패키지(@app/shared)가 계산한 값을 그대로 넘긴다
  closesAt: Date;       // 어댑터가 unix seconds 로 바꾼다
  optionCount: number;
  minAmount: bigint;    // 포인트 토큰은 decimals 0 — 단위 변환 없음
  maxAmount: bigint;
}

interface SentTx {
  chainId: number;
  txHash: string;
  nonce: number;
}
```

호출자가 알아야 할 두 가지:

- **`SentTx` 는 영수증이 아니다.** `wait()` 를 부르지 않으므로 반환 시점에 체결은 미확정이다.
  관리자 API 는 이 값으로 즉시 응답하고, DB 상태 전이는 인덱서가 로그를 본 뒤에 한다.
- **해시를 여기서 만들지 않는다.** `metadataHash` 는 공유 패키지(`@app/shared`)가 계산한다.
  구현이 둘이 되면 인덱서의 재계산 대조가 무의미해진다.

---

## 체인 쓰기 경로 2 — `relayer-tx`

사용자들의 오프체인 EIP-712 서명을 모아 `PredictionMarket.placeBetBatch` 트랜잭션으로 대리 제출하고,
전송된 트랜잭션의 채굴 영수증을 폴링하는 통로다.

### 인터페이스

```ts
interface RelayerTxPort {
  placeBetBatch(requests: PlaceBetParam[]): Promise<SentTx>;
  getTransactionReceipt(txHash: string): Promise<ChainTxReceipt | null>;
}

interface PlaceBetParam {
  eventId: bigint;
  bettor: string;
  optionIndex: number;
  amount: bigint;
  nonce: string;
  deadline: Date;
  signature: string;
}

interface ChainTxReceipt {
  blockNumber: bigint;
  status: number; // 1: 성공, 0: Revert
}
```

- **배치 제출**: 여러 사용자의 베팅 서명을 하나의 트랜잭션으로 묶어 전송함으로써 온체인 가스비를 절감하고 사용자에게 가스비 무료 경험을 제공한다.
- **영수증 폴링**: 트랜잭션 제출 후 채굴 여부를 확인하여, 장기 미채굴 배치의 복구(`recoverStaleSubmittedBatches`) 판단 근거로 삼는다.
- **단일 쓰기 원칙 유지**: 릴레이어 역시 온체인 베팅 원장(`bets`)이나 잔액을 직접 DB에 쓰지 않는다. 실제 베팅 체결 및 실패 반영은 오직 인덱서가 `BetPlaced` / `BetRejected` 로그를 보고 수행한다.

---

## 실패 처리

`AdminTxError` 및 `RelayerTxError` 로 던지고, 종류는 `failure` 필드로 구분한다. ethers 에러는 밖으로 새지 않는다.

| `failure` | 뜻 | 호출자 대응 |
|---|---|---|
| `REVERTED` | 컨트랙트가 되돌렸다. 사유는 `detail` | 요청이 잘못됐다. 재시도해도 같다 |
| `INSUFFICIENT_GAS_FUNDS` | 관리자/릴레이어 계정에 가스가 없다 | 운영 문제. 계정에 충전이 필요하다 |
| `CHAIN_UNREACHABLE` | 노드에 닿지 못했다 | 트랜잭션이 갔는지 알 수 없다. 재시도 전 확인 |
| `NONCE_CONFLICT` | 논스가 충돌했다 | 재시도 가능 |

---

## 어댑터 선택

`CHAIN_ADAPTER` 를 `chain`, `admin-tx`, `relayer-tx` 세 포트가 **공유한다.** 전용 스위치를 두면 "목으로 읽고 실체인에 쓴다"는
말이 안 되는 조합이 설정만으로 만들어진다.

`CHAIN_ADAPTER=rpc` 면 `CHAIN_MARKET_ADDRESS`, `CHAIN_ADMIN_PRIVATE_KEY`, `CHAIN_RELAYER_PRIVATE_KEY` 가 필수다(env 검증이 강제).
`mock` 이면 셋 다 없어도 뜨므로, 커밋되는 `.env.test` 에 비밀값을 넣지 않아도 된다.

> ⚠️ 목 어댑터는 **호출 기록기**다. `eventId` 를 배정하거나 이벤트를 방출하지 않는다.
> 인덱서용 이벤트 픽스처는 `packages/test-vectors` 에 공용으로 정의되어 있다.
