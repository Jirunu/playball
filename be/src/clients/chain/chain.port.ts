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
  /**
   * 주소를 인자로 받는 이유: 커서가 주소마다 따로다(S15P21A503-157).
   * 두 커서가 서로 다른 블록에 있으면 한 번의 호출로 두 범위를 요청할 수 없으므로,
   * 어댑터가 주소를 내부에 갖고 있으면 표현이 안 된다.
   *
   * `addresses` 가 비면 빈 배열을 돌려준다 — 어댑터가 "전체 조회" 로 넓히지 않는다.
   */
  getEvents(
    fromBlock: bigint,
    toBlock: bigint,
    addresses: readonly string[],
  ): Promise<NormalizedChainEvent[]>;
}

export const CHAIN_PORT = Symbol('CHAIN_PORT');

/**
 * 인덱서가 읽는 주소 하나. **주소마다 커서가 하나씩 생긴다**(S15P21A503-157).
 *
 * 어댑터가 아니라 별도 토큰으로 내보내는 이유: 어댑터는 "주어진 주소의 로그를 가져오는 것" 만
 * 알고, **어느 주소를 볼지는 설정이 정한다.** 어댑터 안에 주소를 넣으면 커서를 주소별로
 * 나눌 수 없다 — 두 커서가 서로 다른 블록에 있을 때 범위를 따로 요청해야 하기 때문이다.
 */
export interface WatchedAddress {
  /** 커서 id 와 로그에 쓰인다. 사람이 알아볼 수 있게 짧은 이름을 둔다. */
  label: 'market' | 'token';
  address: string;
}

export const WATCHED_ADDRESSES = Symbol('WATCHED_ADDRESSES');
