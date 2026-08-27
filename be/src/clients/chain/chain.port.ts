// 인덱서가 체인에 대해 아는 것은 이 인터페이스뿐이다.
// 여기에 ethers 타입이 새어 나오면 "어댑터만 교체" 가 성립하지 않는다.

export interface NormalizedChainEvent {
  chainId: number;
  blockNumber: bigint;
  blockHash: string;
  txHash: string;
  logIndex: number;
  address: string;
  eventName: string;
  // 값의 모양은 어댑터가 맞춘다. 인덱서와 핸들러는 이 규약만 믿는다.
  //   uint*/int*  -> 10진수 string  (Prisma Json 도 PostgreSQL BIGINT 도 uint256 을 못 담는다)
  //   bytes32     -> 0x + 64자 hex  (임의의 32바이트가 항상 유효한 utf8 은 아니므로 디코딩하지 않는다)
  //   address     -> 0x + 40자 hex
  // 목 어댑터는 테스트 가독성을 위해 더 짧은 값을 쓰기도 한다.
  // 그래서 핸들러는 id 의 "모양" 에 의존하면 안 된다 — 불투명한 문자열로만 다룬다.
  args: Record<string, unknown>;
}

export interface ChainPort {
  getLatestBlockNumber(): Promise<bigint>;
  getEvents(
    fromBlock: bigint,
    toBlock: bigint,
  ): Promise<NormalizedChainEvent[]>;
}

export const CHAIN_PORT = Symbol('CHAIN_PORT');
