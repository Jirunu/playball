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
