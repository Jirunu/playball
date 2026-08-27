import { Interface, JsonRpcProvider, type LogDescription } from 'ethers';
import { ChainPort, NormalizedChainEvent } from '../chain.port';

// 어댑터가 아는 것은 "우리가 읽는 이벤트" 조각뿐이다.
// 전체 ABI 를 들고 오면 contracts/ 산출물에 빌드가 묶인다 —
// 백엔드 이미지에는 contracts/ 가 없다.
export const WATCHED_EVENTS = [
  'event DemoCommitted(bytes32 indexed itemId, uint256 amount)',
] as const;

// Json 컬럼도 PostgreSQL BIGINT 도 uint256 을 담지 못한다.
// 여기서 string 으로 바꾸는 것이 chain.port.ts 가 약속한 정규화다.
function toJsonSafeArgs(parsed: LogDescription): Record<string, unknown> {
  const args: Record<string, unknown> = {};

  parsed.fragment.inputs.forEach((input, i) => {
    const value: unknown = parsed.args[i];
    args[input.name] = typeof value === 'bigint' ? value.toString() : value;
  });

  return args;
}

export class RpcChainAdapter implements ChainPort {
  private readonly provider: JsonRpcProvider;
  private readonly iface = new Interface(WATCHED_EVENTS);

  constructor(
    rpcUrl: string,
    private readonly address: string,
    private readonly chainId: number,
  ) {
    // staticNetwork: 체인 ID 가 바뀌지 않는다고 알려주면 매 요청마다 eth_chainId 를 묻지 않는다.
    this.provider = new JsonRpcProvider(rpcUrl, chainId, {
      staticNetwork: true,
    });
  }

  async getLatestBlockNumber(): Promise<bigint> {
    return BigInt(await this.provider.getBlockNumber());
  }

  async getEvents(
    fromBlock: bigint,
    toBlock: bigint,
  ): Promise<NormalizedChainEvent[]> {
    const logs = await this.provider.getLogs({
      address: this.address,
      // ethers 의 필터는 number 를 받는다. 블록 번호가 2^53 을 넘을 일은 없다.
      fromBlock: Number(fromBlock),
      toBlock: Number(toBlock),
    });

    const events: NormalizedChainEvent[] = [];

    for (const log of logs) {
      const parsed = this.iface.parseLog({
        topics: [...log.topics],
        data: log.data,
      });
      // 같은 주소에서 나온 로그라도 우리가 모르는 이벤트일 수 있다.
      // 던지지 않고 넘긴다 — 컨트랙트가 먼저 늘고 핸들러가 나중에 붙는 것이 정상이다.
      if (parsed === null) continue;

      events.push({
        chainId: this.chainId,
        blockNumber: BigInt(log.blockNumber),
        blockHash: log.blockHash,
        txHash: log.transactionHash,
        // v6 에서 logIndex 는 index 로 이름이 바뀌었다. 블록 단위 일련번호다.
        logIndex: log.index,
        address: log.address,
        eventName: parsed.name,
        args: toJsonSafeArgs(parsed),
      });
    }

    return events;
  }
}
