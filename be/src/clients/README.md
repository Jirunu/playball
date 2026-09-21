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
| `ai` | `ai/ai.port.ts` | 읽기 | `http` · `fallback` | 경기 사전 정보 조회 · 질의응답 (AI 서버 `GET /api/pregame` · `POST /qna`) |
| `kbo-relay` | `kbo/kbo-relay.port.ts` | 읽기 | `naver` | KBO 실시간 중계 조회 (네이버 스포츠 비공식 API) |
| `gpu` | `gpu/gpu.port.ts` | **쓰기** | `http` · `mock` | NFT 카드 이미지 생성 요청 (외부 GPU 서버) |
| `pinata` | `pinata/pinata.port.ts` | **쓰기** | `http` · `mock` | NFT 이미지 IPFS 핀·해제 (`docs/pinata_integration.md`) |
| `noti` | 없음 | — | — | 부를 쪽이 생기면 만든다 |

**부를 쪽이 없는 포트는 만들지 않는다.** 규칙 4 를 라이브러리뿐 아니라 포트에도 적용한다.
`NOTI_ADAPTER` env 자리는 이미 있으므로, 필요해지면 배선만 하면 된다.

---

## AI 조회 — `ai`

경기 사전 정보를 만드는 것도 질문에 답하는 것도 AI 서버다. 백엔드는 사전 정보를 받아
`ai_contents` 에 캐시하고(S15P21A503-504) 답변은 옮기기만 한다(S15P21A503-182).
**AI 판단을 재현하지 않는다** — 팀명 정규화도 가드레일도 AI 안에서 끝난다.

### 인터페이스

```ts
interface AiPort {
  fetchPregameBrief(params: { awayTeam: string; homeTeam: string }): Promise<PregameBrief>;
  askQuestion(params: { question: string; sessionId: string }): Promise<AiAnswer>;
}

interface PregameBrief {
  away: PregameTeamBrief;  // AI 응답의 *_a
  home: PregameTeamBrief;  // AI 응답의 *_b
}

interface AiAnswer {
  answer: string;
  isGuardrailTriggered: boolean;  // AI 응답의 guardrail_triggered
}
```

**`sessionId` 는 호출자가 사용자 번호를 붙여서 넘긴다** (`"42:abc123"`). AI 의 세션 저장소는
키 문자열만 보고 맥락을 꺼내 주며 누구 것인지 따지지 않아서, 프론트가 준 값을 그대로 넘기면
남의 키를 찍어 그 사람의 대화 맥락을 볼 수 있다. AI 입장에서는 여전히 불투명한 키 하나다.

**`game_id` 를 보내지 않는다.** AI 가 요청 모델에 선언만 해 두고 `answer_question` 이 읽지
않는다 (`docs/ai_api_contract.md` §4-2).

- **`a`/`b` 를 원정/홈으로 바꾸는 것이 어댑터의 일이다.** 보낼 때 `awayTeam → team_a` 로
  맞추고 받을 때 되돌린다. 호출자가 a/b 가 누구였는지 다시 따지지 않는다.
- **값은 AI 가 준 문자열 그대로다.** 순위·승률을 숫자로 파싱하지 않는다 — 화면에 그대로
  나갈 값이라 BE 가 뜻을 재해석할 이유가 없다.
- **응답을 zod 로 검증한다.** 사전 정보는 경기당 한 번만 저장되므로, 형식이 어긋난 채로
  통과하면 그 상태가 그대로 굳는다.

### 실패

`AiError` 하나로 던진다. **`failure` 분류가 없다** — 연결 실패든 404 든 5xx 든 부르는 쪽의
대응이 같다.

| 부르는 곳 | `AiError` 를 받으면 |
|---|---|
| 사전 정보 수집 잡 (`-504`) | 저장하지 않고 다음 실행에 재시도 |
| 질의응답 API (`-182`) | 502 `AI_UNAVAILABLE` — 재시도 가능함을 화면에 알린다 |

상태 코드는 `message` 에 실어 로그로 구분한다. `-504` 가 *"챗봇이 분류를 더할 자리"* 로
예고해 두었으나, **`-182` 가 와서 보니 더할 것이 없었다** — 계약(`docs/ai_api_contract.md`
§2-2)이 챗봇의 실패를 502 하나로 확정했기 때문이다.

### 어댑터 선택

`AI_ADAPTER=http` 면 `AI_BASE_URL` 이 필수다(env 검증이 강제). `fallback` 은 AI 서버 없이
백엔드가 뜨고 e2e 가 돌게 하는 고정 응답이며 **던지지 않는다** — `mock` 체인 어댑터들과 같은
판단이다.

**타임아웃이 둘이다.** 사전 정보는 `AI_PREGAME_TIMEOUT_MS`(기본 140초), 질의응답은
`AI_TIMEOUT_MS`(기본 15초)다. 한쪽은 백그라운드 잡이 기다리고 한쪽은 화면이 기다린다.

