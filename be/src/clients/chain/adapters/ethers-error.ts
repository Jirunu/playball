/**
 * @file ethers-error.ts
 * @description ethers 예외를 체인 전송 실패 분류로 옮기는 단일 구현 (S15P21A503-441).
 *
 * ## 왜 별도 모듈인가
 *
 * 이 분류가 `rpc-admin-tx.adapter.ts` 와 `rpc-relayer-tx.adapter.ts` 에 **문자 단위로
 * 복제**돼 있었다. 두 스펙이 각자 자기 어댑터만 보므로, 한쪽만 고쳐도 아무도 모른다.
 * 감사(S15P21A503-352)가 근본 원인 A 로 묶은 🔴 8건이 전부 이 함수 하나에서 나온다 —
 * 고치기 전에 **고칠 자리를 하나로** 만든 것이 이 파일이다.
 *
 * ## 오류 객체를 만들지 않는다
 *
 * 분류(`failure` + `detail`)까지만 하고 예외 인스턴스는 호출자가 만든다. 두 어댑터가
 * 각자 `AdminTxError` · `RelayerTxError` 를 던져야 하기 때문이다. 그 둘은 값이 같은
 * 유니온을 쓰지만 서로 다른 타입이라 여기서 하나로 고를 수 없다.
 */

/**
 * 체인 전송 실패의 분류.
 *
 * `AdminTxFailure`(`admin-tx.port.ts`) · `RelayerTxFailure`(`relayer-tx.port.ts`) 와
 * **같은 값**을 쓴다. 세 유니온을 하나로 묶지 않은 것은 의도한 선택이다 — 포트가
 * 어댑터를 import 하게 되기 때문이고, 그 판단은 `UNKNOWN` 을 넣는 S15P21A503-442 가 한다.
 *
 * ⚠️ 값을 늘리면 두 포트의 유니온도 함께 늘려야 한다. 빠뜨리면 컴파일이 깨진다 —
 * 조용한 실패가 아니라서 지금은 그것으로 충분하다.
 */
export type ChainTxFailure =
  | 'REVERTED'
  | 'INSUFFICIENT_GAS_FUNDS'
  | 'CHAIN_UNREACHABLE'
  | 'NONCE_CONFLICT'
  /**
   * 🔴 **"실패했다" 가 아니라 "결과를 모른다" 다** (S15P21A503-442).
   *
   * 트랜잭션이 체인에 갔을 수도, 안 갔을 수도 있다. 그래서 호출자는 이 값을 보면
   * **되돌리거나 지우면 안 된다** — 줄을 그대로 두고 복구 루틴이 판정하게 넘긴다.
   * 되돌렸는데 실제로 나갔던 경우가 이중 지급이고, 그건 되돌릴 수 없다.
   *
   * 소비 쪽 다섯 곳(`FAIL_LEDGER_ON`·`RESTORE_ON`·`DISCARD_PENDING_ON` 둘·`UNBIND_ON`)이
   * 허용목록이라 이 값은 자동으로 안전 분기로 간다. **그 목록에 이 값을 넣지 마라.**
   */
  | 'UNKNOWN'

  /**
   * 🔴 **게이트웨이가 레이트리밋으로 거절했다** (S15P21A503-608). HTTP 429 다.
   *
   * ⚠️ **`UNKNOWN` 과 같은 무게로 다뤄라 — "확실히 안 갔다" 가 아니다.**
   * 티켓 설명은 *"429 는 게이트웨이가 전달 전에 거절한 것이라 확실히 안 갔다"* 고 적었지만
   * **그것은 출처 없는 단정**이고, 게이트웨이가 노드에 넘긴 **뒤에** 429 를 줄 수도 있다.
   * 그 판단이 틀린 채 되돌리면 이미 멤풀에 있는 전송을 실패로 적고 잔액을 풀어 준 뒤
   * 그것이 채굴된다 — **이중 지급이고 되돌릴 수 없다.**
   *
   * 🔴 **그래서 다섯 허용목록 어디에도 넣지 않는다** — `FAIL_LEDGER_ON` ·
   * `DISCARD_PENDING_ON`(둘) · `RESTORE_ON` · `UNBIND_ON`. 다섯 다
   * `{ REVERTED, INSUFFICIENT_GAS_FUNDS }` 뿐이라 이 값은 자동으로 안전 분기로 간다.
   *
   * 그럼 왜 나누나 — **로그와 관측 때문이다.** 지금은 레이트리밋이 노드 다운·타임아웃과
   * 한 덩어리로 `CHAIN_UNREACHABLE` 에 묻혀, *"요금제를 올려야 하는가"* 를 판단할 근거가
   * 남지 않는다. 대응(재시도·상한 조정)이 다른 실패와 전혀 다른데 구분이 없었다.
   */
  | 'RATE_LIMITED';

