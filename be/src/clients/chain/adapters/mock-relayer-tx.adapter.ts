/**
 * @file MockRelayerTxAdapter
 * @description 테스트 및 로컬 개발용 RelayerTxPort 목 어댑터. 배치 베팅 호출 기록 및 영수증 모의 주입 지원.
 */

import { keccak256, toUtf8Bytes } from 'ethers';
import type { SentTx } from '../admin-tx.port';
import {
  RelayerTxError,
  type ChainTxReceipt,
  type ClaimParam,
  type PlaceBetParam,
  type RelayerTxFailure,
  type RelayerTxPort,
  type WithdrawParam,
} from '../relayer-tx.port';

/**
 * 릴레이어 호출 페이로드 (해시 배정 전).
 *
 * `requests` 가 어느 쪽이든 배열인 것은 배치와 단건을 한 모양으로 담기 위해서다 — 수령과
 * 인출은 항상 길이 1 이고, 그 사실 자체가 *"배치를 거치지 않는다"* 를 검증하는 값이 된다
 * (S15P21A503-196 완료 기준 ② · S15P21A503-199 완료 기준 ③).
 */
export type RelayerCallPayload =
  | { method: 'placeBetBatch'; requests: PlaceBetParam[] }
  | { method: 'claimFor'; requests: [ClaimParam] }
  | { method: 'withdrawFor'; requests: [WithdrawParam] };

/** 기록된 릴레이어 호출 정보 */
export type RecordedRelayerCall = RelayerCallPayload & { txHash: string };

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
    return this.send({ method: 'placeBetBatch', requests });
  }

  /**
   * 개별 수령 호출을 모의 처리하고 기록합니다 (S15P21A503-196).
   *
   * @param request - 수령 전송 매개변수
   * @returns 모의 브로드캐스트 결과
   */
  claimFor(request: ClaimParam): Promise<SentTx> {
    return this.send({ method: 'claimFor', requests: [request] });
  }

  /**
   * 개별 인출 호출을 모의 처리하고 기록합니다 (S15P21A503-199).
   *
   * @param request - 인출 전송 매개변수
   * @returns 모의 브로드캐스트 결과
   */
  withdrawFor(request: WithdrawParam): Promise<SentTx> {
    return this.send({ method: 'withdrawFor', requests: [request] });
  }

  /**
   * 전송 모의 처리 공통 절차 — 주입된 실패 소비, 해시 생성, 호출 기록, 기본 영수증 등록.
   *
   * @param call - 기록할 호출 페이로드
   * @returns 모의 브로드캐스트 결과
   */
  private send(call: RelayerCallPayload): Promise<SentTx> {
    const failure = this.nextFailure;
    this.nextFailure = null;
    if (failure !== null) return Promise.reject(new RelayerTxError(failure));

    const nonce = this.seq++;
    const txHash = keccak256(
      toUtf8Bytes(`${this.chainId}:${nonce}:${stringify(call.requests)}`),
    );

    this.calls.push({ ...call, txHash });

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
