/**
 * @file AdminTxPort
 * @description 관리자 권한 온체인 트랜잭션(베팅 이벤트 생성, 정산, 취소) 전송 포트 인터페이스
 */

/**
 * 트랜잭션 브로드캐스트 결과
 */
export interface SentTx {
  /** 체인 ID */
  chainId: number;
  /** 브로드캐스트된 트랜잭션 해시 */
  txHash: string;
  /** 트랜잭션에 할당된 계정 논스 */
  nonce: number;
}

/**
 * 베팅 이벤트 생성 트랜잭션 매개변수
 */
export interface CreateEventParams {
  /** 0x 접두사 64자리 메타데이터 SHA-256 해시 */
  metadataHash: string;
  /** 온체인 베팅 마감 일시 (어댑터에서 unix 초 단위로 변환) */
  closesAt: Date;
  /** 선택지 개수 */
  optionCount: number;
  /** 최소 베팅 금액 (PointToken 단위) */
  minAmount: bigint;
  /** 최대 베팅 금액 (PointToken 단위) */
  maxAmount: bigint;
}

/**
 * 관리자 권한 온체인 트랜잭션 전송 포트
 */
export interface AdminTxPort {
  /**
   * 신규 베팅 이벤트를 온체인 컨트랙트에 생성합니다.
   *
   * @param params - 이벤트 생성 파라미터
   * @returns 트랜잭션 브로드캐스트 결과
   */
  createEvent(params: CreateEventParams): Promise<SentTx>;

  /**
   * 베팅 이벤트를 최종 승리 선택지로 정산합니다.
   *
   * @param eventId - 온체인 이벤트 ID
   * @param winningOption - 승리 선택지 번호
   * @returns 트랜잭션 브로드캐스트 결과
   */
  settle(eventId: bigint, winningOption: number): Promise<SentTx>;

  /**
   * 베팅 이벤트를 취소 처리합니다.
   *
   * @param eventId - 온체인 이벤트 ID
   * @returns 트랜잭션 브로드캐스트 결과
   */
  cancel(eventId: bigint): Promise<SentTx>;
}

/**
 * 관리자 트랜잭션 실패 사유 분류
 */
export type AdminTxFailure =
  | 'REVERTED'
  | 'INSUFFICIENT_GAS_FUNDS'
  | 'CHAIN_UNREACHABLE'
  | 'NONCE_CONFLICT';

/**
 * 관리자 온체인 트랜잭션 오류 예외
 */
export class AdminTxError extends Error {
  constructor(
    readonly failure: AdminTxFailure,
    readonly detail?: string,
  ) {
    super(detail ? `${failure}: ${detail}` : failure);
    this.name = 'AdminTxError';
  }
}

/** AdminTxPort DI 토큰 */
export const ADMIN_TX_PORT = Symbol('ADMIN_TX_PORT');
