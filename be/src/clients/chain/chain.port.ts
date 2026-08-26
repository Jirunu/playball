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
  // Prisma 의 Json 필드는 bigint 를 받지 못한다.
  // 어댑터가 여기 담기 전에 string 으로 정규화한다.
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
