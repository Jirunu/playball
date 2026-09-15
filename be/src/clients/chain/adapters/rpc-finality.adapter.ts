/**
 * @file RpcFinalityAdapter
 * @description JSON-RPC 노드의 `finalized` 블록 태그로 확정 경계를 구해 최종 확정을 판정하는 어댑터. 미지원 노드에서는 확인 수 규칙으로 폴백한다.
 */

import { Logger } from '@nestjs/common';
import type { JsonRpcProvider } from 'ethers';
import { decideFinality } from '../finality.decision';
import type { Finality, FinalityPort, FinalizedHead } from '../finality.port';

/**
 * 실체인 최종 확정 판정 어댑터.
 *
 * 조회는 이 클래스가 하고 해석은 {@link decideFinality} 가 한다. 판정 규칙을 어댑터에 복제하면
 * 목 어댑터와 규칙이 갈라져, 규칙이 틀려도 목 위의 테스트는 계속 통과한다.
 *
 * ## 확정 경계를 어디서 얻는가 (S15P21A503-430)
 *
 * Polygon PoS 는 Aalborg 이후 milestone 기반 **결정적** 최종성을 제공하고 `finalized` 블록
 * 태그가 거기에 매핑된다. 확인 수 규칙(`CHAIN_CONFIRMATIONS`)보다 **강하다** — 우리가 정한
 * 추측이 아니라 검증자 합의다.
 *
 * 그래서 `finalized` 를 우선 쓰고, 그 태그를 주지 않는 노드에서만 확인 수로 폴백한다.
 * **어느 체인이 지원하는지 미리 단정하지 않는다** — 실제로 물어보고 정한다.
 *
 * ## 🔴 "빠르다" 는 노드의 성질이지 태그의 성질이 아니다 (S15P21A503-369 실측)
 *
 * 이 주석은 한동안 *"2~5초"* 라고 단정했다. **틀렸다** — 같은 Amoy 에서도 태그가 무엇에
 * 매핑되는지는 제공자가 정하고, 그 값이 몇 시간씩 멈추기도 한다.
 *
 * | 노드 | 머리와의 격차 (2026-09-15 실측) |
 * |---|---|
 * | Alchemy (prod) | 0~16 블록, 불규칙하게 뜀 — milestone |
 * | publicnode (공개) | 09:20~10:05 **동일 블록에 정지** (격차 9.9 → 10.16시간) → 10:50 **2 블록** |
 *
 * 태그가 멈추면 이 어댑터는 계속 `PENDING` 을 돌려주고 확정이 그만큼 늦어진다. **그것은
 * 안전한 실패다** — 확정되지 않은 것을 확정으로 올리지는 않는다. 다만 509 이후 인덱서
 * `safeHead` 도 같은 태그를 쓰므로, 정체가 길어지면 **화면 반영 전체가 그만큼 늦는다.**
 *
 * ⚠️ 그때 `/health` 의 `lag` 은 **0 이다.** 커서가 멈춘 경계를 따라잡기 때문이다. 정체를
 * 보려면 `safeHead` 를 체인 머리와 직접 견줘야 한다.
 */
export class RpcFinalityAdapter implements FinalityPort {
  private readonly logger = new Logger(RpcFinalityAdapter.name);

  /**
   * `finalized` 태그 지원 여부. `null` 은 **아직 모른다**는 뜻이다.
   *
   * 확정적인 답을 얻었을 때만 `true`/`false` 로 굳는다 — §{@link probe} 참고.
   */
  private finalizedSupported: boolean | null = null;

  constructor(
    private readonly provider: JsonRpcProvider,
    private readonly chainId: number,
    private readonly confirmations: number,
    private readonly reorgWatchBlocks: number,
  ) {}

  /**
   * 관측한 블록의 확정 여부를 판정한다.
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
    if (!this.sameChain(chainId)) return 'UNKNOWN';

    try {
      const [boundary, block] = await Promise.all([
        this.resolveBoundary(),
        this.provider.getBlock(blockNumber),
      ]);

      if (boundary === null) return 'UNKNOWN';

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
        finalityBoundary: boundary,
      });
    } catch (error) {
      this.logger.warn(
        `확정 조회 실패로 판정 보류 — blockNumber=${blockNumber.toString()} ${String(error)}`,
      );
      return 'UNKNOWN';
    }
  }

  /**
   * 재조직 감지의 하한을 돌려준다. 계약은 {@link FinalityPort.getReorgWatchFloor} 참고.
   *
   * 지원 노드에서는 확정 경계가 곧 하한이다. 폴백에서는 확정 경계보다 **깊은** 곳에 둔다 —
   * 확인 수 규칙이 확률적이라 이미 `FINAL` 로 찍은 블록도 다시 봐야 하기 때문이다.
   *
   * @param chainId - 판정을 요청하는 체인 ID
   * @returns 하한 블록 번호(포함), 또는 알 수 없으면 `null`
   */
  async getReorgWatchFloor(chainId: number): Promise<bigint | null> {
    if (!this.sameChain(chainId)) return null;

    try {
      const probed = await this.probe();
      if (probed === null) return null;

      return probed.supported
        ? probed.finalized
        : clampToZero(probed.latest - BigInt(this.reorgWatchBlocks));
    } catch (error) {
      this.logger.warn(`재조직 감시 하한 조회 실패 ${String(error)}`);
      return null;
    }
  }

