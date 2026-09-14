# [S15P21A503-352] 체인 클라이언트 (포트·어댑터) — 감사 원본

| 항목 | 내용 |
|---|---|
| **발견 ID** | `CHN-01~18` |
| **감사 대상** | `be/src/clients/` |
| **계획서** | [S15P21A503-352-be-full-audit-plan.md](../../../plan/backend/S15P21A503-352-be-full-audit-plan.md) |

> 이 문서는 **정제되지 않은 영역별 원본 기록**이다. 종합·우선순위·수정 순서는 계획서에 있다.
> 기준 커밋과 확인 수준, 실행하지 못한 검증은 본문 안에 적혀 있다 — 인용 전에 반드시 확인하라.

---

`be/src/clients/` 감사를 마쳤다. 기준선은 지시대로 `develop` HEAD **`0e8b7c8`** 이다 (작업 트리가 `0e8b7c8` 이고 `git diff develop -- be/src` 가 비어 있어 내가 읽은 파일이 곧 develop 본문임을 확인했다). ethers 는 `be/node_modules/ethers/package.json:134` → **6.17.0**, 소스는 `src.ts/` 를 직접 읽었다.

---

# A. 발견 사항

## CHN-01 🔴 `mapEthersError` 의 `default:` 가 전송 계층 오류를 "온체인 되돌림"으로 확정한다 — 다섯 발견의 공통 뿌리

**위치**
- `be/src/clients/chain/adapters/rpc-admin-tx.adapter.ts:82-105` (default 는 **102-103**)
- `be/src/clients/chain/adapters/rpc-relayer-tx.adapter.ts:80-103` (default 는 **100-101**)

두 파일의 `mapEthersError` 는 문자 하나까지 같은 복제본이다.

**문제 (시나리오)**
ethers 6.17 은 **소켓 계층 오류를 감싸지 않는다.** Node 의 `http.ClientRequest` 가 뱉은 원본 `Error` 가 그대로 올라온다.

```
utils/geturl.ts:122   request.on("error", (error) => { reject(error); });   // ← 원본 그대로
utils/fetch.ts:576    const resp = await this.getUrlFunc(req, ...);         // ← try/catch 없음
providers/provider-jsonrpc.ts:1266-1274  async _send(...) { ... await request.send(); ... }  // ← try/catch 없음
```

따라서 `error.code` 는 `'ECONNREFUSED'` · `'ECONNRESET'` · `'ENOTFOUND'` · `'EPIPE'` · `'ETIMEDOUT'` 같은 **Node 코드**가 되고, ethers `ErrorCode` 유니온(`utils/errors.ts:133-154`, 16종)에 하나도 해당하지 않는다. `switch (code)` 의 어느 `case` 에도 안 걸려 `default:` 로 떨어진다.

`.env.example:169-170` 이 이미 이 사례를 기록하고 있다 — *"공식 공개 RPC … DNS 해석 자체가 안 된다 — `getaddrinfo ENOTFOUND`"*. 그 상황에서 관리자 전송·인출 전송은 전부 `REVERTED` 로 기록된다.

**근거**
```ts
// rpc-admin-tx.adapter.ts:89-104
switch (code) {
  case 'INSUFFICIENT_FUNDS':      return new AdminTxError('INSUFFICIENT_GAS_FUNDS', detail);
  case 'NETWORK_ERROR':
  case 'SERVER_ERROR':
  case 'TIMEOUT':                 return new AdminTxError('CHAIN_UNREACHABLE', detail);
  case 'NONCE_EXPIRED':
  case 'REPLACEMENT_UNDERPRICED': return new AdminTxError('NONCE_CONFLICT', detail);
  default:                        return new AdminTxError('REVERTED', detail);   // ← 102-103
}
```

**영향 범위** — PT-01 🔴 / WD-02 🔴 / EVT-01 🔴 / RLY-02 🟠→🔴 전부. 구체적 착지점:
- `charge-mint.worker.ts:57-60` `FAIL_LEDGER_ON = {REVERTED, INSUFFICIENT_GAS_FUNDS}` → `:379 confirmed=true` → 줄이 `FAILED` + `clawbackSoft`, 재브로드캐스트 후보(`status: PAID`)에서 영구 제외
- `withdrawals.service.ts:96-99` `RESTORE_ON` 동일 집합 → `:562` 되돌림 + `FAILED`
- `betting-events.service.ts:86-89` `DISCARD_PENDING_ON` 동일 집합 → `:952` `pendingEventMetadata.delete()`

**수정 방향** — 아래 CHN-06 에 통합안으로 적는다. 요지는 `default:` 를 **`REVERTED` 가 아닌 새 값 `'UNKNOWN'`** 으로 바꾸는 것이다.

**확인 수준** — 코드 경로는 ethers 소스로 확인. Node 가 실제로 내보내는 `code` 문자열은 Node 표준값이며 **런타임 실행으로는 미검증**(읽기 전용 제약).

---

## CHN-02 🔴 `eth_call` · `eth_estimateGas` 의 **모든** JSON-RPC 오류가 `CALL_EXCEPTION` 이 된다 — Amoy 레이트리밋이 "체인이 거절했다"로 굳는다

**위치** `providers/provider-jsonrpc.ts:1012-1023` → `abi/abi-coder.ts:58-120`, 소비처는 `rpc-admin-tx.adapter.ts:255` (`populateTransaction` → `estimateGas`) 와 `rpc-relayer-tx.adapter.ts:162/177/203`.

**문제** ethers 는 `eth_call`/`eth_estimateGas` 에 대해 **오류 내용을 보지 않고** 무조건 `CALL_EXCEPTION` 을 만든다.

```ts
// provider-jsonrpc.ts:1012-1023
if (method === "eth_call" || method === "eth_estimateGas") {
    const result = spelunkData(error);                       // revert data 가 없으면 null
    const e = AbiCoder.getBuiltinCallException(..., (result ? result.data : null));
    e.info = { error, payload };
    return e;                                                // ← 항상 CALL_EXCEPTION
}
// abi-coder.ts:59,118  data 가 null 이면 message="missing revert data", reason=null, 그래도 CALL_EXCEPTION
```

즉 공개 Amoy RPC 가 `{"error":{"code":-32005,"message":"rate limit exceeded"}}` 나 `"header not found"` 를 돌려줘도 우리에게는 `CALL_EXCEPTION` → `default` 아님, `case` 도 아님 → **`REVERTED`** 다. `detail` 에는 `reason` 이 `null` 이라 `shortMessage` 인 **`"missing revert data"`** 가 실린다. 운영자는 `REVERTED: missing revert data` 만 보게 된다.

이것은 CHN-01 과 **별개의 경로**다. CHN-01 을 `default` 수정만으로 고쳐도 이쪽은 남는다.

**영향 범위** — Amoy 배포가 실재하므로(`contracts/deployments/80002.json`, 47108374/47108377) 상시 위험. PT-01(민팅 `estimateGas`), WD-02(`withdrawFor` `estimateGas`), EVT-01(`createEvent` `estimateGas`) 모두. `previewOdds`·`isNonceUsed` 는 호출부가 try/catch 로 삼키므로(§B) 이 경로만 조용히 열화된다.

**수정 방향**
```ts
case 'CALL_EXCEPTION': {
  // 진짜 되돌림은 revert data 를 동반한다. 우리 컨트랙트는 커스텀 에러(NotAdmin,
  // InvalidSignature …)를 쓰므로 셀렉터 4바이트가 반드시 온다.
  // data 가 없으면 "노드가 eth_call/estimateGas 요청 자체를 처리하지 못했다" 는 뜻이라
  // 되돌림이 아니다 — Amoy 공개 RPC 의 레이트리밋·`header not found` 가 여기다.
  const hasRevertData = typeof (error as { data?: unknown }).data === 'string';
  return new AdminTxError(hasRevertData ? 'REVERTED' : 'UNKNOWN', detail);
}
```
`error.data` 는 `getBuiltinCallException` 이 `data = hexlify(data)` 로 심는다(`abi-coder.ts:69`, `makeError` 의 `Object.assign(error, info)` — `utils/errors.ts:703`).

**확인 수준** — ethers 소스로 확정. 노드별 revert data 동반 여부는 Hardhat/일반 EVM 노드 기준이며 Amoy 실호출 미검증(**추정**).

---

## CHN-03 🔴 `broadcast()` 는 `eth_sendRawTransaction` 이 **성공한 뒤에도** 실패할 수 있는데, 그 실패가 `REVERTED` 로 확정된다

**위치** `rpc-admin-tx.adapter.ts:297-304` → `providers/abstract-provider.ts:1134-1150`

**문제** `provider.broadcastTransaction()` 은 전송만 하지 않는다.

```ts
// abstract-provider.ts:1134-1147
const { blockNumber, hash, network } = await resolveProperties({
     blockNumber: this.getBlockNumber(),                                  // ← 추가 RPC 호출
     hash: this._perform({ method: "broadcastTransaction", signedTransaction: signedTx }),
     network: this.getNetwork()
});
const tx = Transaction.from(signedTx);
if (tx.hash !== hash) { throw new Error("@TODO: the returned hash did not match"); }  // ← code 없는 평범한 Error
```
`resolveProperties` 는 `Promise.all` 이다(`utils/properties.ts:35`). 따라서

1. `eth_sendRawTransaction` 은 **성공해서 tx 가 멤풀에 들어갔는데**
2. 동반된 `eth_blockNumber` 가 레이트리밋 JSON-RPC 오류를 받으면 → `getRpcError` 의 어느 패턴에도 안 맞아 `UNKNOWN_ERROR`(`provider-jsonrpc.ts:1086`) → `mapEthersError` → **`REVERTED`**
3. 해시 불일치 `throw new Error(...)` 도 `code` 가 없어 → **`REVERTED`**

