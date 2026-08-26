import { ChainPort, NormalizedChainEvent } from '../chain.port';

// "결정적 배열 재생기" 이상이 되면 안 된다.
// 목이 미래 체인처럼 굴면, 목에서 통과한 코드가 실제 체인에서 깨진다.
export class MockChainAdapter implements ChainPort {
  private height = 0n;
  private readonly events: NormalizedChainEvent[] = [];

  // 테스트·데모 헬퍼
  advanceBlocks(n: number): void {
    this.height += BigInt(n);
  }

  emit(event: Omit<NormalizedChainEvent, 'blockNumber'>): void {
    this.events.push({ ...event, blockNumber: this.height });
  }

  getLatestBlockNumber(): Promise<bigint> {
    return Promise.resolve(this.height);
  }

  getEvents(
    fromBlock: bigint,
    toBlock: bigint,
  ): Promise<NormalizedChainEvent[]> {
    return Promise.resolve(
      this.events.filter(
        (e) => e.blockNumber >= fromBlock && e.blockNumber <= toBlock,
      ),
    );
  }
}
