// 릴레이어가 체인에 트랜잭션을 보내고 상태를 조회하는 유일한 통로.
// 관리자 전송은 admin-tx.port.ts 가, 읽기는 chain.port.ts 가 따로 맡는다.
//
// ADR-0006(체인에 쓰는 주체는 둘, DB 의 단일 기록자는 행의 생애 구간당 하나):
// - 릴레이어는 CHAIN_RELAYER_PRIVATE_KEY 로 placeBetBatch 트랜잭션을 전송한다.
// - 이 포트는 DB 를 건드리지 않고 체인에 트랜잭션을 전송하여 SentTx(txHash, nonce)를 반환한다.
// - 체결 여부는 인덱서가 BetPlaced / BetRejected 로그를 보고 확정한다.
// - 장기 미채굴/유실 점검을 위해 getTransactionReceipt 로 온체인 채굴 영수증을 조회한다.

import type { SentTx } from './admin-tx.port';

export interface PlaceBetParam {
  /** 온체인 uint256 eventId. (BettingEvent.chainEventId 를 숫자로 변환) */
  eventId: bigint;
  /** 서명자 지갑 주소. (0x40자 hex) */
  bettor: string;
  /** 선택지 인덱스 (0-based) */
  optionIndex: number;
  /** 베팅 금액 (PointToken 단위) */
  amount: bigint;
  /** 순서 없는 비트맵 논스 (10진수 문자열 uint256) */
  nonce: string;
  /** 만료 시각 (Date -> 어댑터가 온체인 uint64 unix seconds 로 변환) */
  deadline: Date;
  /** EIP-712 서명 (0xhex) */
  signature: string;
}

export interface ChainTxReceipt {
  blockNumber: bigint;
  /** 1: 성공 채굴, 0: Revert */
  status: number;
}

export interface RelayerTxPort {
  placeBetBatch(requests: PlaceBetParam[]): Promise<SentTx>;
  getTransactionReceipt(txHash: string): Promise<ChainTxReceipt | null>;
}

export type RelayerTxFailure =
  | 'REVERTED'
  | 'INSUFFICIENT_GAS_FUNDS'
  | 'CHAIN_UNREACHABLE'
  | 'NONCE_CONFLICT';

export class RelayerTxError extends Error {
  constructor(
    readonly failure: RelayerTxFailure,
    readonly detail?: string,
  ) {
    super(detail ? `${failure}: ${detail}` : failure);
    this.name = 'RelayerTxError';
  }
}

export const RELAYER_TX_PORT = Symbol('RELAYER_TX_PORT');