그러면 `charge-mint.worker.ts:293-299` 의 catch → `recordSendFailure` → `FAIL_LEDGER_ON` 통과 → 줄이 `FAILED` + `clawbackSoft`. **체인에는 민팅이 있는데 DB 는 실패로 확정되고 Soft 까지 회수된다.** `mintRawTx` 는 남지만 재브로드캐스트 후보 조건이 `status: PAID`(`charge-mint.worker.ts:196`)라 다시 잡히지 않는다.

`charge-mint.worker.ts:40-42` 의 표는 *"`REVERTED` | `estimateGas` — 서명 전 | 안 갔다"* 라고 단정하는데, **broadcast 경로에서는 그 단정이 성립하지 않는다.** 문서가 코드와 어긋난 것이 아니라 코드가 문서의 전제를 깬다.

**S15P21A503-357(+189줄) 이 이 문제를 고쳤는가 — 아니다. 오히려 노출면을 넓혔다.**
- 추가된 것은 `signMint`/`broadcast` 분리(`admin-tx.port.ts:117,137`), `SignedTx` 타입(`:29-38`), `isAlreadyBroadcast`(`rpc-admin-tx.adapter.ts:125-137`), mock 의 `failNextBroadcast`·`markMined`.
- `mapEthersError` 는 **한 줄도 안 바뀌었다.**
- `isAlreadyBroadcast` 는 팀이 이미 *"`code` 만으로는 분류가 안 된다"* 를 알고 있었다는 증거다(`:117-119` 주석이 정확히 그 말이다). 그런데 그 문자열 검사는 **`broadcast()` 의 "이미 처리됨" 한 갈래에만** 적용되고, `signMint()`·`send()` 와 소켓 오류에는 적용되지 않는다.
- 순서를 `서명 → 영속화 → 브로드캐스트` 로 바꾼 결과, **"이미 서명·기록된 뒤에 실패하는"** 새 실패 지점이 생겼고 그 지점이 하필 오분류가 가장 위험한 자리다.

**영향 범위** PT-01 🔴 (강화). `send()` 를 공유하는 WD-02·EVT-01 도 같은 `broadcastTransaction` 경로를 탄다(ethers `Wallet.sendTransaction` 내부).

**수정 방향** CHN-06 의 `UNKNOWN` 도입으로 자동 해소된다(`FAIL_LEDGER_ON` 이 `UNKNOWN` 을 포함하지 않으므로 줄이 `PAID` 로 남아 재브로드캐스트가 집는다). 추가로 `broadcast()` 의 catch 를 `isAlreadyBroadcast` 이후 **무조건 `UNKNOWN`** 으로 좁히는 것도 타당하다 — 이 함수는 원리적으로 "갔는지 모른다" 밖에 답할 수 없다.

**확인 수준** — ethers 소스로 확정.

---

## CHN-04 🔴 `ChainPort.isNonceUsed` 에 `blockTag` 가 없다 — 멤풀에 있는 tx 를 "안 나갔다"로 답한다

**위치** `be/src/clients/chain/chain.port.ts:96-100` (선언) · `adapters/rpc-chain.adapter.ts:129-143` (구현) · 소비처 `modules/point-transactions/withdrawals.service.ts:425-429`

**문제** `Contract.isNonceUsed(account, nonce)` 를 오버라이드 없이 호출하므로 ethers 는 `blockTag` 를 붙이지 않고, 노드는 `"latest"` 로 처리한다. 그러면 **채굴 전 멤풀에 떠 있는 `withdrawFor` 는 비트가 아직 안 켜져 있어 `false`** 다.

`recoverStrandedWithdrawals` 는 그 `false` 를 *"전송되지 않았다"* 로 읽고 `restore()` 를 부른다(`withdrawals.service.ts:438-441`) — 표시 잔액을 되살리고 줄을 `FAILED` 로 만든다. 그 직후 tx 가 채굴되면 소각은 일어났는데 DB 잔액은 복구된 상태다.

같은 파일의 `previewOdds` 는 `blockTag` 를 **인자로 강제**하면서(`chain.port.ts:105-110` 이 그 이유를 길게 설명한다) 이쪽만 없다. 비대칭이 사고의 원인이다.

**`env.schema.ts:141-146` 의 주장이 틀렸다** — *"컨트랙트에 논스 소비 여부를 직접 물어보고 **그 답이 판정을 확정한다.** … 틀려도 조용한 오작동으로 이어지지 않는다"*. `latest` 고정인 한 그 답은 확정적이지 않고, 틀렸을 때의 결과가 정확히 조용한 오작동이다.

**영향 범위** WD-03 🔴, RLY-17 🔴 의 판정 근거.

**수정 방향** 포트에 `blockTag` 를 **선택 인자가 아니라 필수**로 넣고, 복구 루틴은 `'pending'` 을 쓴다. `blockTag` 를 `bigint | 'pending' | 'latest'` 로 넓히는 것이 `previewOdds` 와 모양이 어긋나 보이지만, **두 조회의 질문이 다르다** — 배당률은 "어느 한 시점의 스냅샷", 논스는 "지금까지 나간 것 전부".

```ts
// chain.port.ts
isNonceUsed(
  marketAddress: string,
  account: string,
  nonce: string,
  blockTag: bigint | 'latest' | 'pending',   // 기본값을 두지 않는다 — previewOdds 와 같은 판단
): Promise<boolean>;

// rpc-chain.adapter.ts
return market.isNonceUsed(account, BigInt(nonce), {
  blockTag: typeof blockTag === 'bigint' ? Number(blockTag) : blockTag,
});

// withdrawals.service.ts:425
const used = await this.chain.isNonceUsed(this.marketAddress, row.user.walletAddress, row.nonce, 'pending');
```
`MockChainAdapter.isNonceUsed`(`mock-chain.adapter.ts:103-111`)는 인자를 늘리지 않아도 포트를 만족하지만, `previewOdds` 처럼 **왜 안 받는지**를 주석으로 남겨야 한다.

⚠️ 남는 위험: 공개 Amoy RPC 는 로드밸런싱되어 `pending` 이 노드마다 다르다(`.env.example:175-179` 가 같은 함정을 이미 기록했다). `pending=false` 하나로 복구를 확정하는 대신 **연속 두 틱 `false`** 같은 보수 조건을 두거나, 복구를 `WITHDRAW_RECOVER_AFTER_MINUTES` 로만 가리지 말고 `pending` 조회 실패 시 보류하도록 해야 한다. 이 결정은 인출 도메인 소관이라 §C 로 넘긴다.

**확인 수준** — 코드로 확정. `pending` blockTag 의 Amoy 실동작은 미검증(**추정**).

---

## CHN-05 🔴 `deployedChecks` 가 거부된 프로미스를 영구 캐시한다 — `eth_getCode` 한 번 실패로 인덱서가 영구 정지한다

**위치** `be/src/clients/chain/adapters/rpc-chain.adapter.ts:203` · 사용 `:221-229`

**근거**
```ts
private readonly deployedChecks = new Map<string, Promise<void>>();   // :203
...
for (const address of addresses) {                                    // :221-229
  const key = address.toLowerCase();
  let check = this.deployedChecks.get(key);
  if (check === undefined) {
    check = this.assertContractDeployed(address);   // 이 프로미스가 거부돼도 그대로 저장된다
    this.deployedChecks.set(key, check);
  }
  await check;                                       // 이후 모든 틱이 같은 거부를 다시 받는다
}
```
`assertContractDeployed`(`:192-200`)는 `provider.getCode()` 를 `await` 한다. 네트워크 순간 장애 한 번이면 그 거부 프로미스가 Map 에 박히고, **프로세스를 재시작하기 전까지 `getEvents` 가 영원히 같은 오류를 던진다.** 커서는 전진하지 않고 `IndexerScheduler` 는 매 틱 같은 실패를 반복한다.

성공 캐시는 의도된 최적화지만 실패까지 캐시할 이유가 없다.

**영향 범위** IDX-04. Amoy 공개 RPC 는 레이트리밋으로 `eth_getCode` 를 거절하는 것이 정상 운영 범위 안이라, 배포 완료된 지금 **실현 확률이 높다.**

**수정 방향**
```ts
if (check === undefined) {
  check = this.assertContractDeployed(address).catch((error: unknown) => {
    // 실패는 캐시하지 않는다. 한 번의 네트워크 장애로 커서가 영구 정지하면 안 된다.
    this.deployedChecks.delete(key);
    throw error;
  });
  this.deployedChecks.set(key, check);
}
```
`catch` 안에서 `delete` 한 뒤 다시 던지므로 성공 캐시는 유지되고 실패만 재시도 가능해진다.

**확인 수준** — 코드로 확정.

---

## CHN-06 🟠 포트 계약에 **"모른다"가 없다** — 실패 타입 네 개로는 호출자가 옳은 판단을 내릴 수 없다

**위치** `admin-tx.port.ts:143-147` · `relayer-tx.port.ts:157-161`

```ts
export type AdminTxFailure   = 'REVERTED' | 'INSUFFICIENT_GAS_FUNDS' | 'CHAIN_UNREACHABLE' | 'NONCE_CONFLICT';
export type RelayerTxFailure = /* 같음 */;
```

**문제** 네 값은 전부 *"무슨 일이 일어났는지 안다"* 를 전제한다. 그런데 실제 실패의 상당수는 *"무슨 일이 일어났는지 모른다"* 이고, 그 자리가 없으니 `default:` 가 **가장 단정적인 값(`REVERTED`)** 으로 떨어진다. 방향이 정반대다 — 모르면 가장 보수적인 값이어야 한다.