/** 분류 결과. 오류 클래스는 호출자가 씌운다. */
export interface ClassifiedEthersError {
  failure: ChainTxFailure;
  detail?: string;
}

/**
 * 예외 객체에서 문자열 속성을 꺼낸다. 비어 있는 문자열은 없는 것으로 본다.
 *
 * ethers 예외는 클래스가 아니라 모양으로 온다 — `unknown` 을 좁혀 가며 읽는다.
 *
 * **export 하는 이유**: `rpc-admin-tx.adapter.ts` 의 `isAlreadyKnown` 이 분류와 별개로
 * 이 헬퍼를 쓴다. 그쪽에도 같은 함수가 복제돼 있었으므로 여기 하나만 남긴다.
 */
export function pickErrorString(
  error: unknown,
  key: string,
): string | undefined {
  if (typeof error !== 'object' || error === null) return undefined;
  const value = (error as Record<string, unknown>)[key];
  return typeof value === 'string' && value.length > 0 ? value : undefined;
}

/**
 * `CALL_EXCEPTION` 에 컨트랙트 되돌림 데이터가 실려 있는지 본다.
 *
 * **이 한 줄이 `CALL_EXCEPTION` 을 둘로 가른다.** ethers 는 `eth_call`·`estimateGas` 의
 * **모든** 오류를 `CALL_EXCEPTION` 으로 만든다(`provider-jsonrpc.ts:1012-1023`, 감사 CHN-02).
 * 레이트리밋·타임아웃·파싱 실패까지 전부 같은 코드로 온다. 진짜 되돌림인지는
 * **노드가 revert payload 를 실었는가**로만 구분된다.
 *
 * 빈 `'0x'` 도 되돌림으로 본다 — 사유 없는 `require` 라도 노드가 "되돌렸다" 고 답한 것이다.
 */
function hasRevertData(error: unknown): boolean {
  return pickErrorString(error, 'data')?.startsWith('0x') ?? false;
}

/**
 * `SERVER_ERROR` 안에 HTTP 429 가 들어 있는지 본다.
 *
 * ethers 의 `FetchResponse.assertOk()` 가 던질 때 `response: this` 를 실어 준다
 * (`utils/fetch.js` 의 `assert(false, message, "SERVER_ERROR", { …, response: this, … })`).
 * 그래서 원본 상태코드가 예외에 그대로 남는다.
 *
 * 🔴 **이 값이 429 로 남으려면 `rpc-connection.ts` 의 `retryFunc` 이 상한에서 `false` 를
 * 줘야 한다.** ethers 가 자기 루프에서 상한을 만나면 `makeServerError(...)` 로 상태코드를
 * **599** 로 바꾸고, 그러면 여기서 429 를 볼 수 없다. 두 파일이 짝이다.
 */
function isRateLimited(error: unknown): boolean {
  if (typeof error !== 'object' || error === null) return false;
  const response = (error as { response?: unknown }).response;
  if (typeof response !== 'object' || response === null) return false;
  return (response as { statusCode?: unknown }).statusCode === 429;
}

