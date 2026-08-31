// 관리자가 체인에 트랜잭션을 보내는 유일한 통로. 읽기는 chain.port.ts 가 따로 맡는다.
// 한 인터페이스에 합치지 않는 이유: 인덱서는 chain.port.ts 만 알아야 하고,
// 여기 있는 메서드를 인덱서가 보게 되는 순간 "인덱서가 아는 것은 그 인터페이스뿐" 이 깨진다.
//
// ADR-0002(온체인 데이터의 단일 기록자는 인덱서)를 어기는 것처럼 보이지만 어기지 않는다.
// 그 규칙의 대상은 온체인 유래 데이터를 **DB에** 쓰는 일이고, 이 포트는 DB 를 한 줄도
// 건드리지 않는다 — 체인에 보내고 txHash 를 돌려주는 것이 전부다. 상태 전이는 여전히
// 인덱서가 로그를 보고 한다. 릴레이 배치와 이 직접 전송, 두 경로의 정식 정리는 S15P21A503-165.

/**
 * 전송 결과. **영수증이 아니다** — 체결 여부는 인덱서가 로그로 확인한다.
 * 관리자 API 는 이 값을 받아 즉시 응답하고, 화면 반영은 다음 폴링에 맡긴다.
 */
export interface SentTx {
  chainId: number;
  txHash: string;
  /** 이 트랜잭션에 배정된 논스. 갇힌 트랜잭션을 되짚을 때 쓴다. */
  nonce: number;
}

export interface CreateEventParams {
  /**
   * 0x + 64자 hex. 공유 패키지(S15P21A503-154)가 계산한 값을 그대로 받는다.
   * **여기서 만들지 않는다** — 해시 구현이 둘이 되면 인덱서가 온체인 커밋값을
   * 재계산해 대조하는 일(S15P21A503-178)이 무의미해진다.
   */
  metadataHash: string;
  /**
   * 온체인 마감 시각. 어댑터가 unix seconds 로 바꾼다.
   * Date 로 받는 이유는 Date.now()(밀리초)를 그대로 넘기는 사고를 타입에서 끊기 위해서다.
   */
  closesAt: Date;
  optionCount: number;
  /** 포인트 토큰은 decimals 0 이므로 단위 변환이 없다. 값이 곧 포인트 수다. */
  minAmount: bigint;
  maxAmount: bigint;
}

export interface AdminTxPort {
  createEvent(params: CreateEventParams): Promise<SentTx>;
  settle(eventId: bigint, winningOption: number): Promise<SentTx>;
  cancel(eventId: bigint): Promise<SentTx>;
}

/**
 * 전송 실패의 종류. ethers 의 에러를 그대로 흘리지 않는다 —
 * 어댑터를 갈아끼워도 호출자가 다루는 실패 목록은 그대로여야 한다.
 *
 * 권한 실패(NOT_ADMIN)를 따로 두지 않았다. 그것도 결국 revert 이고, 구분하려면
 * 컨트랙트가 정할 revert 사유나 커스텀 에러 셀렉터를 알아야 한다(S15P21A503-151).
 * 그때까지는 REVERTED 의 detail 에 사유가 실린다.
 */
export type AdminTxFailure =
  | 'REVERTED'
  | 'INSUFFICIENT_GAS_FUNDS'
  | 'CHAIN_UNREACHABLE'
  | 'NONCE_CONFLICT';

export class AdminTxError extends Error {
  constructor(
    readonly failure: AdminTxFailure,
    readonly detail?: string,
  ) {
    super(detail ? `${failure}: ${detail}` : failure);
    // Error 를 상속하면 name 이 'Error' 로 남는다. 로그에서 구분되도록 직접 채운다.
    this.name = 'AdminTxError';
  }
}

export const ADMIN_TX_PORT = Symbol('ADMIN_TX_PORT');
