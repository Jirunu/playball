/**
 * @file RpcChainAdapter
 * @description JSON-RPC 프로바이더를 통해 실제 EVM 체인에서 최신 블록을 조회하고 이벤트 로그를 폴링/디코딩하는 어댑터
 */

import { Logger } from '@nestjs/common';
import {
  Contract,
  Interface,
  JsonRpcProvider,
  type LogDescription,
} from 'ethers';
import {
  ChainPort,
  NormalizedChainEvent,
  PreviewOdds,
  type NonceBlockTag,
} from '../chain.port';
import {
  MARKET_EVENT_FRAGMENTS,
  TOKEN_EVENT_FRAGMENTS,
  WATCHED_EVENT_NAMES,
} from '../watched-events';
import { DEFAULT_MAX_HALVING_DEPTH, fetchLogsByHalving } from './getlogs-range';
import {
  DEFAULT_READ_RPC_OPTIONS,
  createRpcConnection,
  type RpcConnectionOptions,
} from './rpc-connection';

/**
 * 논스 조회에만 쓰는 최소 ABI (S15P21A503-199).
 *
 * 이벤트 조각(`WATCHED_EVENTS`)과 섞지 않는다 — 저쪽은 로그 디코딩용 `Interface` 이고
 * 이쪽은 `eth_call` 용이라 쓰임이 다르다.
 */
const NONCE_VIEW_ABI = [
  'function isNonceUsed(address account, uint256 nonce) external view returns (bool)',
] as const;

/**
 * 배당률 조회에만 쓰는 최소 ABI.
 *
 * **반환 이름과 순서가 계약이다.** `netPool` 과 `optionPool` 이 뒤바뀌어도 컴파일도 테스트도
 * 통과하고 그럴듯한 숫자가 나온다 — 실제 노드에 걸어 보는 통합 스펙만 그것을 잡는다.
 */
const PREVIEW_ODDS_ABI = [
  'function previewOdds(uint256 eventId, uint8 optionIndex) external view returns (bool available, uint256 netPool, uint256 optionPool)',
] as const;

/**
 * 잔액 조회에만 쓰는 최소 ABI (S15P21A503-359).
 *
 * 원장·체인 대사가 `hardBalance` 를 이 값과 대조한다. `NONCE_VIEW_ABI` 와 마찬가지로
 * `eth_call` 용이라 이벤트 조각과 섞지 않는다.
 */
const BALANCE_VIEW_ABI = [
  'function balanceOf(address account) external view returns (uint256)',
] as const;

/** 감시 대상 컨트랙트 ABI 조각 목록 */
export const WATCHED_EVENTS = [
  ...MARKET_EVENT_FRAGMENTS,
  ...TOKEN_EVENT_FRAGMENTS,
] as const;

/**
 * 파싱된 이벤트 로그 인자에서 BigInt 값을 10진수 문자열로 변환하여 JSON 안전한 객체로 정규화합니다.
 *
 * @param parsed - ethers에서 파싱된 로그 디스크립션
 * @returns 문자열로 변환된 인자 맵
 */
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

/**
 * EVM JSON-RPC 노드 연동 ChainPort 구현체.
 *
 * `eth_getLogs`를 호출하여 블록 범위 내의 이벤트를 수집하고, ABI 조각을 통해 정규화된 이벤트 객체로 디코딩합니다.
 */
export class RpcChainAdapter implements ChainPort {
  private readonly logger = new Logger(RpcChainAdapter.name);
  private readonly provider: JsonRpcProvider;
  private readonly iface = new Interface(WATCHED_EVENTS);

  constructor(
    rpcUrl: string,
    private readonly chainId: number,
    /**
     * 선택 인자다 (S15P21A503-455). 기존 스펙이 `new RpcChainAdapter(url, chainId)` 로
     * 부르고 있어, 필수로 두면 관측 설정 하나를 붙이려고 그 스펙들을 고쳐야 한다.
     */
    connection: RpcConnectionOptions = DEFAULT_READ_RPC_OPTIONS,
  ) {
    // 🔴 URL 문자열이 아니라 `FetchRequest` 를 넘긴다 — 타임아웃이 거기 있다.
    // 문자열로 넘기던 동안 ethers 기본값 300초가 사실상의 정책이었다(감사 CHN-08).
    this.provider = new JsonRpcProvider(
      createRpcConnection(rpcUrl, connection),
      chainId,
      { staticNetwork: true },
    );

    this.warnAboutMissingFragments();
  }