> ⚠️ **AI 쪽에는 상한이 없다** — `qna_service` 의 OpenAI 클라이언트가 `timeout` 인자를 주지
> 않아 SDK 기본값(600초 + 재시도 2회)으로 돈다. `AI_TIMEOUT_MS` 가 `/qna` 호출 경로의
> **유일한 상한이다.**

---

## KBO 중계 조회 — `kbo-relay`

네이버 스포츠(비공식 공개 API)에서 한 경기의 텍스트 중계를 받아 정규화한다
(S15P21A503-496). 프로토타입 `ai/kbo-web-prototype/lib/kbo/api.ts` 의 이식이다.

### 인터페이스

```ts
interface KboRelayPort {
  // 못 찾으면 null, 네이버가 실패하면 KboRelayError
  fetchSnapshot(params: {
    gameDate: string;  // 'YYYY-MM-DD' (KST 달력 날짜)
    awayTeam: string;
    homeTeam: string;
  }): Promise<RelaySnapshot | null>;
}
```

- **네이버 경기 번호(`gameId`) 해석이 어댑터 안에서 끝난다.** 그 값은 네이버 일정 응답
  안에만 있어 조립할 수 없고, 호출자는 `eventId` 에서 꺼낸 날짜·팀명만 안다.
  일정 조회 → 팀명으로 경기 찾기 → 단건 보강 → 중계 조회 → 정규화가 한 번의 호출이다.
- **단건 보강은 실패해도 진행한다.** 구장·선발투수·날씨만 비고 나머지는 그대로 나간다.
- **경기 전에는 중계가 `null` 로 오는데 그것도 스냅샷을 만든다.** 일정으로 채울 수 있는
  칸은 채우고 중계 유래 필드만 비운다 — 화면이 스코어보드를 그릴 수 있어야 한다.

### 실패 — `null` 과 예외를 가른다

| | 뜻 | 호출자 |
|---|---|---|
| `null` | 네이버 일정에 그 경기가 없다 | 404 `RELAY_NOT_AVAILABLE` |
| `KboRelayError` | 연결 실패·타임아웃·5xx·응답 형식 변경 | 502 `RELAY_UPSTREAM_FAILED` |

`AiError` 가 분류를 두지 않은 것과 **반대다** — 그쪽은 모든 실패의 대응이 같았지만
여기는 호출자가 실제로 분기한다.

**응답 검증은 얕게만 한다.** 정규화가 구조적으로 기대는 키(`games[]` · `textRelayData` ·
`currentGameState` · `textRelays`)만 zod 로 보고 잎 필드는 보지 않는다. 개별 통계가 비는
것은 경기 전·이닝 교대 중에 정상이라 그것까지 막으면 멀쩡한 경기에 502 가 나간다.
반대로 검증이 아예 없으면 키가 통째로 바뀌었을 때 **빈 스코어보드가 200 으로 조용히
나가고 로그도 안 남는다.**

### 캐시 — 3초 TTL + 동시 요청 합치기

**BE 최초의 캐시다.** 캐시 라이브러리를 들이지 않았다 — 대상이 URL 경로 3종, TTL 3초 고정,
무효화 정책 없음이라 라이브러리가 주는 것이 쓰이지 않는다.

프론트 폴링 주기(3초)와 같은 값이라 **네이버로 나가는 요청은 시청자 수와 무관하게** 경로당
3초에 한 번이다. 늘어나는 축은 시청자가 아니라 동시 진행 경기 수다.

- 🔴 **실패는 캐시하지 않는다.** 담으면 순간 타임아웃 하나가 3초 동안 전 사용자의 502 가
  된다 (`rpc-chain.adapter.ts` 의 `deployedChecks` 가 밟은 함정, S15P21A503-452).
- 🔴 **넣을 때 만료된 항목을 함께 지운다.** 키가 URL 이라 날짜·`gameId` 가 바뀔 때마다
  새 키가 생긴다. 프로토타입은 몇 분 돌고 꺼지는 데모라 드러나지 않던 누수다.
- **인스턴스별로 따로 캐시된다.** 스케일아웃하면 네이버 호출이 인스턴스 수만큼 늘어난다.
  지금은 컨테이너가 하나라 공유 캐시(Redis)를 두지 않았다.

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

`CHAIN_ADAPTER=rpc` 면 `CHAIN_MARKET_ADDRESS`, `CHAIN_POINT_TOKEN_ADDRESS`, `CHAIN_PLAYER_CARD_ADDRESS`(S15P21A503-761 이 필수로 만들고 -756 이 감시 주소로 쓰며 -757 이 그 주소의 `CardMinted` 를 읽는다),
`CHAIN_ADMIN_PRIVATE_KEY`, `CHAIN_RELAYER_PRIVATE_KEY` 가 필수다(env 검증이 강제).
`mock` 이면 전부 없어도 뜨므로, 커밋되는 `.env.test` 에 비밀값을 넣지 않아도 된다.

> ⚠️ 목 어댑터는 **호출 기록기**다. `eventId` 를 배정하거나 이벤트를 방출하지 않는다.
> 인덱서용 이벤트 픽스처는 `packages/test-vectors` 에 공용으로 정의되어 있다.
