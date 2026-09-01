import { Logger } from '@nestjs/common';
import { Interface, JsonRpcProvider, type LogDescription } from 'ethers';
import { ChainPort, NormalizedChainEvent } from '../chain.port';
import {
  MARKET_EVENT_FRAGMENTS,
  TOKEN_EVENT_FRAGMENTS,
  WATCHED_EVENT_NAMES,
} from '../watched-events';

// 어댑터가 아는 것은 "우리가 읽는 이벤트" 조각뿐이다.
// 전체 ABI 를 들고 오면 contracts/ 산출물에 빌드가 묶인다 —
// 백엔드 이미지에는 contracts/ 가 없다.
export const WATCHED_EVENTS = [
  ...MARKET_EVENT_FRAGMENTS,
  ...TOKEN_EVENT_FRAGMENTS,
] as const;

// Json 컬럼도 PostgreSQL BIGINT 도 uint256 을 담지 못한다.
// 여기서 string 으로 바꾸는 것이 chain.port.ts 가 약속한 정규화다.
//
// export 하는 이유: 목 어댑터 픽스처가 **같은 함수**로 왕복 검증한다(S15P21A503-158).
// 정규화 로직을 테스트가 따로 구현하면 "픽스처가 진짜와 같다" 는 증명이 무의미해진다 —
// 두 벌이 나란히 틀릴 수 있기 때문이다. 로직을 옮기지 않고 노출만 한다.
export function toJsonSafeArgs(
  parsed: LogDescription,
): Record<string, unknown> {
  const args: Record<string, unknown> = {};

  parsed.fragment.inputs.forEach((input, i) => {
    const value: unknown = parsed.args[i];
    args[input.name] = typeof value === 'bigint' ? value.toString() : value;
  });

  return args;
}

export class RpcChainAdapter implements ChainPort {
  private readonly logger = new Logger(RpcChainAdapter.name);
  private readonly provider: JsonRpcProvider;
  private readonly iface = new Interface(WATCHED_EVENTS);

  constructor(
    rpcUrl: string,
    private readonly chainId: number,
  ) {
    // staticNetwork: 체인 ID 가 바뀌지 않는다고 알려주면 매 요청마다 eth_chainId 를 묻지 않는다.
    this.provider = new JsonRpcProvider(rpcUrl, chainId, {
      staticNetwork: true,
    });

    this.warnAboutMissingFragments();
  }

  // 조각이 없는 이벤트는 로그가 와도 조용히 버려진다.
  // 그 침묵이 가장 찾기 어려운 종류의 버그라, 부팅 때 한 번 크게 말한다.
  private warnAboutMissingFragments(): void {
    const declared = new Set<string>();
    this.iface.forEachEvent((e) => declared.add(e.name));

    const missing = WATCHED_EVENT_NAMES.filter((n) => !declared.has(n));
    if (missing.length === 0) return;

    this.logger.warn(
      `ABI 조각이 없어 디코딩하지 못하는 이벤트 ${missing.length}종: ${missing.join(', ')} — ` +
        'S15P21A503-151 이 ABI 를 확정하면 watched-events.ts 의 MARKET_EVENT_FRAGMENTS 를 채운다',
    );
  }

  async getLatestBlockNumber(): Promise<bigint> {
    return BigInt(await this.provider.getBlockNumber());
  }

  async getEvents(
    fromBlock: bigint,
    toBlock: bigint,
    addresses: readonly string[],
  ): Promise<NormalizedChainEvent[]> {
    // 빈 목록에 eth_getLogs 를 부르면 주소 필터가 없는 조회가 되어 체인 전체 로그가 온다.
    // 호출자의 실수가 조용히 "전체 조회" 로 넓어지지 않게 여기서 끊는다.
    if (addresses.length === 0) return [];

    const logs = await this.provider.getLogs({
      // 여러 주소를 한 번에 넘긴다. eth_getLogs 의 address 는 배열을 받는다.
      address: [...addresses],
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