  /**
   * ABI 조각 누락으로 인해 디코딩되지 못하는 감시 대상 이벤트가 있는지 부팅 시 점검합니다.
   */
  private warnAboutMissingFragments(): void {
    const declared = new Set<string>();
    this.iface.forEachEvent((e) => declared.add(e.name));

    const missing = WATCHED_EVENT_NAMES.filter((n) => !declared.has(n));
    if (missing.length === 0) return;

    this.logger.warn(
      `ABI 조각이 없어 디코딩하지 못하는 이벤트 ${missing.length}종: ${missing.join(', ')}`,
    );
  }

  /**
   * JSON-RPC 프로바이더 연결 및 내부 타이머를 정리합니다.
   */
  close(): void {
    this.provider.destroy();
  }

  /**
   * 현재 온체인 최신 블록 번호를 조회합니다.
   *
   * @returns 최신 블록 번호
   */
  async getLatestBlockNumber(): Promise<bigint> {
    return BigInt(await this.provider.getBlockNumber());
  }

  /**
   * 컨트랙트에 논스 소비 여부를 직접 물어봅니다 (S15P21A503-199).
   *
   * 상태를 바꾸지 않는 `view` 호출이라 가스가 들지 않고 릴레이어 지갑도 필요 없다.
   * 매번 `Contract` 를 만드는 이유는 이 어댑터가 마켓 주소를 들고 있지 않기 때문이고,
   * 호출 빈도가 복구 루틴의 한 틱당 최대 20건이라 캐시할 이유가 없다.
   *
   * @param marketAddress - PredictionMarket 컨트랙트 주소
   * @param account - 서명자 지갑 주소
   * @param nonce - 10진수 문자열 uint256 논스
   * @returns 이미 쓰인 논스면 true
   */
  async isNonceUsed(
    marketAddress: string,
    account: string,
    nonce: string,
    blockTag: NonceBlockTag,
  ): Promise<boolean> {
    const market = new Contract(
      marketAddress,
      NONCE_VIEW_ABI,
      this.provider,
    ) as unknown as {
      isNonceUsed(
        account: string,
        nonce: bigint,
        overrides: { blockTag: NonceBlockTag },
      ): Promise<boolean>;
    };

    // 시점을 넘기지 않으면 노드 기본값(`latest`)이라 멤풀 tx 를 못 본다 (S15P21A503-443).
    return market.isNonceUsed(account, BigInt(nonce), { blockTag });
  }

  /**
   * 지정한 블록의 온체인 풀로 한 선택지의 배당률 재료를 읽습니다.
   *
   * `blockTag` 를 그대로 넘겨 **한 응답의 모든 선택지가 같은 블록**을 보게 한다.
   * 수수료율은 컨트랙트 안에만 있고, 여기에는 이미 차감된 `netPool` 이 온다.
   *
   * @param marketAddress - PredictionMarket 컨트랙트 주소
   * @param eventId - 온체인 이벤트 번호
   * @param optionIndex - 0부터 시작하는 선택지 번호
   * @param blockTag - 조회 기준 블록 번호
   * @returns 산정 가능 여부와 배당률의 분자·분모
   */
  async previewOdds(
    marketAddress: string,
    eventId: bigint,
    optionIndex: number,
    blockTag: bigint,
  ): Promise<PreviewOdds> {
    const market = new Contract(
      marketAddress,
      PREVIEW_ODDS_ABI,
      this.provider,
    ) as unknown as {
      previewOdds(
        eventId: bigint,
        optionIndex: number,
        overrides: { blockTag: number },
      ): Promise<[boolean, bigint, bigint]>;
    };

    const [available, netPool, optionPool] = await market.previewOdds(
      eventId,
      optionIndex,
      { blockTag: Number(blockTag) },
    );

    return { available, netPool, optionPool };
  }

  /**
   * 지갑의 온체인 포인트 토큰 잔액을 읽습니다 (S15P21A503-359).
   *
   * `isNonceUsed` 와 같은 모양이다 — 이 어댑터가 토큰 주소를 들고 있지 않아 매번
   * `Contract` 를 만들고, 호출 빈도가 대사 한 틱당 최대 20건이라 캐시할 이유가 없다.
   *
   * ⚠️ **예외를 삼키지 않는다.** 조회 실패를 잔액 0 으로 답하면 그것이 곧 *"체인에
   * 토큰이 없다"* 는 대사 불일치로 읽혀 **거짓 경보**가 된다. 호출자가 건별로 감싸
   * 그 사용자만 건너뛴다.
   *
   * @param pointTokenAddress - PointToken 컨트랙트 주소
   * @param account - 조회할 지갑 주소
   * @returns 온체인 잔액
   */
  balanceOf(pointTokenAddress: string, account: string): Promise<bigint> {
    const token = new Contract(
      pointTokenAddress,
      BALANCE_VIEW_ABI,
      this.provider,
    ) as unknown as { balanceOf(account: string): Promise<bigint> };

    return token.balanceOf(account);
  }

