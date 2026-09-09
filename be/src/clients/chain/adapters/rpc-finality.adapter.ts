/**
 * @file RpcFinalityAdapter
 * @description JSON-RPC 노드에 최신 블록 번호와 대상 높이의 블록 해시를 물어 최종 확정을 판정하는 어댑터
 */

import { Logger } from '@nestjs/common';
import { JsonRpcProvider } from 'ethers';
import { decideFinality } from '../finality.decision';
import type { Finality, FinalityPort } from '../finality.port';

/**
 * 실체인 최종 확정 판정 어댑터.
 *
 * 조회는 이 클래스가 하고 해석은 {@link decideFinality} 가 한다. 판정 규칙을 어댑터에 복제하면
 * 목 어댑터와 규칙이 갈라져, 규칙이 틀려도 목 위의 테스트는 계속 통과한다.
 */
export class RpcFinalityAdapter implements FinalityPort {
  private readonly logger = new Logger(RpcFinalityAdapter.name);
  private readonly provider: JsonRpcProvider;

  constructor(
    rpcUrl: string,
    private readonly chainId: number,
    private readonly confirmations: number,
  ) {
    this.provider = new JsonRpcProvider(rpcUrl, chainId, {
      staticNetwork: true,
    });
  }

  /**
   * 최신 블록 번호와 대상 높이의 블록 해시를 조회해 판정한다.
   *
   * ## 세 가지 `UNKNOWN`
   *
   * | 상황 | 왜 판정할 수 없나 |
   * |---|---|
   * | 다른 체인의 관측값 | 이 어댑터가 붙은 체인에는 그 블록이 존재할 이유가 없다. 로컬에서 쌓인 줄이 체인 전환 뒤에 남아 있으면 실제로 발생한다 |
   * | 그 높이의 블록이 없다 | 체인이 그 높이 아래로 되감겼다. 다시 쌓일 수도, 다른 갈래일 수도 있어 아직 단정할 수 없다 |
   * | 조회 자체가 실패했다 | 노드에 닿지 못했다 |
   *
   * 세 경우 모두 **아무 결론도 내리지 않는 것이 정답이다.** 호출자는 다음 틱에 다시 묻는다.
   *
   * @param chainId - 관측 당시의 체인 ID
   * @param blockNumber - 관측된 블록 번호
   * @param blockHash - 관측 당시 기록한 블록 해시
   * @returns 네 판정값 중 하나
   */
  async check(
    chainId: number,
    blockNumber: bigint,
    blockHash: string,
  ): Promise<Finality> {
    if (chainId !== this.chainId) {
      this.logger.warn(
        `다른 체인의 관측값은 판정하지 않음 — observed=${chainId} adapter=${this.chainId}`,
      );
      return 'UNKNOWN';
    }

    try {
      const [latest, block] = await Promise.all([
        this.provider.getBlockNumber(),
        this.provider.getBlock(blockNumber),
      ]);

      if (block === null || block.hash === null) {
        this.logger.warn(
          `대상 높이의 블록을 얻지 못해 판정 보류 — blockNumber=${blockNumber.toString()}`,
        );
        return 'UNKNOWN';
      }

      return decideFinality({
        blockNumber,
        recordedHash: blockHash,
        currentHash: block.hash,
        latestBlockNumber: BigInt(latest),
        confirmations: this.confirmations,
      });
    } catch (error) {
      this.logger.warn(
        `확정 조회 실패로 판정 보류 — blockNumber=${blockNumber.toString()} ${String(error)}`,
      );
      return 'UNKNOWN';
    }
  }
}
