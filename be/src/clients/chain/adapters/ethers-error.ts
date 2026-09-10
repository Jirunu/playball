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
  | 'NONCE_CONFLICT';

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
 * ethers 예외 객체를 체인 전송 실패 분류로 옮긴다.
 *
 * `detail` 은 사람이 읽을 설명이다. `reason`(컨트랙트 되돌림 사유)이 가장 구체적이고,
 * 없으면 `shortMessage`, 그것도 없으면 `message` 순으로 내려간다.
 *
 * 🔴 **`default:` 가 `REVERTED` 다.** 즉 분류하지 못한 실패를 *"체인이 거절했다"* 로
 * 확정한다. 실제로는 전송 계층 오류나 공개 RPC 레이트리밋인 경우가 많아 방향이
 * 정반대인데, 이 티켓(S15P21A503-441)은 **위치만 옮기고 규칙은 그대로 둔다.**
 * 고치는 것은 S15P21A503-442 다 — 합치기와 규칙 변경을 한 커밋에 섞으면
 * 리뷰에서 무엇이 바뀌었는지 볼 수 없다.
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

    case 'NETWORK_ERROR':
    case 'SERVER_ERROR':
    case 'TIMEOUT':
      return { failure: 'CHAIN_UNREACHABLE', detail };

    case 'NONCE_EXPIRED':
    case 'REPLACEMENT_UNDERPRICED':
      return { failure: 'NONCE_CONFLICT', detail };

    default:
      return { failure: 'REVERTED', detail };
  }
}
