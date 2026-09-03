import { keccak256, toUtf8Bytes } from 'ethers';
import type { SentTx } from '../admin-tx.port';
import {
  RelayerTxError,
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

  constructor(private readonly chainId: number = 31337) {}

  failNext(failure: RelayerTxFailure): void {
    this.nextFailure = failure;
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

    return Promise.resolve({
      chainId: this.chainId,
      txHash,
      nonce,
    });
  }
}
