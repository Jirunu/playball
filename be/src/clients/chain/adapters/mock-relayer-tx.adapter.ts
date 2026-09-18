/**
 * @file MockRelayerTxAdapter
 * @description 테스트 및 로컬 개발용 RelayerTxPort 목 어댑터. 배치 베팅 호출 기록 및 영수증 모의 주입 지원.
 */

import { keccak256, toUtf8Bytes } from 'ethers';
import type { SentTx, SignedTx } from '../admin-tx.port';
import {
  RelayerTxError,
  type ChainTxReceipt,
  type ClaimParam,
  type MintCardParam,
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
  | { method: 'withdrawFor'; requests: [WithdrawParam] }
  | { method: 'mintCard'; requests: [MintCardParam] };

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
  /** 서명은 했지만 아직 보내지 않았을 수 있는 바이트. `rawTx` → 서명한 값. */
  private signed: Map<string, MintCardParam> = new Map();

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
   * 발행 서명을 모의 처리합니다 (S15P21A503-761).
   *
   * 🔴 **`send` 를 재사용하지 않는다.** 그쪽은 *"보냈다"* 를 뜻하지만 서명은 체인에 아무것도
   * 보내지 않는다 — 같은 자리에 기록하면 **브로드캐스트 전 실패를 검사하는 테스트가
   * 전송된 것과 구분할 수 없다.** 기록은 {@link broadcast} 가 한다.
   *
   * `rawTx` 는 결정적으로 만든 가짜 바이트다. **재전송이 같은 바이트를 보내는지**를
   * 검사하려면 값이 예측 가능해야 한다.
   */
  signMintCard(param: MintCardParam): Promise<SignedTx> {
    const failure = this.nextFailure;
    this.nextFailure = null;
    if (failure !== null) return Promise.reject(new RelayerTxError(failure));

    const nonce = this.seq++;
    const seed = `${this.chainId}:${nonce}:${stringify(param)}`;

    this.signed.set(keccak256(toUtf8Bytes(`raw:${seed}`)), param);

    return Promise.resolve({
      chainId: this.chainId,
      txHash: keccak256(toUtf8Bytes(seed)),
      nonce,
      rawTx: keccak256(toUtf8Bytes(`raw:${seed}`)),
    });
  }

  /**
   * 서명본 브로드캐스트를 모의 처리하고 기록합니다 (S15P21A503-761).
   *
   * 같은 `rawTx` 를 여러 번 보내면 **호출이 그만큼 쌓인다** — 재전송이 실제로 같은 바이트를
   * 다시 보내는지 검사할 수 있게 하려는 것이다.
   */
  broadcast(rawTx: string): Promise<void> {
    const failure = this.nextFailure;
    this.nextFailure = null;
    if (failure !== null) return Promise.reject(new RelayerTxError(failure));

    const param = this.signed.get(rawTx);
    if (param === undefined) {
      // 서명한 적 없는 바이트다. 실제 노드도 이것을 거부한다.
      return Promise.reject(
        new RelayerTxError('REVERTED', '서명되지 않은 트랜잭션입니다'),
      );
    }

    this.calls.push({ method: 'mintCard', requests: [param], txHash: rawTx });

    return Promise.resolve();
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