**이 하나가 다섯을 함께 낫게 하는 지점이다.** 세 소비처가 모두 *"확실한 실패 두 개"* 를 집합으로 열거하고 나머지는 보수 처리하는 모양이라, **값 하나를 추가하고 `default` 를 그리로 돌리면 호출자 코드를 한 줄도 안 고쳐도 된다.**

| 소비처 | 코드 | 새 `UNKNOWN` 이 들어오면 |
|---|---|---|
| `charge-mint.worker.ts:57,379` | `FAIL_LEDGER_ON.has(failure)` | 집합에 없음 → `PAID` 유지 + Soft 유지 → 재브로드캐스트가 집는다 ✅ PT-01 |
| `withdrawals.service.ts:96,562` | `RESTORE_ON.has(failure)` | 집합에 없음 → 차감 유지 + `REQUESTED` 잔류 → 복구 루틴이 판별 ✅ WD-02 |
| `betting-events.service.ts:86,952` | `DISCARD_PENDING_ON.has(failure)` | 집합에 없음 → 대기 메타데이터 **보존** ✅ EVT-01 |
| `betting-events.service.ts:1005` / `withdrawals.service.ts:578` / `claims.service.ts:606` | `failure === 'REVERTED'` | 거짓 → 502 `CHAIN_SEND_FAILED` ✅ |

전수 검색 결과 **프로덕션 코드에 실패 유니온을 exhaustive `switch` 하는 곳이 없다** — 전부 `Set.has` 또는 `=== 'REVERTED'` 다. 타입 추가로 컴파일이 깨지는 곳은 없다.

**최소 수정안 (양쪽 포트·양쪽 어댑터에 동일 적용)**

```ts
// admin-tx.port.ts / relayer-tx.port.ts
export type AdminTxFailure =
  | 'REVERTED'                 // 체인이 읽고 거절했다. **revert data 를 확인한 경우만**
  | 'INSUFFICIENT_GAS_FUNDS'
  | 'CHAIN_UNREACHABLE'        // 노드에 닿지 못했다 (연결 자체가 성립하지 않았다)
  | 'NONCE_CONFLICT'
  /**
   * 🔴 무슨 일이 일어났는지 모른다. **`REVERTED` 로 뭉치지 않는 것이 이 값의 존재 이유다.**
   * 소켓 절단·정체불명 노드 응답·브로드캐스트 후 부수 조회 실패가 여기 온다.
   * 호출자는 확정하지 말고 다음 판정(재브로드캐스트·논스 조회·인덱서 로그)에 맡긴다.
   */
  | 'UNKNOWN';
```

```ts
// rpc-admin-tx.adapter.ts / rpc-relayer-tx.adapter.ts — mapEthersError
/** Node 소켓 계층 오류. ethers 가 감싸지 않고 그대로 올려 보낸다(utils/geturl.ts:122). */
const CONNECT_FAILED = new Set(['ECONNREFUSED', 'ENOTFOUND', 'EAI_AGAIN', 'EHOSTUNREACH', 'ENETUNREACH']);

export function mapEthersError(error: unknown): AdminTxError {
  const detail = pick(error, 'reason') ?? pick(error, 'shortMessage') ?? pick(error, 'message');
  const code = pick(error, 'code');

  // 연결이 성립하지 않았다 = 확실히 안 갔다.
  if (code !== undefined && CONNECT_FAILED.has(code)) {
    return new AdminTxError('CHAIN_UNREACHABLE', detail);
  }

  switch (code) {
    case 'INSUFFICIENT_FUNDS':      return new AdminTxError('INSUFFICIENT_GAS_FUNDS', detail);
    case 'NETWORK_ERROR':
    case 'SERVER_ERROR':
    case 'TIMEOUT':                 return new AdminTxError('CHAIN_UNREACHABLE', detail);
    case 'NONCE_EXPIRED':
    case 'REPLACEMENT_UNDERPRICED': return new AdminTxError('NONCE_CONFLICT', detail);

    // ethers 는 eth_call/eth_estimateGas 의 **모든** JSON-RPC 오류를 CALL_EXCEPTION 으로 만든다
    // (provider-jsonrpc.ts:1012-1023 → abi-coder.ts:58). 되돌림인지 아닌지는 revert data 로만
    // 갈린다 — 우리 컨트랙트는 커스텀 에러라 진짜 되돌림이면 셀렉터 4바이트가 온다.
    case 'CALL_EXCEPTION':
      return typeof (error as { data?: unknown }).data === 'string'
        ? new AdminTxError('REVERTED', detail)
        : new AdminTxError('UNKNOWN', detail);

    // 🔴 여기가 UNKNOWN 이어야 하는 이유: ECONNRESET(노드가 tx 를 받은 뒤 끊김) ·
    // UNKNOWN_ERROR(정체불명 노드 응답) · BAD_DATA · 코드 없는 Error 가 전부 여기로 온다.
    // 이것들을 REVERTED 로 뭉치면 "갔는지 모르는" 전송이 "확실히 안 갔다" 로 확정된다.
    default:
      return new AdminTxError('UNKNOWN', detail);
  }
}
```

**함께 고쳐야 하는 것** — `rpc-admin-tx.adapter.spec.ts:66-71` 은 현재의 오분류를 *정답으로 못 박은* 테스트다.
```ts
it('모르는 코드는 REVERTED 로 떨어뜨린다', () => {
  expect(mapEthersError({ code: 'SOMETHING_NEW' }).failure).toBe('REVERTED');
  expect(mapEthersError(new Error('그냥 에러')).failure).toBe('REVERTED');
  expect(mapEthersError(undefined).failure).toBe('REVERTED');
});
```
이 세 줄을 `UNKNOWN` 으로 뒤집고, `ECONNRESET`·`ECONNREFUSED`·`CALL_EXCEPTION`(data 유/무) 케이스를 추가해야 한다. `rpc-relayer-tx.adapter.spec.ts:27-32` 도 같다.

**중복 제거** — `mapEthersError` 와 `pick` 이 두 파일에 문자 단위로 복제돼 있다. 한쪽만 고치면 다른 쪽이 남는 것이 이번 사고의 형태이므로, `clients/chain/adapters/ethers-error.ts` 하나로 합치고 두 어댑터가 실패 타입만 다르게 감싸는 것을 권한다. (규칙 2-2 "한 번 쓰는 코드에 추상화 금지"에 걸리지 않는다 — 이미 두 번 쓰이고 있고 갈라진 적이 있다.)

**확인 수준** — 코드·소비처 전수 검색으로 확정.

---

## CHN-07 🟠 릴레이어 `NonceManager` 싱글턴 + 실패 시 `reset()` 이 동시 전송의 논스를 겹치게 한다

**위치** `relayer-tx.module.ts:16-57`(기본 Nest 스코프 = 싱글턴) · `rpc-relayer-tx.adapter.ts:127,236-246`

**문제** 한 `RpcRelayerTxAdapter` 인스턴스의 `NonceManager` 하나를 세 경로가 공유한다 — 배치 워커(`relayer.service.ts:584`), 수령 API(`claims.service.ts:219`), 인출 API(`withdrawals.service.ts:257`). 뒤 둘은 **HTTP 요청 경로**라 동시 실행이 정상이다.

ethers `NonceManager` 는 이렇게 동작한다(`providers/signer-noncemanager.ts:45-73`):
```ts
async getNonce(blockTag) { if (blockTag === "pending") { if (this.#noncePromise == null) this.#noncePromise = super.getNonce("pending");
                             const delta = this.#delta; return (await this.#noncePromise) + delta; } ... }
increment() { this.#delta++; }
reset()     { this.#delta = 0; this.#noncePromise = null; }
```
`send()`(`:236-246`)는 **어떤 실패에서든** `this.signer.reset()` 을 부른다.

시나리오: A(수령)가 delta 0→1 예약, B(인출)가 1→2 예약, 둘 다 in-flight. A 가 실패해 `reset()` → `#delta=0`, `#noncePromise=null`. 이때 C(배치)가 들어오면 체인의 pending 논스를 새로 읽는데, **B 는 아직 브로드캐스트 전이라 그 값에 반영돼 있지 않다.** C 와 B 가 같은 계정 논스를 받는다 → 하나가 다른 하나를 밀어내거나 `replacement transaction underpriced`.

`:217-231` 주석은 `reset()` 이 **없을 때**의 논스 공백 문제를 정확히 설명하지만, **있을 때**의 동시성 문제는 다루지 않는다. 관리자 어댑터도 같은 구조지만 소비자가 워커 하나뿐(`charge-mint.worker` 는 순차 루프)이라 노출이 작다.

**영향 범위** RLY-15. 논스 공백/충돌로 후속 tx 가 무기한 대기하거나 밀려난다.

**수정 방향** 어댑터 안에 **전송 직렬화 뮤텍스**를 둔다. 릴레이어 계정이 하나뿐이므로 어차피 논스는 직렬이고, 병렬로 보내 봐야 이득이 없다.
```ts
/** 계정 논스는 하나뿐이라 전송도 하나씩 나간다. NonceManager 의 delta 예약과
 *  실패 시 reset() 이 동시 호출에서 서로를 덮어쓰는 것을 이 직렬화가 막는다. */
private chain: Promise<unknown> = Promise.resolve();

private send(call: () => Promise<ContractTransactionResponse>): Promise<SentTx> {
  const next = this.chain.then(
    () => this.sendNow(call),
    () => this.sendNow(call),   // 앞 건의 실패가 뒤 건을 막지 않는다
  );
  this.chain = next.catch(() => undefined);
  return next;
}
```
`reset()` 은 `sendNow` 안에 그대로 둔다. 대가는 처리량이지만, 릴레이어 배치 주기가 3초(`RELAYER_POLL_MS`)라 병목이 아니다.

