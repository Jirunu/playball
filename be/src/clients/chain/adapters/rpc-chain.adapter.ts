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

  /**
   * RPC 연결을 닫는다.
   *
   * `JsonRpcProvider` 는 내부 타이머를 들고 있어서, 닫지 않으면 프로세스가 끝나지 않는다
   * (`Jest did not exit one second after the test run has completed`). 프로세스 종료
   * 시점에 정리할 자리가 필요하다.
   *
   * `ChainPort` 에 넣지 않았다 — 목 어댑터는 닫을 것이 없고, 포트에 라이프사이클을
   * 더하면 구현체 전부가 그것을 알아야 한다.
   */
  close(): void {
    this.provider.destroy();
  }

  async getLatestBlockNumber(): Promise<bigint> {
    return BigInt(await this.provider.getBlockNumber());
  }

  /**
   * 감시 주소에 컨트랙트 코드가 있는지 **한 번** 확인한다 (S15P21A503-160).
   *
   * ## 왜 필요한가 — 코드 없는 주소는 에러가 아니다
   *
   * `eth_getLogs` 는 주소에 컨트랙트가 없어도 빈 배열을 돌려준다. 그래서 주소가 틀리면
   * 이렇게 된다.
   *
   * ```
   * eth_getLogs(잘못된 주소)  →  []        에러가 아니다
   * 인덱서                    →  커서만 전진, 원장 0건, 프로젝션 0건
   * 로그                      →  아무 경고도 없다
   * ```
   *
   * **화면은 비어 있는데 서버는 건강해 보인다.** `-160` 착수 때 실물로 만났다 —
   * 커밋된 `contracts/deployments/31337.json` 의 주소에 코드가 없었고(노드가 그 사이
   * 초기화됐다), 그대로 `.env` 에 넣으면 위 상태가 된다.
   *
   * `-257` 이 `chain.module.spec.ts` 로 **배선**(운영에서 목 주소를 쓰지 않는지)을
   * 잠갔지만, 그 주소에 실제로 컨트랙트가 있는지는 아무도 보지 않았다.
   *
   * ## 왜 로그가 아니라 던지는가
   *
   * `ERROR` 로그만 남기면 **이 가드가 막으려는 침묵과 같아진다** — 로그를 보지 않으면
   * 모른다. 던지면 `tick()` 이 실패하고 커서가 움직이지 않아서, 스케줄러 로그에 계속
   * 남고 원장도 비어 있다. `env.schema` 가 값이 틀릴 때 부팅을 실패시키는 것과 같은 판단이다.
   *
   * ## 왜 constructor 가 아니라 첫 호출인가
   *
   * `eth_getCode` 는 비동기라 constructor 에서 기다릴 수 없다. 그리고 부팅 조건으로
   * 삼으면 RPC 가 잠깐 죽어도 서버가 안 뜬다 — 네트워크 의존을 부팅에 묶지 않는다.
   */
  private async assertContractDeployed(address: string): Promise<void> {
    // '0x' 는 "이 주소에 코드가 없다" 는 뜻이다 (외부 계정이거나 아무것도 없음).
    if ((await this.provider.getCode(address)) !== '0x') return;

    throw new Error(
      `감시 주소에 컨트랙트 코드가 없습니다: ${address} — ` +
        '로컬 체인을 다시 띄웠다면 주소가 바뀝니다. `pnpm chain:deploy:local` 로 재배포한 뒤 ' +
        '출력된 CHAIN_MARKET_ADDRESS · CHAIN_POINT_TOKEN_ADDRESS 를 be/.env 에 넣으세요. ' +
        'contracts/deployments/<chainId>.json 은 다른 노드 세션의 기록일 수 있습니다.',
    );
  }

  /**
   * 확인 결과를 **주소별로** 들고 있는다.
   *
   * ⚠️ 주소 하나만 캐시하면 안 된다. 폴러는 `planAddresses` 에서 주소를 **한 번에 하나씩**
   * 넘긴다(`getEvents(from, to, [watched.address])`) — 감시 대상이 마켓·토큰 둘인데
   * 단일 캐시를 두면 **먼저 온 하나만 검사하고 나머지는 영영 확인하지 않는다.**
   * (처음에 그렇게 썼다가 `indexer.service.ts` 를 읽고 고쳤다.)
   *
   * 매 틱 `eth_getCode` 를 부르는 것은 낭비다. 재배포로 주소가 바뀌면 `.env` 를 고치고
   * 서버를 다시 띄우게 되므로 프로세스 단위 캐시로 충분하다.
   */
  private readonly deployedChecks = new Map<string, Promise<void>>();

  async getEvents(
    fromBlock: bigint,
    toBlock: bigint,
    addresses: readonly string[],
  ): Promise<NormalizedChainEvent[]> {
    // 빈 목록에 eth_getLogs 를 부르면 주소 필터가 없는 조회가 되어 체인 전체 로그가 온다.
    // 호출자의 실수가 조용히 "전체 조회" 로 넓어지지 않게 여기서 끊는다.
    if (addresses.length === 0) return [];

    // 실패한 Promise 를 캐시하면 이후 틱이 같은 이유로 계속 실패한다 — 의도한 동작이다.
    // 원인(주소)이 .env 에서 오므로 재시도로 나아지지 않는다.
    for (const address of addresses) {
      const key = address.toLowerCase();
      let check = this.deployedChecks.get(key);
      if (check === undefined) {
        check = this.assertContractDeployed(address);
        this.deployedChecks.set(key, check);
      }
      await check;
    }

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
