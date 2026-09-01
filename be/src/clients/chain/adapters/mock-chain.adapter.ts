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
    addresses: readonly string[],
  ): Promise<NormalizedChainEvent[]> {
    // 주소로도 걸러낸다. 실제 체인의 eth_getLogs 가 address 필터를 받으므로,
    // 목이 이걸 무시하면 "커서를 주소별로 나눈다" 는 성질을 목에서 시험할 수 없다.
    // 대소문자를 눌러 비교한다 — 같은 주소를 체크섬 표기로 쓰는 곳이 섞여 있다.
    const wanted = new Set(addresses.map((a) => a.toLowerCase()));

    return Promise.resolve(
      this.events.filter(
        (e) =>
          e.blockNumber >= fromBlock &&
          e.blockNumber <= toBlock &&
          wanted.has(e.address.toLowerCase()),
      ),
    );
  }
}