**확인 수준** — ethers 소스로 확정. 실제 경합 재현은 미실행(**추정**).

---

## CHN-08 🟠 재시도·타임아웃·백오프가 **어댑터에도 호출자에도 없다** — ethers 기본값 300초가 사실상의 정책이다

**위치** 세 어댑터의 `new JsonRpcProvider(...)` — `rpc-chain.adapter.ts:79-81`, `rpc-admin-tx.adapter.ts:161-163`, `rpc-relayer-tx.adapter.ts:121-124`, `rpc-finality.adapter.ts:26-28`

**확인한 사실 (ethers 소스)**
| 항목 | 값 | 근거 |
|---|---|---|
| HTTP 요청 타임아웃 | **300,000 ms (5분)** | `utils/fetch.ts:469 this.#timeout = 300000` |
| 재시도 | **HTTP 429 에만**, 최대 12회, `250ms × 2^attempt` 지수 백오프 | `fetch.ts:76-77, 552-561` |
| 429 12회 소진 시 | `makeServerError("exceeded maximum retry limit")` → 599 → `SERVER_ERROR` | `fetch.ts:496-498, 949` |
| 소켓 오류 재시도 | **없다** | `fetch.ts:576` 에 try/catch 없음 |
| 요청 배칭 | 기본 `batchMaxCount: 100`, `batchStallTime: 10ms`, `batchMaxSize: 1MB` | `provider-jsonrpc.ts:201-210` |
| 응답 캐시 | `cacheTimeout: 250ms` (릴레이어만 `-1` 로 끔) | `abstract-provider.ts:428` |

**문제 세 가지**
1. **5분 타임아웃.** 정체된 노드 하나가 `charge-mint` 워커 틱을 5분 잡는다. `CHARGE_MINT_POLL_MS` 는 3초인데 재진입 가드가 있다면 그동안 충전 민팅이 전부 멈춘다. Amoy 공개 RPC 는 응답 지연이 정상 범위다.
2. **429 재시도가 `eth_sendRawTransaction` 에도 적용된다.** 같은 바이트 재전송이라 이중 채굴은 없다(그 점은 안전). 그러나 두 번째 시도에서 노드가 `already known` 을 돌려주면 → `getRpcError` 의 어느 패턴에도 안 맞아 `UNKNOWN_ERROR` → 현행 `REVERTED`. `broadcast()` 는 `isAlreadyBroadcast`(`:125-137`)의 문자열 검사가 흡수하지만, **`send()`(createEvent·settle·cancel·placeBetBatch·claimFor·withdrawFor)에는 그 장치가 없다.** ← 중복 전송 위험의 실체는 "두 번 채굴"이 아니라 **"성공을 실패로 기록"** 이다.
3. **429 배칭 상호작용.** `batchMaxCount:100` 이므로 `previewOdds` 수십 건이 한 POST 로 나간다(CHN-10). 그 POST 하나가 429 면 **전부** 12회 재시도되고 최악 ~17초 지연 후 `SERVER_ERROR` 다.

**수정 방향**
```ts
// 세 어댑터 공통 — 프로바이더 생성 직후
const conn = provider._getConnection();
conn.timeout = 15_000;                          // 5분은 정책이 아니라 방치다
conn.setThrottleParams({ maxAttempts: 3 });     // 12회 × 지수백오프는 워커 틱보다 길다
```
`_getConnection()` 은 `provider-jsonrpc.ts` 의 공개 메서드이고 매 요청마다 `clone()` 되므로(`fetch.ts:643-671`, `timeout`·`#throttle` 모두 복제됨) 한 번만 설정하면 된다. 값은 `INDEXER_POLL_MS`·`CHARGE_MINT_POLL_MS` 와 묶어 env 로 뺄 수도 있으나, 지금은 상수 하나로 충분하다(규칙 2-2).

추가로 `send()` 에도 `isAlreadyBroadcast` 를 적용해야 한다 — 다만 `send()` 는 **어떤 tx 인지 모른 채** 흡수하면 안 되므로, `already known` 만 흡수하고 `nonce too low` 는 `NONCE_CONFLICT` 로 두는 것이 맞다(`broadcast()` 와 다르다. 저쪽은 같은 rawTx 재전송이 전제라 `nonce too low` 흡수가 안전했다).

**확인 수준** — ethers 소스로 확정. 429 시 `already known` 응답 여부는 노드 구현 의존(**추정**).

---

## CHN-09 🟠 `getEvents` 가 `eth_getLogs` 응답 상한에 대응하지 않는다 — Amoy 에서 인덱서가 멈춘다

**위치** `rpc-chain.adapter.ts:213-260` (`getLogs` 는 `:231-235`)

**문제** 블록 범위는 호출자가 `INDEXER_BATCH_BLOCKS`(기본 500, `env.schema.ts:43`)로 자른다. 즉 **범위 상한은 설정으로 우연히 막혀 있다.** 진짜 위험은 **응답 크기 상한**이다 — 공개 RPC 는 보통 "결과 10,000건 초과" 또는 "응답이 너무 큼"으로 거절한다. 범위가 500 이라도 활발한 컨트랙트면 걸린다.

거절되면 어댑터는 오류를 그대로 던지고 → `IndexerService.tick()` 의 `finally` 가 `running` 만 풀 뿐 아무 완화가 없다(`indexer.service.ts:81-140`). **매 틱 같은 범위를 같은 크기로 재시도하며 영원히 실패한다.** 커서는 전진하지 않는다.

또 `INDEXER_START_BLOCK` 이 Amoy 배포 블록(47,108,374)으로 설정돼 있어도, 인덱서가 며칠 멈춘 뒤 재기동하면 밀린 구간을 500씩 따라잡는 동안 레이트리밋에 걸릴 확률이 누적된다.

**수정 방향** 어댑터 안에서 **실패 시 범위 반분 재귀**를 한다. 호출자를 고치지 않고, 범위 정책이 체인의 사정이라는 사실을 어댑터가 흡수한다.
```ts
/** 공개 RPC 는 응답 건수 상한으로 getLogs 를 거절한다. 범위를 반으로 접어 다시 묻는다 —
 *  실패한 범위를 같은 크기로 재시도하면 인덱서 커서가 영구히 멈춘다. */
private async getLogsSplit(from: bigint, to: bigint, addresses: readonly string[]): Promise<Log[]> {
  try {
    return await this.provider.getLogs({ address: [...addresses], fromBlock: Number(from), toBlock: Number(to) });
  } catch (error) {
    if (from >= to) throw error;                    // 한 블록도 못 읽으면 진짜 장애다
    const mid = from + (to - from) / 2n;
    this.logger.warn(`eth_getLogs 범위 축소 ${from}~${to} → ${from}~${mid}, ${mid + 1n}~${to}`);
    const [a, b] = await Promise.all([
      this.getLogsSplit(from, mid, addresses),
      this.getLogsSplit(mid + 1n, to, addresses),
    ]);
    return [...a, ...b];
  }
}
```
⚠️ 이 재귀는 **오류 종류를 가리지 않고** 반분한다. 노드 다운이면 무의미한 재시도가 log2(500)≈9단계 × 2^9 회 발생한다. 실전에서는 `SERVER_ERROR`/`UNKNOWN_ERROR` 로 한정하거나 깊이 상한(예: 4)을 두어야 한다. 두 가지 안을 다 제시하니 팀이 고른다.

**확인 수준** — 코드는 확정. Amoy 공개 RPC 의 실제 상한값은 **미검증(추정)**.

---

## CHN-10 🟠 `previewOdds` 가 선택지당 1콜 — 목록 한 페이지가 `eth_call` 수십 건

**위치** `chain.port.ts:120-125` (포트 모양) · 소비 `betting-events.service.ts:170-187`

**문제** `fetchOdds` 는 `rows.flatMap(row => row.options.map(...))` 로 **이벤트 × 선택지**만큼 `previewOdds` 를 부른다. 목록 20건 × 선택지 3개면 `eth_call` 60건 + `eth_blockNumber` 1건이 `batchMaxCount:100` 안에 들어가 **한 POST** 로 나간다.

공개 Amoy RPC 중 배치 크기를 10~20으로 제한하는 곳이 흔하고, 그러면 배치 전체가 거절된다. 거절되면 `:193-201` 의 catch 가 `ODDS_UNREACHABLE` 을 돌려주므로 **장애는 아니지만 목록의 배당률이 통째로 사라진다.** 사용자에게는 "배당률이 안 나온다"로 보이고 원인은 로그 한 줄뿐이다.

이것은 어댑터가 아니라 **포트 모양의 문제**다. 포트가 단건 조회만 제공하니 호출자가 N번 부를 수밖에 없다.

**수정 방향** 두 갈래를 제시한다.
1. **어댑터에서 배치 크기를 낮춘다** (최소 변경): `new JsonRpcProvider(rpcUrl, chainId, { staticNetwork: true, batchMaxCount: 10 })`. 포트는 안 바뀌고 요청이 여러 POST 로 쪼개진다. 대가는 왕복 횟수.
2. **포트에 묶음 조회를 추가한다**: `previewOddsBatch(marketAddress, queries: {eventId, optionIndex}[], blockTag): Promise<PreviewOdds[]>`. 근본적이지만 컨트랙트에 묶음 view 가 없어 어댑터가 여전히 N콜을 한다 — **모양만 바뀌고 실익이 없다.** 실익을 내려면 컨트랙트에 `previewOddsMany` 를 추가하거나 Multicall3 를 쓰는 블록체인 파트 작업이 필요하다(§C).

지금 단계에서는 1번을 권한다.