  /**
   * `finalized` 태그가 가리키는 블록 번호를 구한다. 계약은
   * {@link FinalityPort.getFinalizedHead} 참고 (S15P21A503-509).
   *
   * ## 🔴 "미지원" 과 "이번에 못 받았다" 를 갈라서 돌려준다
   *
   * {@link probe} 가 이미 그 둘을 구분한다 — 지원 판정을 굳힐지 결정하려고 430 이 그렇게
   * 만들었다. 여기서는 그 구분을 **버리지 않고 그대로 전달**하는 것이 전부다.
   *
   * | `probe()` | 뜻 | 결과 |
   * |---|---|---|
   * | `{ supported: true }` | 태그가 번호를 줬다 | `FINALIZED` |
   * | `{ supported: false }` | 태그를 안 주는 노드로 굳었다 | `UNSUPPORTED` |
   * | `null` | ① 굳은 지원 노드가 이번 태그를 안 줬다 ② 노드에 닿지 못해 판정 자체를 못 했다 | `UNKNOWN` |
   * | 예외 | 굳은 지원 노드의 태그 조회가 던졌다 | `UNKNOWN` |
   *
   * 뭉개서 `UNSUPPORTED` 로 돌려주면 **①에서 호출자가 확률적 폴백으로 내려간다.** 그 노드는
   * 다음 틱에 다시 태그를 줄 노드이므로, 폴백이 아니라 보류가 맞다.
   *
   * ## 미지원 노드에서 RPC 를 한 번도 쏘지 않는다
   *
   * `probe()` 는 미지원으로 굳은 뒤에도 `getBlockNumber()` 를 부른다 — 폴백 경계를 계산해야
   * 하기 때문이다. **이 메서드에는 그 값이 필요 없다.** 폴백은 호출자가 자기 `latest` 로
   * 하고, 인덱서는 그 값을 이미 조회해 두었다. 그래서 판정이 `false` 로 굳으면 `probe()` 를
   * 부르지 않고 바로 나간다 — 그러지 않으면 미지원 노드에서 인덱서 틱마다 RPC 가 한 번씩
   * 늘어난다(3초 주기면 하루 28,800회).
   *
   * @param chainId - 판정을 요청하는 체인 ID
   * @returns 세 결과 중 하나
   */
  async getFinalizedHead(chainId: number): Promise<FinalizedHead> {
    if (!this.sameChain(chainId)) return { kind: 'UNKNOWN' };
    if (this.finalizedSupported === false) return { kind: 'UNSUPPORTED' };

    try {
      const probed = await this.probe();
      if (probed === null) return { kind: 'UNKNOWN' };

      return probed.supported
        ? { kind: 'FINALIZED', blockNumber: probed.finalized }
        : { kind: 'UNSUPPORTED' };
    } catch (error) {
      this.logger.warn(
        `finalized 블록 조회 실패로 이번 판정을 보류합니다 ${String(error)}`,
      );
      return { kind: 'UNKNOWN' };
    }
  }

  /**
   * 확정 경계를 구한다 — 이 번호 이하의 블록은 확정이다.
   *
   * @returns 경계 블록 번호, 또는 노드에 닿지 못했으면 `null`
   */
  private async resolveBoundary(): Promise<bigint | null> {
    const probed = await this.probe();
    if (probed === null) return null;

    return probed.supported
      ? probed.finalized
      : // 🔴 `깊이 ≥ 확인 수` 와 정확히 같은 식이다. 체인이 확인 수보다 짧으면 음수가
        // 되는데, 옛 규칙에서 그 경우가 `PENDING` 이었으므로 0 으로 눌러 같은 결과를 낸다.
        clampToZero(probed.latest - BigInt(this.confirmations));
  }