  /**
   * 지정된 주소에 컨트랙트 바이트코드가 배포되어 있는지 확인합니다.
   *
   * 잘못된 주소로 조회 시 eth_getLogs가 빈 배열을 반환하여 인덱서 커서만 전진하는 침묵 장애를 방지합니다.
   *
   * @param address - 검증 대상 컨트랙트 주소
   * @throws {Error} 바이트코드가 없는 주소(0x)인 경우
   */
  private async assertContractDeployed(address: string): Promise<void> {
    if ((await this.provider.getCode(address)) !== '0x') return;

    throw new Error(
      `감시 주소에 컨트랙트 코드가 없습니다: ${address} — ` +
        '로컬 체인을 재시작했다면 `pnpm chain:deploy:local`로 재배포 후 ' +
        'CHAIN_MARKET_ADDRESS, CHAIN_POINT_TOKEN_ADDRESS 환경변수를 갱신해야 합니다.',
    );
  }

  /**
   * 주소별 컨트랙트 배포 검증 프로미스 캐시.
   *
   * **성공만 캐시한다.** 거부된 프로미스를 남기면 `eth_getCode` 가 한 번 실패한 것이
   * 영구 장애가 된다 — RPC 가 멀쩡해져도 캐시된 거부가 계속 돌아와 인덱서가 다시 돌지
   * 못한다(S15P21A503-452). 실패 경로가 둘인데 캐시는 그것을 구분하지 못하기 때문이다.
   *
   *   - `getCode` 가 throw (RPC 다운·타임아웃·레이트리밋) → **일시적**
   *   - 코드가 `'0x'` (진짜 미배포)                        → 영구적
   *
   * 앞쪽을 영구로 만들지 않으려면 거부를 지우는 수밖에 없다. 뒤쪽은 지워도 다음 틱에
   * 같은 결론이 나므로 손해가 없다.
   */
  private readonly deployedChecks = new Map<string, Promise<void>>();

  /**
   * 블록 범위 및 감시 주소 목록에 해당하는 이벤트 로그를 조회하고 정규화합니다.
   *
   * @param fromBlock - 조회 시작 블록 번호 (포함)
   * @param toBlock - 조회 종료 블록 번호 (포함)
   * @param addresses - 감시 대상 컨트랙트 주소 목록
   * @returns 정규화된 이벤트 목록
   */
  async getEvents(
    fromBlock: bigint,
    toBlock: bigint,
    addresses: readonly string[],
  ): Promise<NormalizedChainEvent[]> {
    if (addresses.length === 0) return [];

    // 감시 대상 컨트랙트 바이트코드 배포 여부 사전 점검
    for (const address of addresses) {
      const key = address.toLowerCase();
      let check = this.deployedChecks.get(key);
      if (check === undefined) {
        // 🔴 거부는 캐시에 남기지 않는다 (S15P21A503-452). 바로 아래에서 await 하므로
        // 여기서 다시 던지는 것이 unhandled rejection 이 되지 않는다.
        check = this.assertContractDeployed(address).catch((cause: unknown) => {
          this.deployedChecks.delete(key);
          throw cause;
        });
        this.deployedChecks.set(key, check);
      }
      await check;
    }

    // 🔴 **상한 거절에 범위를 나눠 대응한다** (S15P21A503-456, 감사 CHN-09).
    //
    // 공개 RPC 는 `eth_getLogs` 에 상한을 둔다. 예전에는 거절이 그대로 올라가 틱이
    // 죽었는데, **커서가 전진하지 않으므로 다음 틱이 같은 범위를 다시 물었다** — 스스로
    // 빠져나올 길이 없는 영구 정지였다.
    //
    // 상한이 **아닌** 오류는 여기서 나누지 않고 그대로 올라간다 (`getlogs-range.ts` 참고).
    const logs = await fetchLogsByHalving(
      (from, to) =>
        this.provider.getLogs({
          address: [...addresses],
          fromBlock: Number(from),
          toBlock: Number(to),
        }),
      fromBlock,
      toBlock,
      DEFAULT_MAX_HALVING_DEPTH,
      0,
      this.logger,
    );

    const events: NormalizedChainEvent[] = [];

    for (const log of logs) {
      const parsed = this.iface.parseLog({
        topics: [...log.topics],
        data: log.data,
      });
      // 미등록 또는 알 수 없는 이벤트는 무시하고 건너뜁니다.
      if (parsed === null) continue;

      events.push({
        chainId: this.chainId,
        blockNumber: BigInt(log.blockNumber),
        blockHash: log.blockHash,
        txHash: log.transactionHash,
        logIndex: log.index,
        address: log.address,
        eventName: parsed.name,
        args: toJsonSafeArgs(parsed),
      });
    }

    return events;
  }
}