**확인 수준** — 코드로 확정. 공개 RPC 의 배치 상한은 **추정**.

---

## CHN-11 🟠 `getTransactionReceipt` 소비처가 릴레이어 하나뿐 — 인출·충전은 "브로드캐스트는 됐는데 온체인 revert" 를 감지할 수단이 없다

**위치** `relayer-tx.port.ts:151` (선언) · 유일한 소비처 `relayer/relayer.service.ts:213`

**문제** 영수증 조회가 `RelayerTxPort` 에만 있다. 관리자 경로(`AdminTxPort`)에는 아예 없고, 인출은 같은 포트를 쓰지만 부르지 않는다.

- **인출(WD-04)**: `withdrawFor` 가 브로드캐스트에 성공하면 줄은 `REQUESTED` + `txHash` 로 남는다. 그 tx 가 온체인에서 `status: 0` 으로 revert 하면 `Withdrawn` 로그가 없으므로 인덱서가 손대지 않고, `recoverStrandedWithdrawals` 는 `txHash: null` 조건(`withdrawals.service.ts:405`)에 걸려 **후보로도 안 잡힌다.** 그 줄은 표시 잔액이 깎인 채 영구히 `REQUESTED` 다.
- **충전(PT-02)**: `broadcast()` 성공 후 온체인 revert 면 `Transfer` 로그가 없어 확정(S15P21A503-358)이 통과하지 않는다. `CHARGE_REMINT_AFTER_MINUTES` 뒤 같은 서명본을 재브로드캐스트하는데, **같은 tx 는 같은 이유로 또 revert 한다.** 무한 재시도다. (실제 revert 사유는 `NotMinter` 정도이므로 발생 확률은 낮지만, 발생하면 자가 복구가 없다.)

**수정 방향** `getTransactionReceipt` 를 `RelayerTxPort` 에서 떼어 **양쪽이 쓰는 조회 포트(`ChainPort`)로 옮긴다.** 영수증 조회는 지갑도 서명도 필요 없는 순수 읽기라 원래 `ChainPort` 자리다.

```ts
// chain.port.ts 로 이동
/**
 * 전송된 트랜잭션의 채굴 영수증을 조회한다.
 *
 * ⚠️ `null` 은 **"안 나갔다"가 아니다.** 아직 안 채굴됐거나, 로드밸런싱된 공개 RPC 에서
 * 그 tx 를 못 본 노드에 걸렸을 수도 있다(.env.example:175-179). 판정 근거로 단독 사용 금지.
 */
getTransactionReceipt(txHash: string): Promise<ChainTxReceipt | null>;
```
`RelayerTxPort` 에서 제거하면 `relayer.service.ts:213` 은 `ChainPort` 주입으로 바꾼다(이미 `ChainModule` 을 가져올 수 있다). `ChainTxReceipt` 타입도 `chain.port.ts` 로 옮긴다. 이렇게 하면 인출 복구 루틴이 `txHash` 가 있는 줄도 훑을 수 있게 되고(§C 의 인출 도메인 작업), 충전 확정 판정도 revert 를 구분할 근거가 생긴다.

**영향 범위** WD-04 🟠, PT-02 🟠.

**확인 수준** — 코드·소비처 전수 검색으로 확정.

---

## CHN-12 🟠 mock 어댑터가 `mapEthersError` 를 **통과하지 않는다** — 오분류를 어떤 테스트도 잡을 수 없다

**위치** `mock-admin-tx.adapter.ts:70-81, 184-187` · `mock-relayer-tx.adapter.ts:58-60, 108-111`

**문제** mock 은 테스트가 지정한 **이미 분류된** 실패를 그대로 던진다.
```ts
failNext(failure: AdminTxFailure): void { this.nextFailure = failure; }      // :70
...
if (failure !== null) return Promise.reject(new AdminTxError(failure));       // :187
```
즉 mock 은 *"ethers 오류가 어떻게 실패 타입으로 바뀌는가"* 를 한 번도 실행하지 않는다. 그 변환은 `mapEthersError` 하나에만 있고, 그것을 검증하는 유일한 자리인 `rpc-admin-tx.adapter.spec.ts:66-71` 은 **오분류를 정답으로 못 박고 있다.**

결과: `withdrawals.service.spec.ts:477,516` · `betting-events.service.spec.ts:399,426` · `charge-mint.worker.spec.ts` 는 `CHAIN_UNREACHABLE` 을 넣고 "보수적으로 처리한다"를 확인하며 전부 통과하지만, **실전에서 그 자리에 오는 값은 `REVERTED`** 다. 다섯 개의 🔴 가 전 계층 초록불 아래에서 살아 있는 이유가 정확히 이것이다.

**mock 이 실제 어댑터와 다른 실패 모드를 흉내 내는 지점 (전수)**

| 항목 | mock | 실제 | 판정 |
|---|---|---|---|
| 실패 생성 | 분류된 값 주입 | `mapEthersError` 통과 | 🟠 **거짓 안심의 근원** |
| `detail` | 항상 `undefined` (`new AdminTxError(failure)`) | 항상 채워짐 | 🟡 `detail` 을 쓰는 응답 경로가 mock 에서 미검증 |
| `signMint` 실패 후 논스 | 아무 일 없음 | `signer.reset()` (`:280`) | 🟡 논스 회복 동작이 mock 에 없음 |
| `broadcast` 재브로드캐스트 | `markMined` 로 흡수 (`:175`) | `isAlreadyBroadcast` 문자열 검사 (`:301`) | ✅ 결말이 같다 |
| `MockRelayerTxAdapter.getTransactionReceipt` | `nextFailure` 를 **소비한다** (`:136-138`) | 전송과 조회는 별개 | 🟡 `failNext` 한 번이 전송 대신 조회를 실패시키는 순서 의존 |
| 기본 영수증 | 보낸 tx 마다 `status:1` 자동 등록 (`:121-126`) | 채굴 전이면 `null` | 🟡 "멤풀 대기"가 기본이 아니라 예외라, `recoverStaleSubmittedBatches` 의 정상 경로가 덜 밟힌다 |
| `MockChainAdapter.getEvents` | 주소 빈 배열 처리 없음 | `addresses.length === 0` → `[]` (`:218`) | 🔵 무해 |
| `MockChainAdapter.previewOdds` | 인자 3개 (`blockTag` 미선언, `:128-132`) | 인자 4개 | ✅ 의도적이고 주석에 이유 있음 |
| `MockFinalityAdapter.check` | 인자 0개, 기본 `FINAL` | 3인자 판정 | ✅ 의도적. 다만 **기본 `FINAL`** 이라 `UNKNOWN`/`REORGED` 경로는 명시 주입 없이는 안 밟힌다 |

**프로덕션 경로 혼입 가능성 — 없다고 판단한다.** `CHAIN_ADAPTER: z.enum(['mock','rpc'])`(`env.schema.ts:15`)이 **기본값 없는 필수 enum** 이라, 오타(`RPC`, `Rpc`)는 부팅 시 zod 가 막는다. 네 모듈 전부 `!== 'rpc'` → mock 이라는 fail-open 분기이지만(CHN-16), enum 이 앞에서 막으므로 현재는 실현되지 않는다.

**수정 방향**
1. `rpc-admin-tx.adapter.spec.ts:66-71` 과 `rpc-relayer-tx.adapter.spec.ts:27-32` 를 CHN-06 의 새 계약으로 뒤집는다. **여기가 유일한 방어선이므로 케이스를 늘린다** — `{code:'ECONNREFUSED', syscall:'connect'}`, `{code:'ECONNRESET', message:'socket hang up'}`, `{code:'UNKNOWN_ERROR', shortMessage:'could not coalesce error'}`, `{code:'CALL_EXCEPTION', data:'0x1234abcd'}`(→REVERTED), `{code:'CALL_EXCEPTION', shortMessage:'missing revert data'}`(→UNKNOWN).
2. mock 에 `failNextRaw(error: unknown)` 을 추가해 **원본 모양의 오류를 `mapEthersError` 에 통과시키는** 경로를 만든다. 그래야 서비스 스펙이 실제 분류를 밟는다.
```ts
/** 원본 ethers/Node 오류 모양을 그대로 넣어 실제 어댑터와 **같은 분류기**를 태운다.
 *  failNext(분류된 값)만 있으면 mapEthersError 의 오분류를 어떤 테스트도 잡지 못한다. */
failNextRaw(error: unknown): void { this.nextRawError = error; }
```
3. `MockFinalityAdapter` 기본 `FINAL` 은 유지하되(로컬 개발 이유가 타당하다), 확정 경로 스펙이 `UNKNOWN`·`REORGED` 를 명시적으로 심는지 확인이 필요하다 — 이는 인덱서 영역이라 §C.

**확인 수준** — 코드로 확정.

---

## CHN-13 🟡 `toJsonSafeArgs` 가 최상위 bigint 만 문자열화한다

**위치** `rpc-chain.adapter.ts:52-63`

```ts
parsed.fragment.inputs.forEach((input, i) => {
  const value: unknown = parsed.args[i];
  args[input.name] = typeof value === 'bigint' ? value.toString() : value;   // :59
});
```

**현재는 살아 있는 버그가 아니다.** `watched-events.ts:42-57` 의 9개 이벤트 인자는 전부 `uint256`/`uint8`/`uint64`/`address`/`bytes32` 스칼라다. 튜플·배열 인자가 없다.

**위험** 이벤트가 하나라도 배열/튜플 인자를 가지면 ethers `Result` 안의 중첩 bigint 가 그대로 남아 `chainEvent.args`(Prisma `Json`) 직렬화에서 던진다. 그 시점은 인덱서의 `$transaction` 안(`indexer.service.ts:111-130`)이라 **그 틱 전체가 롤백되고 커서가 안 나간다.** 조용한 오작동이 아니라 정지다.

