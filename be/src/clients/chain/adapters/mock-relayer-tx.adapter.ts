import { keccak256, toUtf8Bytes } from 'ethers';
import type { SentTx } from '../admin-tx.port';
import {
  RelayerTxError,
  type ChainTxReceipt,
  type PlaceBetParam,
  type RelayerTxFailure,
  type RelayerTxPort,
} from '../relayer-tx.port';

export type RecordedRelayerCall = {
  method: 'placeBetBatch';
  requests: PlaceBetParam[];
  txHash: string;
};

function stringify(value: unknown): string {
  return JSON.stringify(value, (_key, v: unknown) =>
    typeof v === 'bigint' ? v.toString() : v,
  );
}

export class MockRelayerTxAdapter implements RelayerTxPort {
  readonly calls: RecordedRelayerCall[] = [];
  private seq = 0;
  private nextFailure: RelayerTxFailure | null = null;
  private receipts: Map<string, ChainTxReceipt | null> = new Map();

  constructor(private readonly chainId: number = 31337) {}

  failNext(failure: RelayerTxFailure): void {
    this.nextFailure = failure;
  }

  setReceipt(txHash: string, receipt: ChainTxReceipt | null): void {
    this.receipts.set(txHash, receipt);
  }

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