/**
 * ethers 예외 객체를 체인 전송 실패 분류로 옮긴다.
 *
 * `detail` 은 사람이 읽을 설명이다. `reason`(컨트랙트 되돌림 사유)이 가장 구체적이고,
 * 없으면 `shortMessage`, 그것도 없으면 `message` 순으로 내려간다.
 *
 * ## 🔴 모르는 것을 `REVERTED` 로 확정하지 않는다 (S15P21A503-442)
 *
 * 예전에는 `default:` 가 `REVERTED` 였다. 즉 **분류하지 못한 실패를 "체인이 거절했다"**
 * 로 단정했고, 그러면 호출자가 되돌린다 — 실제로는 나갔을 수 있는데도.
 * 감사(S15P21A503-352)가 근본 원인 A 로 묶은 🔴 8건이 전부 여기서 나왔다.
 *
 * 세 갈래를 고쳤다.
 *   1. **Node 소켓 코드** — ethers 가 감싸지 않고 원본 그대로 올려보낸다
 *      (`utils/geturl.ts:122`). `ErrorCode` 16종 어디에도 안 걸려 `default` 로 떨어졌다
 *   2. **`CALL_EXCEPTION`** — `data` 가 있을 때만 되돌림이다 ({@link hasRevertData})
 *   3. **`default`** — `UNKNOWN`. 모른다고 답하는 것이 모른 채 단정하는 것보다 낫다
 *
 * 목록에 없는 코드가 와도 `UNKNOWN` 으로 떨어지므로 **누락이 파괴적이지 않다.**
 * 그것이 이 설계의 요점이다.
 *
 * @param error 포착된 예외 객체
 * @returns 실패 분류와 설명
 */
export function classifyEthersError(error: unknown): ClassifiedEthersError {
  const detail =
    pickErrorString(error, 'reason') ??
    pickErrorString(error, 'shortMessage') ??
    pickErrorString(error, 'message');
  const code = pickErrorString(error, 'code');

  switch (code) {
    case 'INSUFFICIENT_FUNDS':
      return { failure: 'INSUFFICIENT_GAS_FUNDS', detail };

    // 🔴 429 는 나머지 네트워크 장애와 대응이 다르다 (S15P21A503-608).
    // 문자열이 아니라 **상태코드**로 가른다 — 메시지로 보면 ethers 판올림에 깨진다.
    case 'SERVER_ERROR':
      return {
        failure: isRateLimited(error) ? 'RATE_LIMITED' : 'CHAIN_UNREACHABLE',
        detail,
      };

    // 앞 둘은 ethers 가 분류해 주는 네트워크 장애.
    // 뒤 여섯은 Node 소켓 코드로, ethers 가 감싸지 않아 원본 그대로 온다(감사 CHN-01) —
    // `ErrorCode` 16종 어디에도 안 걸려 예전에는 `default` 로 떨어졌다.
    case 'NETWORK_ERROR':
    case 'TIMEOUT':
    case 'ECONNREFUSED':
    case 'ECONNRESET':
    case 'ENOTFOUND':
    case 'EAI_AGAIN':
    case 'EPIPE':
    case 'ETIMEDOUT':
      return { failure: 'CHAIN_UNREACHABLE', detail };

    case 'NONCE_EXPIRED':
    case 'REPLACEMENT_UNDERPRICED':
      return { failure: 'NONCE_CONFLICT', detail };

    // 되돌림 데이터가 있을 때만 진짜 되돌림이다 (감사 CHN-02)
    case 'CALL_EXCEPTION':
      return { failure: hasRevertData(error) ? 'REVERTED' : 'UNKNOWN', detail };

    // 🔴 모르는 것은 모른다고 답한다 (감사 CHN-01·CHN-03)
    default:
      return { failure: 'UNKNOWN', detail };
  }
}