**수정 방향**
```ts
/** 중첩 bigint 까지 문자열로 내린다. ethers Result 는 배열이면서 이름 속성도 갖는데,
 *  Prisma 의 Json 은 bigint 를 모른다 — 배열/튜플 인자를 가진 이벤트가 하나만 추가돼도 터진다. */
function toJsonSafe(value: unknown): unknown {
  if (typeof value === 'bigint') return value.toString();
  if (Array.isArray(value)) return value.map(toJsonSafe);
  return value;
}
```
`forEach` 안에서 `args[input.name] = toJsonSafe(value)` 로 바꾼다. 5줄이고 예상에 근거한 유연성이 아니라 **직렬화 계약의 완성**이다.

**확인 수준** — 코드로 확정. 현재 이벤트 목록으로는 재현 불가.

---

## CHN-14 🟡 프로바이더 넷이 각자 생성되고, `close()` 를 아무도 부르지 않는다

**위치** `rpc-chain.adapter.ts:104-106` (`close()` 정의) · 호출처 없음(전수 검색 결과 `provider.destroy()` 는 이 한 줄뿐)

`CHAIN_ADAPTER=rpc` 면 `JsonRpcProvider` 인스턴스가 **넷** 생긴다(chain / admin-tx / relayer-tx / finality). 같은 URL 에 커넥션 풀이 넷이고, 어느 모듈도 `OnModuleDestroy` 를 구현하지 않아 앱 종료 시 정리되지 않는다.

`polling: false` 가 기본이고 이벤트 리스너를 안 붙이므로 타이머가 돌지는 않는다 — 즉 **현재는 무해**하다. 다만 `RpcChainAdapter.close()` 는 **호출되지 않는 죽은 API** 다. 규칙 2-3 에 따라 여기서는 **보고만 하고 지우지 않는다.**

**수정 방향** (선택) 네 모듈이 프로바이더를 공유하도록 `CHAIN_PROVIDER` DI 토큰을 하나 두고 `useFactory` + `OnModuleDestroy` 로 정리한다. 다만 릴레이어만 `cacheTimeout: -1` 을 쓰므로(CHN-18) 공유하려면 그 차이를 먼저 정리해야 한다. **지금 고칠 필요는 없다고 판단한다.**

---

## CHN-15 🟡 `ports-only-no-adapter-import` 규칙이 `src/relayer/` 를 덮지 않는다

**위치** `be/.dependency-cruiser.cjs:30-36`

```js
{
  name: 'ports-only-no-adapter-import',
  from: { path: '^src/(modules|indexer)/' },      // ← relayer 가 없다
  to:   { path: '^src/clients/.+/adapters/' },
}
```
`be/src/clients/README.md:6` 은 *"`modules/`, `relayer/`, `indexer/` 에서 `clients/*/adapters/` 를 직접 import 하는 것은 금지"* 라고 **세 곳**을 적었는데, 규칙은 두 곳만 검사한다.

**실제로 뚫려 있다** — `src/relayer/relayer.service.spec.ts:4` 가 `MockRelayerTxAdapter` 를 직접 import 한다. 스펙 파일이라 실질 위험은 낮지만, **규칙이 문서보다 좁다는 사실 자체가 위험**이다. 프로덕션 파일이 같은 import 를 해도 CI 가 통과한다.

`src/balance/` 는 `balance-must-stay-leaf`(`:24-29`)가 `^src/(modules|indexer|relayer|clients)/` 전체를 막고 있어 별도 조치가 필요 없다.

**수정 방향**
```js
from: { path: '^src/(modules|indexer|relayer)/' },
```
한 단어 추가다. 다만 이 변경만 하면 `relayer.service.spec.ts:4` 가 즉시 규칙 위반이 된다. 스펙에서 adapter 를 직접 쓰는 것은 정당하므로 `pathNot: '\\.spec\\.ts$'` 를 함께 넣거나, `depcruise src` 대상에서 spec 을 빼야 한다. **두 가지 안을 다 제시하니 팀이 고른다** — 전자는 프로덕션만 막고, 후자는 규칙을 단순하게 유지한다.

`.dependency-cruiser.cjs` 는 인프라/BE 공용 설정이라 요청 범위 밖일 수 있다. 보고만 한다.

**확인 수준** — 설정·전수 import 검색으로 확정. `pnpm depcruise` 는 **실행하지 않았다**(읽기 전용 제약).

---

## CHN-16 🟡 네 모듈이 전부 `!== 'rpc'` → mock 이라는 fail-open 분기다

**위치** `chain.module.ts:34,58` · `admin-tx.module.ts:23` · `relayer-tx.module.ts:23` · `finality.module.ts:26`

현재는 `z.enum(['mock','rpc'])`(`env.schema.ts:15`)가 앞에서 막아 안전하다. 그러나 언젠가 세 번째 값(예: `'fork'`, `'http'`)이 enum 에 추가되면 **네 모듈이 동시에 조용히 mock 으로 떨어진다.** 실체인에 붙어야 할 프로덕션이 가짜 어댑터로 뜨고, 부팅 로그의 `관리자 전송 계정 …`(`admin-tx.module.ts:56-58`) 한 줄도 안 나온다.

**수정 방향** 분기를 `=== 'mock'` 로 뒤집고 그 외는 던진다.
```ts
const adapter = config.get('CHAIN_ADAPTER', { infer: true });
if (adapter === 'mock') return new MockChainAdapter();
if (adapter !== 'rpc') throw new Error(`알 수 없는 CHAIN_ADAPTER: ${adapter}`);
```
네 파일에 같은 형태다. 저비용이고, 실패 방향을 "가짜로 조용히"에서 "부팅 실패"로 바꾼다.

---

## CHN-17 🔵 `Number(bigint)` 축소 변환이 세 곳에 있다

`rpc-chain.adapter.ts:178` (`blockTag: Number(blockTag)`), `:233-234` (`fromBlock`/`toBlock`). Amoy 블록 47,108,374 는 `Number.MAX_SAFE_INTEGER` 에 한참 못 미쳐 **현재 문제 없다.** ethers 의 `BlockTag` 는 `bigint` 도 받으므로 굳이 좁힐 이유가 없다는 점만 적어 둔다.

## CHN-18 🔵 `cacheTimeout` 설정이 어댑터마다 다르다

`rpc-relayer-tx.adapter.ts:123` 만 `cacheTimeout: -1`, 나머지 셋은 ethers 기본 250ms(`abstract-provider.ts:428`). 이유를 적은 주석이 없다. 250ms 캐시는 폴링 주기(3초)에 비해 짧아 실害는 없지만, **왜 릴레이어만 다른지**가 코드에서 사라졌다. 주석 한 줄이 필요하다.

---

# B. 확인했으나 문제 없음

| 항목 | 확인 내용 |
|---|---|
| **`isAlreadyBroadcast` 문자열 검사** (`rpc-admin-tx.adapter.ts:125-137`) | 옳다. `getRpcError` 는 `already known` 을 어느 패턴에도 못 맞춰 `UNKNOWN_ERROR` 로 만들고(`provider-jsonrpc.ts:1086`), 그 `message` 에 노드 원문 JSON 이 통째로 들어간다(`utils/errors.ts:679-686` 의 `details.push(key + "=" + stringify(value))`). 따라서 `message.includes('already known')` 이 실제로 걸린다. 주석 `:117-119` 의 설명도 소스와 일치한다 |
| **`signMint` 의 `increment()` 선행** (`:252-253`) | `NonceManager.sendTransaction`(`signer-noncemanager.ts:75-85`)의 순서를 정확히 재현했다. `signTransaction` 이 논스를 배정하지 않고 위임만 한다는 주석(`:230-233`)도 소스(`:87-89`)와 일치한다 |
| **`decideFinality` 순수 함수 분리** (`finality.decision.ts`) | 판정 규칙이 한 곳뿐이고 mock 이 규칙을 복제하지 않는다(`mock-finality.adapter.ts:10-12`). 이 폴더에서 가장 잘 된 설계다. 해시 대소문자 무시(`:44`)도 옳다 |
| **`FinalityPort` 가 `UNKNOWN` 하나로 세 원인을 뭉치는 것** | 의도적이고 옳다. 세 원인(다른 체인 / 블록 없음 / 조회 실패) 모두 호출자가 할 일이 "다음 틱에 다시 본다"로 같다. `rpc-finality.adapter.ts:34-42` 표가 그것을 명시한다. **이 포트가 나머지 셋이 따라야 할 본보기다** — 실패를 예외로 던지지 않고 판정값으로 돌려주며, "모른다"를 1급 값으로 갖는다 |
| **`previewOdds` 가 `blockTag` 를 기본값 없이 강제** | `chain.port.ts:105-110` 의 근거가 타당하고 두 호출자 모두 `getLatestBlockNumber()` 를 먼저 잡아 넘긴다(`bets.service.ts:190-195`, `betting-events.service.ts:168-180`) |
| **`previewOdds`·`getEvents` 오류의 호출자 처리** | `betting-events.service.ts:193-201` → `ODDS_UNREACHABLE` 센티널, `bets.service.ts:234` → catch. 배당률 조회 실패가 목록 API 를 죽이지 않는다 |
| **ABI 동결 스펙** | `rpc-chain.adapter.spec.ts` 의 topic0 9종 고정 + 커밋된 `contracts/abi/*.json` 대조, `rpc-admin-tx.adapter.spec.ts:23-50` 의 셀렉터 고정. `contracts/deployments/80002.json` 의 실제 배포 ABI 와 `RELAYER_FUNCTIONS`·`ADMIN_FUNCTIONS`·`NONCE_VIEW_ABI`·`PREVIEW_ODDS_ABI` 를 눈으로 대조했고 **모두 일치**한다 (`withdrawFor(address,uint256,uint256,uint64,bytes)`, `previewOdds(uint256,uint8)→(bool,uint256,uint256)`, `isNonceUsed(address,uint256)→bool`) |
| **`WithdrawParam.account` 이름** | 배포 ABI 의 파라미터 이름이 `account` 임을 확인했다. 포트 주석(`relayer-tx.port.ts:56-57`)의 경고가 정확하다 |
| **관리자/릴레이어 키 분리 강제** | `env.schema.ts:204-214` 의 refine 이 같은 계정을 부팅에서 막는다. 논스 경합 근거도 맞다 |
| **`toJsonSafeArgs` 가 `parsed.args[i]` 를 인덱스로 읽는 것** | 이름 접근(`parsed.args[name]`) 대신 인덱스를 쓰므로 익명 파라미터에도 안전하다 |
| **`CHAIN_ADAPTER` 를 세 포트가 공유** | `clients/README.md:124-125` 의 근거("목으로 읽고 실체인에 쓴다"는 조합 차단)가 타당하고 실제로 네 모듈이 같은 키를 본다 |

