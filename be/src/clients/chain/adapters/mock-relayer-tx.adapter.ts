/**
 * @file MockRelayerTxAdapter
 * @description 테스트 및 로컬 개발용 RelayerTxPort 목 어댑터. 배치 베팅 호출 기록 및 영수증 모의 주입 지원.
 */

import { keccak256, toUtf8Bytes } from 'ethers';
import type { SentTx } from '../admin-tx.port';
import {
  RelayerTxError,
  type ChainTxReceipt,
  type PlaceBetParam,
  type RelayerTxFailure,
  type RelayerTxPort,
} from '../relayer-tx.port';

/** 기록된 릴레이어 호출 정보 */
export type RecordedRelayerCall = {
  method: 'placeBetBatch';
  requests: PlaceBetParam[];
  txHash: string;
};

/** BigInt 직렬화를 지원하는 JSON 문자열 변환 유틸리티 */
function stringify(value: unknown): string {
  return JSON.stringify(value, (_key, v: unknown) =>
    typeof v === 'bigint' ? v.toString() : v,
  );
}

/**
 * 인메모리 릴레이어 트랜잭션 전송 목 어댑터.
 *
 * 일괄 베팅 트랜잭션 전송 호출을 기록하고 가상 채굴 영수증을 관리합니다.
 */
export class MockRelayerTxAdapter implements RelayerTxPort {
  readonly calls: RecordedRelayerCall[] = [];
  private seq = 0;
  private nextFailure: RelayerTxFailure | null = null;
  private receipts: Map<string, ChainTxReceipt | null> = new Map();

  constructor(private readonly chainId: number = 31337) {}

  /**
   * 다음 트랜잭션 전송 호출 1회에 대해 인위적인 실패를 발생시키도록 설정합니다.
   *
   * @param failure - 발생시킬 실패 유형
   */
  failNext(failure: RelayerTxFailure): void {
    this.nextFailure = failure;
  }

  /**
   * 특정 트랜잭션 해시에 대한 모의 채굴 영수증을 주입합니다.
   *
   * @param txHash - 대상 트랜잭션 해시
   * @param receipt - 반환할 채굴 영수증 (미채굴 시뮬레이션 시 null)
   */
  setReceipt(txHash: string, receipt: ChainTxReceipt | null): void {
    this.receipts.set(txHash, receipt);
  }

  /**
   * 일괄 베팅 호출을 모의 처리하고 기록합니다.
   *
   * @param requests - 일괄 처리할 베팅 요청 목록
   * @returns 모의 브로드캐스트 결과
   */
  placeBetBatch(requests: PlaceBetParam[]): Promise<SentTx> {
    const failure = this.nextFailure;
    this.nextFailure = null;
    if (failure !== null) return Promise.reject(new RelayerTxError(failure));

    const nonce = this.seq++;
    const txHash = keccak256(
      toUtf8Bytes(`${this.chainId}:${nonce}:${stringify(requests)}`),
    );

    this.calls.push({
      method: 'placeBetBatch',
      requests,
      txHash,
    });

    // 기본적으로 전송된 트랜잭션은 성공 영수증을 가진 것으로 초기화 (필요 시 setReceipt 로 null/revert 주입)
    if (!this.receipts.has(txHash)) {
      this.receipts.set(txHash, {
        blockNumber: 100n + BigInt(nonce),
        status: 1,
      });
    }

    return Promise.resolve({
      chainId: this.chainId,
      txHash,
      nonce,
    });
  }

  getTransactionReceipt(txHash: string): Promise<ChainTxReceipt | null> {
    const failure = this.nextFailure;
    this.nextFailure = null;
    if (failure !== null) return Promise.reject(new RelayerTxError(failure));

    if (this.receipts.has(txHash)) {
      return Promise.resolve(this.receipts.get(txHash)!);
    }

    return Promise.resolve(null);
  }
}
