/**
 * @file RelayerTxPort
 * @description 릴레이어 온체인 트랜잭션(사용자 가스 대납 베팅 일괄 전송) 및 채굴 영수증 조회 포트 인터페이스
 */

import type { SentTx } from './admin-tx.port';

/**
 * 릴레이어 일괄 베팅 트랜잭션 단건 매개변수
 */
export interface PlaceBetParam {
  /** 온체인 이벤트 ID */
  eventId: bigint;
  /** 베팅 참여자 지갑 주소 (0x 접두사 40자리 hex) */
  bettor: string;
  /** 선택지 인덱스 (0-based) */
  optionIndex: number;
  /** 베팅 금액 (PointToken 단위) */
  amount: bigint;
  /** 순서 없는 EIP-712 비트맵 논스 (10진수 문자열 uint256) */
  nonce: string;
  /** 서명 만료 일시 (어댑터에서 unix 초 단위로 변환) */
  deadline: Date;
  /** 사용자가 서명한 EIP-712 서명 값 */
  signature: string;
}

/**
 * 정산 수령(배당·환불) 개별 전송 매개변수 (S15P21A503-196)
 */
export interface ClaimParam {
  /** 온체인 이벤트 ID */
  eventId: bigint;
  /** 수령자 지갑 주소 (0x 접두사 40자리 hex) */
  bettor: string;
  /**
   * 순서 없는 EIP-712 비트맵 논스 (10진수 문자열 uint256).
   *
   * ⚠️ 트랜잭션 순번을 뜻하는 **계정 논스(`SentTx.nonce`)와 다른 것이다.** 이쪽은 서명
   * 재사용을 막는 값이고 순서가 없다. 계정 논스는 어댑터의 `NonceManager` 가 관리한다.
   */
  nonce: string;
  /** 서명 만료 일시 (어댑터에서 unix 초 단위로 변환) */
  deadline: Date;
  /** 사용자가 서명한 EIP-712 `Claim` 서명 값 */
  signature: string;
}

/**
 * 온체인 트랜잭션 채굴 영수증 요약 정보
 */
export interface ChainTxReceipt {
  /** 채굴된 블록 번호 */
  blockNumber: bigint;
  /** 실행 상태 (1: 성공, 0: Revert) */
  status: number;
}

/**
 * 릴레이어 트랜잭션 전송 및 영수증 조회 포트
 */
export interface RelayerTxPort {
  /**
   * 사용자들의 베팅 서명들을 묶어 온체인에 배치 트랜잭션으로 전송합니다.
   *
   * @param requests - 일괄 처리할 베팅 요청 매개변수 목록
   * @returns 트랜잭션 브로드캐스트 결과
   */
  placeBetBatch(requests: PlaceBetParam[]): Promise<SentTx>;

  /**
   * 사용자의 수령 서명 한 건을 온체인에 **개별** 트랜잭션으로 전송합니다 (S15P21A503-196).
   *
   * ## 왜 배치가 아닌가
   *
   * 베팅은 접수 시점에 이미 포인트를 깎아서, 한 건이 실패해도 배치 전체를 되돌릴 수 없었다
   * (되돌리면 거절 로그가 안 남아 환불할 자리가 사라진다). 수령에는 그 선지급이 없다 —
   * **실패하면 아무 일도 없었던 것이 정확한 결과**이고 같은 서명으로 다시 부르면 된다.
   * 그리고 수령은 정산 후 며칠에 걸쳐 띄엄띄엄 오므로 묶을 배치가 애초에 차지 않는다.
   *
   * ## 왜 이 포트인가
   *
   * 컨트랙트의 `claimFor` 가 `msg.sender != _relayer` 를 `NotRelayer` 로 되돌린다. 관리자
   * 지갑으로는 보낼 수 없다. 그리고 릴레이어 계정의 `NonceManager` 는 **하나여야 한다** —
   * 포트를 새로 만들면 인스턴스가 둘이 되어 같은 계정 논스를 각자 배정하고, 한 트랜잭션이
   * 다른 것을 밀어낸다 (`AdminTxPort.mint` 주석과 같은 판단).
   *
   * @param request - 수령 전송 매개변수
   * @returns 트랜잭션 브로드캐스트 결과
   */
  claimFor(request: ClaimParam): Promise<SentTx>;

  /**
   * 전송된 트랜잭션의 채굴 영수증을 조회합니다.
   *
   * @param txHash - 조회할 트랜잭션 해시
   * @returns 채굴 완료 시 영수증 객체, 아직 채굴되지 않았거나 대기 중인 경우 null
   */
  getTransactionReceipt(txHash: string): Promise<ChainTxReceipt | null>;
}

/**
 * 릴레이어 트랜잭션 실패 사유 분류
 */
export type RelayerTxFailure =
  | 'REVERTED'
  | 'INSUFFICIENT_GAS_FUNDS'
  | 'CHAIN_UNREACHABLE'
  | 'NONCE_CONFLICT';

/**
 * 릴레이어 온체인 트랜잭션 오류 예외
 */
export class RelayerTxError extends Error {
  constructor(
    readonly failure: RelayerTxFailure,
    readonly detail?: string,
  ) {
    super(detail ? `${failure}: ${detail}` : failure);
    this.name = 'RelayerTxError';
  }
}

/** RelayerTxPort DI 토큰 */
export const RELAYER_TX_PORT = Symbol('RELAYER_TX_PORT');