---

# C. 다른 영역에 넘길 의심점

1. **RLY-02 는 이 폴더의 수정만으로 낫지 않는다.** `relayer.service.ts:604-618` 은 `catch (error)` 에서 **`failure` 를 아예 보지 않고** 무조건 `failBatchAndRestoreBets` 를 부른다. `UNKNOWN` 을 만들어 줘도 릴레이어가 안 읽으면 소용없다. → 릴레이어 파트: `error instanceof RelayerTxError && !CERTAIN_FAILURE.has(error.failure)` 일 때는 배치를 `FAILED` 로 내리지 말고 `SUBMITTED`(txHash 없음) 또는 새 상태로 두어, `RELAYER_EXPIRY_MARGIN_SECONDS`(기본 10초) 창에서 예약이 풀리지 않게 해야 한다.

2. **인출 복구 루틴이 `txHash` 있는 줄을 안 훑는다.** `withdrawals.service.ts:405` 의 `txHash: null` 조건 때문에 "브로드캐스트는 됐는데 온체인 revert" 인 줄이 영구 잔류한다(CHN-11). CHN-11 의 `getTransactionReceipt` 이관이 끝나면 그 줄도 훑을 수 있다. → 인출 도메인.

3. **`isNonceUsed('pending')` 단독 판정의 로드밸런싱 위험.** CHN-04 를 고쳐도 공개 Amoy RPC 는 노드마다 pending 이 다르다(`.env.example:175-179` 가 같은 함정을 이미 기록). 복구 확정 조건을 "연속 두 틱 false" 로 올릴지, 영수증 조회를 병행할지는 인출 도메인의 판단이다.

4. **`MockFinalityAdapter` 기본 `FINAL` 아래에서 `UNKNOWN`·`REORGED` 경로가 충분히 밟히는지.** `mint-finality.service.ts:178` 의 세 분기가 스펙에서 명시 주입으로 커버되는지 확인이 필요하다. → 인덱서/충전 확정.

5. **`previewOdds` 묶음 조회의 온체인 지원.** CHN-10 의 근본 해법은 컨트랙트에 묶음 view 를 추가하거나 Multicall3 를 쓰는 것이다. → 블록체인 파트.

6. **`.dependency-cruiser.cjs` 규칙 확장** (CHN-15) — BE/인프라 공용 설정이라 별도 합의가 필요하다.

7. **`env.schema.ts:141-146` 주석 정정.** *"그 답이 판정을 확정한다 … 틀려도 조용한 오작동으로 이어지지 않는다"* 는 CHN-04 가 고쳐지기 전까지 사실이 아니다. `charge-mint.worker.ts:40-42` 의 표 중 `REVERTED | estimateGas — 서명 전 | 안 갔다` 행도 broadcast 경로를 반영하도록 고쳐야 한다(CHN-03). → 문서·주석 갱신.

---

# D. 부록 — ethers 6.17.0 오류 신호 ↔ 우리 실패 타입 매핑 제안표

**결론부터: 분류는 가능하다. 단 "갔는지 여부"는 일부 경우에 원리적으로 알 수 없고, 그 자리에 `UNKNOWN` 이 필요하다.**

| # | 실제 상황 | 도달 경로 (ethers 소스) | `error.code` | `shortMessage` / 판별 신호 | 현재 | 제안 | 근거 수준 |
|---|---|---|---|---|---|---|---|
| 1 | 노드 프로세스 다운·포트 닫힘 | `geturl.ts:122` → 원본 Node Error 그대로 | `ECONNREFUSED` (+`syscall:'connect'`) | 없음 (`message`: `connect ECONNREFUSED …`) | 🔴 `REVERTED` | `CHAIN_UNREACHABLE` (연결 미성립 = 확실히 안 감) | 경로 확정 / 코드 문자열 Node 표준 |
| 2 | **노드가 tx 를 받은 뒤 소켓 절단** | 같음 | `ECONNRESET` | `message`: `socket hang up` | 🔴 `REVERTED` | **`UNKNOWN`** ← 갔는지 알 수 없다 | 경로 확정 / 코드 추정 |
| 3 | DNS 실패 | 같음 | `ENOTFOUND`·`EAI_AGAIN` | — | 🔴 `REVERTED` | `CHAIN_UNREACHABLE` | `.env.example:169` 이 실사례 기록 |
| 4 | TCP 레벨 타임아웃 | 같음 | `ETIMEDOUT` | — | 🔴 `REVERTED` | **`UNKNOWN`** | 경로 확정 / 코드 추정 |
| 5 | ethers 요청 타임아웃(5분) | `geturl.ts:65-66 makeError("request timeout","TIMEOUT")` | `TIMEOUT` | `request timeout` | ✅ `CHAIN_UNREACHABLE` | `UNKNOWN` 이 더 정확 (전송 후 타임아웃 가능) | 확정 |
| 6 | HTTP 4xx/5xx | `fetch.ts:949 assert(false, …, "SERVER_ERROR")` | `SERVER_ERROR` | `server response N …` | ✅ `CHAIN_UNREACHABLE` | 유지 | 확정 |
| 7 | HTTP 429 12회 소진 | `fetch.ts:496-498` → 599 → `assertOk` | `SERVER_ERROR` | `CLIENT ESCALATED SERVER ERROR` | ✅ `CHAIN_UNREACHABLE` | 유지 | 확정 |
| 8 | 응답이 JSON 이 아님 | `fetch.ts:831 assert(false, …, "UNSUPPORTED_OPERATION")` | `UNSUPPORTED_OPERATION` | `response body is not valid JSON` | 🔴 `REVERTED` | `UNKNOWN` | 확정 |
| 9 | JSON-RPC 응답에 해당 id 없음 | `provider-jsonrpc.ts:561` | `BAD_DATA` | `missing response for request` | 🔴 `REVERTED` | `UNKNOWN` | 확정 |
| 10 | **`eth_estimateGas`/`eth_call` 의 진짜 revert** | `provider-jsonrpc.ts:1012-1023` → `abi-coder.ts:118` | `CALL_EXCEPTION` | **`error.data` 가 0x hex** (커스텀 에러 셀렉터). `reason`/`revert` 도 채워질 수 있음 | ✅ `REVERTED` | 유지 — **단 `data` 존재로 조건화** | 확정 |
| 11 | **같은 두 메서드의 revert 아닌 오류** (레이트리밋 `-32005`, `header not found`, 노드 내부 오류) | 같은 경로. `spelunkData` 가 `null` 이라 `data` 미첨부 | `CALL_EXCEPTION` | **`missing revert data`, `reason === null`, `error.data` 없음** | 🔴 `REVERTED` | **`UNKNOWN`** ← CHN-02 | 소스 확정 / Amoy 응답 형태는 추정 |
| 12 | `eth_estimateGas` 의 insufficient funds | `provider-jsonrpc.ts:1001` | `INSUFFICIENT_FUNDS` | `insufficient funds` | ✅ `INSUFFICIENT_GAS_FUNDS` | 유지 | 확정 |
| 13 | `eth_sendRawTransaction` insufficient funds / base fee 초과 | `provider-jsonrpc.ts:1052` | `INSUFFICIENT_FUNDS` | `insufficient funds for intrinsic transaction cost` | ✅ | 유지 | 확정 |
| 14 | `nonce too low` (채굴됨 or 남이 가져감) | `:1006, :1058` | `NONCE_EXPIRED` | `nonce has already been used` | ✅ `NONCE_CONFLICT` | 유지 (`broadcast()` 는 흡수) | 확정 |
| 15 | `replacement transaction underpriced` | `:1063` | `REPLACEMENT_UNDERPRICED` | `replacement fee too low` | ✅ `NONCE_CONFLICT` | 유지 | 확정 |
| 16 | 그 외 모든 `eth_sendRawTransaction` 노드 오류 (`already known`, `transaction underpriced`, `intrinsic gas too low`, `max fee per gas less than block base fee`) | `provider-jsonrpc.ts:1086` | `UNKNOWN_ERROR` | `could not coalesce error` + `message` 에 노드 원문 JSON | 🔴 `REVERTED` | **`UNKNOWN`** (`send()` 는 `already known` 만 별도 흡수 권장) | 확정 |
| 17 | `broadcastTransaction` 해시 불일치 | `abstract-provider.ts:1146 throw new Error("@TODO: …")` | **없음** | `@TODO: the returned hash did not match` | 🔴 `REVERTED` | **`UNKNOWN`** (tx 는 이미 나갔다) | 확정 |
| 18 | 동반 `getBlockNumber()` 실패로 broadcast 가 throw | `abstract-provider.ts:1135-1142` + `properties.ts:35 Promise.all` | 위 어느 것이든 | — | 🔴 `REVERTED` | **`UNKNOWN`** ← CHN-03 | 확정 |
| 19 | `provider.destroy()` 후 호출 | `provider-jsonrpc.ts:552,1108` | `UNSUPPORTED_OPERATION` | `provider destroyed; cancelled request` | 🔴 `REVERTED` | `UNKNOWN` | 확정 |
| 20 | 요청 취소 | `fetch.ts:158`, `geturl.ts:61` | `CANCELLED` | `cancelled` | 🔴 `REVERTED` | `UNKNOWN` | 확정 |

