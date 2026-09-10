# [S15P21A503-442] 체인 실패 분류에 UNKNOWN 도입 — 결과 문서

| 항목 | 내용 |
|---|---|
| **티켓** | [S15P21A503-442](https://ssafy.atlassian.net/browse/S15P21A503-442) — `[BE] 체인 실패 분류에 UNKNOWN 도입` |
| **브랜치** | `feature/S15P21A503-442-unknown-chain-failure` (기준 `20abbbe`) |
| **계획서** | [`docs/plan/backend/S15P21A503-442-unknown-chain-failure.md`](../../plan/backend/S15P21A503-442-unknown-chain-failure.md) |
| **담당** | 이예준 · SP 3 · 우선순위 High |
| **에픽** | [S15P21A503-440](https://ssafy.atlassian.net/browse/S15P21A503-440) `[DEV-BE] 백엔드 전수 감사 결함 수정` |
| **해소** | `CHN-01` · `CHN-02` · `CHN-03` · `PT-01` · `WD-02` · `EVT-01` · `TST-04` · `CMN-03` (🔴 8건) |

> **한 줄 결과** — "모른다" 를 표현할 자리를 만들어, 전송 계층 오류와 레이트리밋이
> *"체인이 거절했다"* 로 굳던 것을 끊었다. **소비자 프로덕션 코드는 한 줄도 고치지 않았다** —
> 허용목록 설계가 이미 그것을 기다리고 있었다.

---

## §0 무엇이 문제였나

실패 타입 넷이 전부 *"무슨 일이 일어났는지 안다"* 를 전제했다. 실제 실패의 상당수는
*"모른다"* 인데 그 자리가 없으니 `default:` 가 **가장 단정적인 값**으로 떨어졌다.

```ts
default:
  return { failure: 'REVERTED', detail };   // ← "체인에 아무것도 남지 않았다"
```

`REVERTED` 는 호출자에게 **되돌려도 안전하다**는 신호다. 그런데 실제로는 나갔을 수 있다.
감사가 ethers 6.17 소스로 확인한 세 경로가 전부 이리로 왔다.

| | 실제로 일어난 일 | 예전 분류 |
|---|---|---|
| **CHN-01** | Node 소켓 오류(`ECONNREFUSED` 등)를 ethers 가 감싸지 않는다 — `ErrorCode` 16종 어디에도 안 걸린다 | `REVERTED` |
| **CHN-02** | `eth_call`·`estimateGas` 의 **모든** 오류가 `CALL_EXCEPTION` 이다. 레이트리밋까지 여기 온다 | `REVERTED` |
| **CHN-03** | `broadcastTransaction` 이 `Promise.all` 로 부수 조회를 한다 — **tx 가 멤풀에 들어간 뒤에도** 던진다 | `REVERTED` |

---

## §1 구조 — 무엇이 어디에 바뀌었나

```
be/src/clients/chain/
├── adapters/ethers-error.ts          [MOD] UNKNOWN 추가 · hasRevertData · 소켓 6종 · default 교체
├── adapters/ethers-error.spec.ts     [MOD] 등가성 입력 +11
├── adapters/rpc-admin-tx.adapter.spec.ts   [MOD] 🔴 역방향 잠금 뒤집기 + 케이스 확충
├── adapters/rpc-relayer-tx.adapter.spec.ts [MOD] 🔴 역방향 잠금 뒤집기 + 케이스 확충
├── admin-tx.port.ts                  [MOD] AdminTxFailure 에 UNKNOWN
└── relayer-tx.port.ts                [MOD] RelayerTxFailure 에 UNKNOWN

be/src/modules/                       소비자 — 프로덕션 코드 diff 0줄, 스펙만 +3 케이스
├── betting-events/betting-events.service.spec.ts
├── point-transactions/withdrawals.service.spec.ts
└── point-transactions/charge-mint.worker.spec.ts
```

**프로덕션 변경은 `clients/chain/` 안에서 끝난다.** 도메인 코드는 스펙만 늘었다.

---

## §2 🔴 착수 전 조사가 범위를 절반으로 줄였다

계획 단계에서 *"호출자의 처리도 바꿔야 한다"* 고 적었는데, **틀렸다.**
`.failure` 를 읽는 곳을 전수 확인한 결과가 달랐다.

### 2-1. 세 소비자가 전부 허용목록이다

| 위치 | 이름 | 값 |
|---|---|---|
| `charge-mint.worker.ts:57` | `FAIL_LEDGER_ON` | `REVERTED` · `INSUFFICIENT_GAS_FUNDS` |
| `withdrawals.service.ts:96` | `RESTORE_ON` | 같은 둘 |
| `betting-events.service.ts:86` | `DISCARD_PENDING_ON` | 같은 둘 |

셋 다 `.has(cause.failure)` 로 검사하고 **목록에 없으면 안전한 쪽으로 간다.**

```ts
const confirmed = failure !== null && FAIL_LEDGER_ON.has(failure);
if (!confirmed) { /* PAID 유지 · Soft 유지 · 재전송 후보로 남긴다 */ }
```

> **이 설계가 이미 "모르면 파괴하지 않는다" 를 전제하고 있었다.**
> 빠져 있던 것은 **분류기가 "모른다" 를 만들어 내지 못했다**는 것 하나뿐이다.

그래서 `UNKNOWN` 을 유니온에 넣는 것만으로 세 곳이 전부 안전 분기로 갔다.

### 2-2. 완전 열거 `switch` 가 없었다

유니온을 남김없이 나열하는 `switch` 나 `Record<AdminTxFailure, …>` 가 한 곳도 없어,
컴파일이 깨진 곳은 **유니온 선언 3곳뿐**이었다. 441 이 세 유니온을 일부러 남긴 이유가 여기서 값을 했다.

나머지 소비는 `cause.failure === 'REVERTED'` 동등 비교 3곳(`betting-events:1005` ·
`claims:606` · `withdrawals:578`)인데, `UNKNOWN` 은 그 조건을 타지 않고 기존 502 경로로 간다 — 의도한 결과다.

---

## §3 코드 — 무엇을 왜 그렇게 썼나

### 3-1. `hasRevertData` — `CALL_EXCEPTION` 을 둘로 가르는 한 줄

```ts
function hasRevertData(error: unknown): boolean {
  return pickErrorString(error, 'data')?.startsWith('0x') ?? false;
}
```

ethers 는 `eth_call`·`estimateGas` 의 **모든** 오류를 `CALL_EXCEPTION` 으로 만든다.
진짜 되돌림인지는 **노드가 revert payload 를 실었는가**로만 구분된다.

빈 `'0x'` 도 되돌림으로 본다(계획서 Q3-A). 사유 없는 `require` 라도 **노드가 "되돌렸다" 고 답한 것**이다.
`pickErrorString` 이 빈 문자열을 `undefined` 로 돌려주므로 `data: ''` 는 자연히 `UNKNOWN` 이 된다.

### 3-2. 분류 규칙

```ts
case 'NETWORK_ERROR': case 'SERVER_ERROR': case 'TIMEOUT':
case 'ECONNREFUSED': case 'ECONNRESET':   case 'ENOTFOUND':
case 'EAI_AGAIN':    case 'EPIPE':        case 'ETIMEDOUT':
  return { failure: 'CHAIN_UNREACHABLE', detail };

case 'CALL_EXCEPTION':
  return { failure: hasRevertData(error) ? 'REVERTED' : 'UNKNOWN', detail };

default:
  return { failure: 'UNKNOWN', detail };
```

**소켓 코드 목록이 불완전해도 안전하다.** 빠뜨린 코드는 `default → UNKNOWN` 으로 떨어지고,
그건 파괴적이지 않은 쪽이다. 그것이 이 설계의 요점이다.

### 3-3. `UNKNOWN` 의 뜻을 세 곳에 못 박았다

값 이름만으로는 "실패했다" 로 읽힌다. 세 유니온 각각에 **파괴 목록에 넣지 말라**고 적었다.

```ts
/**
 * 결과를 모른다 (S15P21A503-442). **실패했다는 뜻이 아니다.**
 *
 * 🔴 이 값을 `RESTORE_ON`(`withdrawals.service.ts`) 같은 **되돌림 목록에 넣지 마라.**
 * 인출은 접수 시점에 이미 표시 잔액을 깎아 두었고, 갔는지 모르는 채 되돌리면
 * 뒤늦게 착지한 소각과 원장이 어긋난다.
 */
| 'UNKNOWN';
```

---

## §4 검증 결과

계획서 §5 의 10단계를 실행했다.

| # | 단계 | 결과 |
|---|---|---|
| **1** | 분류 규칙 | ✅ 소켓 6종 · `CALL_EXCEPTION` data 유/무 5종 · 미분류 4종 |
| **2** | **역방향 잠금이 실제로 깨지는가** | ✅ 아래 §4-1 |
| **3** | 뒤집기 | ✅ 어댑터 스펙 157건 통과 |
| **4** | **소비자 프로덕션 무변경** | ✅ 세 파일 **diff 0줄** |
| **5** | 충전 — `UNKNOWN` 이면 `PAID` 유지·Soft 미회수 | ✅ 신규 케이스 |
| **6** | 인출 — `UNKNOWN` 이면 되돌리지 않음 | ✅ `RESTORE_ON` 케이스에 추가 |
| **7** | 이벤트 — `UNKNOWN` 이면 대기 줄 미삭제 | ✅ `DISCARD_PENDING_ON` 케이스에 추가 |
| **8** | 실체인 | ⚠️ **돌리지 못했다** — §5-1 |
| **9** | 회귀 `pnpm test` | ✅ shared **51** · be 단위 **908**(+39) · e2e **705** (29 skipped, 6 todo) |
| **10** | `pnpm lint` · `pnpm typecheck` · `pnpm depcruise` | ✅ 0 · 0 · violations 0 (273 modules / 1,135 deps) |

### 4-1. 🔴 역방향 잠금이 진짜였다

**코드만 고치고 스펙은 그대로 둔 채** 어댑터 스펙을 돌렸다.

```
● RpcRelayerTxAdapter › mapEthersError › 기타 예외를 REVERTED 로 매핑한다
● mapEthersError › ethers CALL_EXCEPTION 를 REVERTED 로 좁힌다
● mapEthersError › 모르는 코드는 REVERTED 로 떨어뜨린다
● mapEthersError › ethers 내부를 밖으로 흘리지 않는다
Tests: 4 failed, 117 passed, 121 total
```

**계획서가 예측한 정확히 그 4건**이 깨졌다. 이 실패가 곧 *"결함이 테스트로 잠겨 있었다"* 의 증거다
(감사 §8). 뒤집은 뒤 157건 전부 통과한다.

### 4-2. 소비자는 코드가 아니라 **입력**이 바뀌어 동작이 달라진다

세 소비자 스펙의 안전 분기 목록에 `UNKNOWN` 을 넣기만 했는데 전부 통과했다.
프로덕션 코드는 손대지 않았다.

| 소비자 | 예전 (오분류 `REVERTED`) | 지금 (`UNKNOWN`) |
|---|---|---|
| 충전 워커 | `FAILED` 확정 → **재전송 후보에서 영구 제외** (PT-01) | `PAID` 유지 · Soft 유지 |
| 인출 | `restore()` → 나중에 소각돼도 `consumeReservation` 미실행 (WD-02) | 차감 유지 · `REQUESTED` |
| 이벤트 생성 | 대기 메타데이터 **삭제** → 온체인엔 있고 DB엔 없음 (EVT-01) | 대기 줄 유지 |

### 4-3. 되돌림 응답이 `data` 를 싣는다 — 직접 확인

로컬 체인에 raw `eth_call` 로 되돌림을 유발해 JSON-RPC 응답 모양을 봤다.

```json
{"error":{"code":-32603,"message":"Transaction reverted: ...","data":{"data":"0x"}}}
```

**되돌림은 `data` 를 싣는다.** 우리 규칙(`0x` 접두면 `REVERTED`)이 이 경우를 되돌림으로 분류한다.
다만 이건 우리 컨트랙트의 커스텀 에러가 아니라 셀렉터 미인식 되돌림이다 — 한계는 §5-1.

---

## §5 아직 안 끝난 것 / 남은 위험

### 5-1. ⚠️ 실체인 스펙을 돌리지 못했다

`be/test/rpc-claim.integration-spec.ts` 가 *"되돌림이 `RelayerTxError('REVERTED')` 로 분류되는가"* 를 본다.
계획서 §4-2 대로 로컬 hardhat 으로 시도했으나 **컨트랙트가 없었다.**

```
0xe7f1725E7734CE288F8367e1Bb143E90bb3F0512 (PredictionMarket) -> code 0 bytes
```

`contracts/deployments/31337.json` 은 2026-09-02 배포분인데 그 뒤 체인 컨테이너가 재시작됐다.
6건 전부 **셋업 단계(`createEvent`)에서** 실패했고 — 분류 단정에 닿지도 못했다 — **이 변경과 무관하다.**

**재배포하지 않았다.** `pnpm chain:deploy:local` 은 추적 파일
`contracts/deployments/31337.json` 을 다시 쓰고 개발자의 `be/.env` 주소를 낡게 만든다.
이 티켓 범위 밖의 부작용이라, 계획서가 미리 허용한 대로 **미검증으로 남긴다.**

> **남은 위험**: 우리 컨트랙트의 커스텀 에러(`NothingToClaim` 등) 되돌림이 ethers 에서
> `error.data` 를 실어 오는지 **끝까지 확인하지 못했다.** §4-3 이 JSON-RPC 층에서 `data` 가
> 실린다는 것까지는 보였고, ethers 가 그것을 `CallExceptionError.data` 로 올린다는 것은
> 감사가 소스로 확인한 사실이지만, **우리 코드 경로로 왕복하지는 않았다.**
>
> 만약 실리지 않는다면 진짜 되돌림이 `UNKNOWN` 이 된다 — **자금이 어긋나는 쪽이 아니라
> 복구 루틴이 한 번 더 도는 쪽**이라 안전하지만, 사용자 응답이 409 → 502 로 바뀐다.
> 로컬 체인을 다시 배포한 뒤 이 스펙을 돌려 확인해야 한다.

### 5-2. 🔴 이 티켓만으로는 절반이다

**배치 릴레이어는 `failure` 를 보지도 않고 무조건 되돌린다**(감사 `RLY-02`).
`UNKNOWN` 을 만들어도 그 경로는 달라지지 않는다.

[477](https://ssafy.atlassian.net/browse/S15P21A503-477) 이 소비 쪽이고 이 티켓이 그것을 막고 있었다.
**442 머지 후 477 을 이어서 해야 유령 tx 창(RLY-17)이 실제로 닫히기 시작한다.**

`relayer-tx.port.ts` 의 `UNKNOWN` 주석에 그 사실을 적어 두었다.

### 5-3. 남은 위험

1. **진짜 revert 가 `UNKNOWN` 이 될 수 있다.** `data` 없는 되돌림(노드 구현에 따라)이 그렇다.
   방향은 의도한 것이다 — `UNKNOWN` 은 복구 루틴이 걷어 가는 **되돌릴 수 있는 실패**이고,
   반대 오분류는 이중 지급이라 되돌릴 수 없다.
2. **사용자 응답이 409 → 502 로 바뀌는 경우가 생긴다.** 의미상 더 정확하고(서버가 결과를 모른다)
   두 코드 모두 이미 존재해 FE 계약은 바뀌지 않는다. 다만 **화면 문구가 달라질 수 있다.**
3. **소켓 코드 목록은 손으로 유지한다.** 6종을 넣었고 빠뜨린 것은 `default → UNKNOWN` 으로
   안전하게 떨어진다.
4. **목 어댑터는 여전히 분류기를 건너뛴다.** 계획서 Q1 은 `failNextRaw(error)` 추가를 권고했지만
   **넣지 않았다** — 검증 5·6·7 이 `failNext('UNKNOWN')` 만으로 성립했고, 목의 표면을 늘릴
   근거가 사라졌다. 실제 오류 모양으로 전 구간을 보려면 §5-1 의 실체인 스펙이 맞는 자리다.

### 5-4. 이 티켓에서 하지 않은 것

- 세 허용목록(`FAIL_LEDGER_ON` 등) 수정 — §2-1 대로 필요 없었다
- 배치 릴레이어의 되돌림 판단 → [477](https://ssafy.atlassian.net/browse/S15P21A503-477)
- 세 유니온 통합 — 포트가 어댑터를 import 하게 되는 문제는 그대로다
- 재시도·타임아웃 → [455](https://ssafy.atlassian.net/browse/S15P21A503-455)
- 로컬 체인 재배포 — §5-1