  /**
   * `finalized` 태그 지원 여부를 판정하고, 그 결과에 맞는 블록 번호를 함께 가져온다.
   *
   * ## 왜 두 값을 한 번에 묻는가
   *
   * 실패를 무조건 *"미지원"* 으로 굳히면 **첫 틱의 일시적 네트워크 오류 하나가 재시작 전까지
   * 결정적 최종성을 영구히 꺼 버린다.** 같은 왕복에서 `getBlockNumber()` 가 성공했다는 것이
   * *"노드에는 닿았고 이 태그만 못 준다"* 의 증거다. 그래서 둘을 함께 던지고 결과를 대조한다.
   *
   * | `finalized` | `latest` | 결론 |
   * |---|---|---|
   * | 성공 | — | 지원. `true` 로 굳힌다 |
   * | 실패·`null` | 성공 | **미지원.** `false` 로 굳히고 warn 을 남긴다 |
   * | 실패 | 실패 | 노드 장애. **굳히지 않는다** — 다음 틱에 다시 판정한다 |
   *
   * ## 판정이 굳은 뒤의 호출 수
   *
   * 지원이면 `getBlock('finalized')` 하나, 미지원이면 `getBlockNumber()` 하나. **필요 없는
   * 쪽을 부르지 않으므로 전환 전과 같다.** 매 판정마다 지원 여부를 다시 물으면 미지원 노드의
   * RPC 가 두 배가 된다.
   *
   * ⚠️ 요구사항의 *"기동 시 1회"* 를 **첫 호출 시 1회**로 읽었다. 이 어댑터는 `useFactory` 로
   * 만들어져 생성자에서 `await` 할 수 없고, 기동 시점에 노드가 안 떠 있으면 위 3행의 오판이
   * 그대로 일어난다. 요구의 목적(*"매 판정마다 시도하지 않는다"*)은 그대로 만족한다.
   *
   * @returns 판정 결과와 블록 번호, 또는 노드에 닿지 못했으면 `null`
   */
  private async probe(): Promise<ProbeResult | null> {
    if (this.finalizedSupported === true) {
      const finalized = await this.provider.getBlock('finalized');
      if (finalized !== null) {
        return { supported: true, finalized: BigInt(finalized.number) };
      }
      // 한 번 준 태그를 갑자기 안 준다. 굳힌 판정을 뒤집지 않고 이 틱만 보류한다.
      this.logger.warn('finalized 블록을 얻지 못해 이번 판정을 보류합니다');
      return null;
    }

    if (this.finalizedSupported === false) {
      return { supported: false, latest: BigInt(await this.getLatest()) };
    }

    const [finalized, latest] = await Promise.allSettled([
      this.provider.getBlock('finalized'),
      this.getLatest(),
    ]);

    if (finalized.status === 'fulfilled' && finalized.value !== null) {
      this.finalizedSupported = true;
      return { supported: true, finalized: BigInt(finalized.value.number) };
    }

    if (latest.status !== 'fulfilled') return null;

    this.finalizedSupported = false;
    this.logger.warn(
      'finalized 블록 태그를 지원하지 않는 노드입니다 — ' +
        `확인 수(CHAIN_CONFIRMATIONS=${this.confirmations}) 규칙으로 판정합니다. ` +
        `재조직 감시 하한은 REORG_WATCH_BLOCKS=${this.reorgWatchBlocks} 로 잡습니다`,
    );
    return { supported: false, latest: BigInt(latest.value) };
  }

  /**
   * `getBlockNumber()` 를 감싼다. `Promise.allSettled` 는 함수가 아니라 Promise 를 받으므로
   * 호출 시점을 맞추기 위한 얇은 래퍼다.
   *
   * @returns 최신 블록 번호
   */
  private getLatest(): Promise<number> {
    return this.provider.getBlockNumber();
  }

  /**
   * 이 어댑터가 붙은 체인의 요청인지 본다.
   *
   * @param chainId - 요청 체인 ID
   * @returns 같은 체인이면 true
   */
  private sameChain(chainId: number): boolean {
    if (chainId === this.chainId) return true;
    this.logger.warn(
      `다른 체인의 관측값은 판정하지 않음 — observed=${chainId} adapter=${this.chainId}`,
    );
    return false;
  }
}

/** {@link RpcFinalityAdapter.probe} 의 결과. 지원 여부에 따라 담기는 번호가 다르다. */
type ProbeResult =
  { supported: true; finalized: bigint } | { supported: false; latest: bigint };

/**
 * 음수를 0 으로 누른다. 블록 번호는 음수가 될 수 없다.
 *
 * @param value - 뺄셈 결과
 * @returns 0 이상의 값
 */
function clampToZero(value: bigint): bigint {
  return value < 0n ? 0n : value;
}