**분류 가능한 신호의 요약**
- `error.code` 는 두 세계가 섞여 있다 — ethers `ErrorCode` 16종(`utils/errors.ts:133-154`)과 **Node 소켓 코드**(`E[A-Z]+` 꼴, `syscall` 속성 동반). `switch` 하나로 다루려면 Node 쪽을 먼저 걸러야 한다.
- `CALL_EXCEPTION` 은 **혼자서는 아무 정보가 없다.** `error.data` 가 hex 문자열인지 여부가 유일한 판별자다.
- `UNKNOWN_ERROR` 는 노드 원문을 `error.message`(와 `error.error`)에 싣는다. 문자열 검사가 불가피하고, 이미 `isAlreadyBroadcast` 가 그 방식을 쓰고 있다.
- **"tx 가 노드에 도달했는가"는 어떤 신호로도 알 수 없다** — #2, #4, #16, #17, #18. 그래서 `UNKNOWN` 이 필요하다.

---

# E. 부록 — 포트 함수 전수표

| 포트 | 함수 (선언 위치) | 시그니처 | 호출자 | 실패 타입 | `blockTag` | 비고 |
|---|---|---|---|---|---|---|
| `ChainPort` | `getLatestBlockNumber` (`chain.port.ts:59`) | `() => Promise<bigint>` | `indexer.service.ts:91`, `bets.service.ts:190`, `betting-events.service.ts:168` | **없음** (raw ethers 오류가 그대로 샌다) | 해당 없음 | 🟠 포트가 실패를 정의하지 않아 호출자가 ethers 예외를 받는다 |
| | `getEvents` (`:69`) | `(from: bigint, to: bigint, addresses) => Promise<NormalizedChainEvent[]>` | `indexer.service.ts:105` | **없음** | 인자 자체가 범위 | CHN-09 범위 분할 없음 |
| | `isNonceUsed` (`:96`) | `(market, account, nonce: string) => Promise<boolean>` | `withdrawals.service.ts:425` | **없음** | 🔴 **없다** | CHN-04 |
| | `previewOdds` (`:120`) | `(market, eventId, optionIndex, blockTag: bigint) => Promise<PreviewOdds>` | `bets.service.ts:191`, `betting-events.service.ts:174` | **없음** | ✅ 필수 인자 | CHN-10 (N콜) |
| `AdminTxPort` | `createEvent` (`admin-tx.port.ts:66`) | `(params) => Promise<SentTx>` | `betting-events.service.ts:237` | `AdminTxError` 4종 | — | EVT-01 |
| | `settle` (`:75`) | `(eventId, winningOption) => Promise<SentTx>` | `betting-events.service.ts:500` | 〃 | — | |
| | `cancel` (`:83`) | `(eventId) => Promise<SentTx>` | `betting-events.service.ts:527` | 〃 | — | |
| | `signMint` (`:117`) | `(to, amount) => Promise<SignedTx>` | `charge-mint.worker.ts:270` | 〃 | — | 논스 소비. 실패 시 `reset()` |
| | `broadcast` (`:137`) | `(rawTx) => Promise<void>` | `charge-mint.worker.ts:209, 293` | 〃 | — | 🔴 CHN-03. `void` 라 **결과를 못 돌려준다** |
| `RelayerTxPort` | `placeBetBatch` (`relayer-tx.port.ts:102`) | `(requests[]) => Promise<SentTx>` | `relayer.service.ts:584` | `RelayerTxError` 4종 | — | 호출자가 `failure` 를 안 본다 (§C 1) |
| | `claimFor` (`:124`) | `(ClaimParam) => Promise<SentTx>` | `claims.service.ts:219` | 〃 | — | 되돌림이 정상 결과인 유일한 경로 |
| | `withdrawFor` (`:143`) | `(WithdrawParam) => Promise<SentTx>` | `withdrawals.service.ts:257` | 〃 | — | WD-02 |
| | `getTransactionReceipt` (`:151`) | `(txHash) => Promise<ChainTxReceipt \| null>` | `relayer.service.ts:213` | 〃 (`rpc-relayer-tx.adapter.ts:263-265`) | 없음 (`latest` 고정) | 🟠 CHN-11 — 포트 위치가 틀렸다 |
| `FinalityPort` | `check` (`finality.port.ts:44`) | `(chainId, blockNumber, blockHash) => Promise<Finality>` | `mint-finality.service.ts:178` | **예외 없음** — `'UNKNOWN'` 판정값으로 돌려준다 | 인자가 블록 자체 | ✅ 이 폴더에서 유일하게 "모른다"를 1급으로 다룬다 |

**포트가 어댑터 구현 세부를 새게 하는가 — 두 곳에서 샌다.**
1. `ChainPort` 네 함수 모두 **실패 타입이 없다.** 실패하면 ethers 예외(`CALL_EXCEPTION`, `ECONNREFUSED` …)가 포트 경계를 그대로 넘어 호출자에게 간다. `clients/README.md:111` 은 *"ethers 에러는 밖으로 새지 않는다"* 라고 적었지만 **그 문장은 쓰기 포트 둘에만 해당한다.** 지금은 호출자들이 전부 catch 로 삼켜 무해하지만(§B), `withdrawals.service.ts:449` 의 `String(error)` 로그에 ethers 내부가 그대로 찍힌다.
2. `ChainTxReceipt.status: number` 가 EVM 의 `1/0` 을 그대로 노출한다. `'SUCCESS' | 'REVERTED'` 로 정규화하는 것이 포트답지만, 소비처가 하나뿐이라 지금 바꿀 이유는 약하다(규칙 2-2). **보고만 한다.**

---

# 우선순위 제안

| 순서 | 항목 | 이유 |
|---|---|---|
| 1 | **CHN-06 + CHN-01 + CHN-02 + CHN-03** (한 묶음) | `mapEthersError` 한 함수를 고치면 PT-01·WD-02·EVT-01 이 **호출자 수정 없이** 함께 낫는다. 스펙 두 파일의 기대값 뒤집기가 필수 동반 |
| 2 | **CHN-05** | 5줄. Amoy 에서 인덱서 영구 정지를 막는다 |
| 3 | **CHN-04** | 인출 판정의 근거를 복구. 포트 시그니처가 바뀌므로 mock·스펙 동반 |
| 4 | **CHN-08** | 2줄. 5분 타임아웃은 Amoy 에서 곧 드러난다 |
| 5 | CHN-11 · CHN-09 · CHN-07 | 포트 이동 / 범위 분할 / 직렬화. 각각 독립 티켓 |
| 6 | CHN-12(2·3항) · CHN-13 · CHN-15 · CHN-16 | 방어 강화 |

---

# 실행하지 못한 검증

읽기 전용 제약과 `cd` 금지를 지켰다. 다음은 **하지 않았다.**

1. **`pnpm lint` · `pnpm typecheck` · `pnpm test` 미실행.** 제안한 코드 조각은 타입 검사를 거치지 않았다. 특히 CHN-06 의 `UNKNOWN` 추가가 컴파일을 깨지 않는다는 판단은 *"프로덕션에 exhaustive switch 가 없다"* 는 **전수 grep** 근거이지 컴파일러 확인이 아니다.
2. **`pnpm depcruise` 미실행.** CHN-15 는 설정 파일과 import 전수 검색으로만 판정했다.
3. **런타임 미실행.** Node 가 실제로 내보내는 `error.code` 문자열(`ECONNREFUSED`/`ECONNRESET`/`ETIMEDOUT`), Amoy 공개 RPC 의 `eth_getLogs` 상한·배치 상한·레이트리밋 응답 형태, `blockTag: 'pending'` 의 Amoy 동작 — 전부 **미검증(추정)** 으로 표시했다. ethers 쪽 경로는 전부 `be/node_modules/ethers/src.ts/` 소스로 확인했다.
4. **Amoy 실호출 왕복 미수행.** `contracts/deployments/80002.json` 의 ABI 와 어댑터 선언 대조는 **문서 대조**이지 배포된 바이트코드 대조가 아니다. `PREVIEW_ODDS_ABI` 의 반환 이름·순서(`rpc-chain.adapter.ts:33-34` 주석이 스스로 경고하는 부분)는 실노드 통합 스펙만 잡을 수 있다.
5. **`test/rpc-*.integration-spec.ts` 미실행.** `rpc-chain`·`rpc-claim`·`rpc-withdrawal` 통합 스펙이 존재하지만 로컬 체인 기동이 필요해 돌리지 않았다. 이들이 CHN-01·CHN-02 를 잡을 가능성은 낮다고 본다 — 정상 경로 위주이고, 오류 분류를 검증하려면 노드를 죽여야 한다.
6. **동시성 재현 없음.** CHN-07 의 `reset()` 경합은 소스 독해에 의한 추론이다.
7. **Jira 티켓 미생성·미변경.** 감사 보고이므로 티켓 작업을 하지 않았다.
