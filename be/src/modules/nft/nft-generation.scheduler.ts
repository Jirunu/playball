/**
 * @file NftGenerationScheduler
 * @description GPU 이미지 생성 요청·결과 수신을 주기적으로 실행하고 안전한 종료를 관리한다.
 */

import {
  Injectable,
  Logger,
  OnModuleDestroy,
  OnModuleInit,
} from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import type { Env } from '../../common/config/env.schema';
import { NftGenerationWorker } from './nft-generation.worker';

/**
 * NFT 이미지 생성 폴링 스케줄러 (S15P21A503-759).
 *
 * 구조는 `NftChainSendScheduler` 와 같다 — *"주기 폴링 + 중복 진입 차단 + 안전한 종료"*.
 *
 * ## 부팅 시 한 번 돌린다
 *
 * `setInterval` 의 첫 발화는 한 주기 뒤다. 서버가 내려가 있던 동안 `GENERATING` 에 쌓인
 * 행은 **사용자가 화면에서 기다리고 있는 행**이라 그 대기가 그대로 체감된다. 만료
 * 폐기(`NftExpiryScheduler`)가 부팅 실행을 하지 않는 것과 반대인 이유가 이것이다 —
 * 그쪽은 기다리는 사람이 없다.
 *
 * 🔴 재시작이 상한을 늘려 주지 않는다. 상한을 `createdAt` 으로 재므로 죽어 있던 시간도
 * 포함된다 — 부팅 직후 첫 틱이 이미 지난 행을 바로 끊는다. **재시작 중에 접수만 되고
 * GPU 로 못 간 고아 행**이 정리되는 것도 이 첫 틱이다.
 *
 * ## 주기를 5초로 두는 이유
 *
 * 계약 §7-4 의 권장값이다. *"더 촘촘히 불러도 상태가 자주 안 바뀔 뿐 문제는 없다"* —
 * 릴레이어 논스 같은 공유 자원을 쓰지 않아 다른 워커와 주기를 맞출 필요도 없다.
 *
 * ⚠️ **행별 간격이 아니라 틱 간격이다.** 동시에 생성 중인 행이 여럿이면 한 틱에 그 수만큼
 * GPU 조회가 나간다. 시연 규모(동시 몇 명)에서 문제가 아니라고 보고 행별 간격을 두지
 * 않았다 — 동시 사용자가 늘면 여기가 먼저 보인다.
 */
@Injectable()
export class NftGenerationScheduler implements OnModuleInit, OnModuleDestroy {
  private readonly logger = new Logger(NftGenerationScheduler.name);
  private timer?: NodeJS.Timeout;
  /** 현재 실행 중인 틱 (종료 대기용) */
  private inFlight: Promise<void> = Promise.resolve();
  /**
   * 틱 중복 진입 차단.
   *
   * 🔴 GPU 조회가 느리면 한 틱이 폴링 주기(5초)보다 길어진다. 그때 다음 틱이 겹쳐
   * 들어오면 **같은 행을 두 번 조회하고 두 번 `DECIDING` 으로 옮기려 든다.** 두 번째는
   * `where` 의 `status: GENERATING` 에 걸려 0건이 되지만, 그동안 GPU 호출은 배로 나간다.
   */
  private isRunning = false;

  constructor(
    private readonly worker: NftGenerationWorker,
    private readonly config: ConfigService<Env, true>,
  ) {}

  /** 부팅 시 한 번 처리한 뒤 주기 폴링을 시작한다. (테스트 환경 제외) */
  async onModuleInit(): Promise<void> {
    if (this.config.get('NODE_ENV', { infer: true }) === 'test') return;

    await this.safeTick();

    const ms = this.config.get('NFT_GENERATION_POLL_MS', { infer: true });
    this.timer = setInterval(() => {
      this.inFlight = this.safeTick();
    }, ms);
    this.logger.log(`NFT 이미지 생성 폴링 시작 (${ms.toString()}ms)`);
  }

  /** 타이머를 해제하고 진행 중인 틱이 끝날 때까지 대기한다. */
  async onModuleDestroy(): Promise<void> {
    if (this.timer) clearInterval(this.timer);
    await this.inFlight;
  }

  /** 한 틱을 실행한다. 예외를 삼켜 폴링 루프를 유지하고, 실제로 처리한 틱만 로그를 남긴다. */
  private async safeTick(): Promise<void> {
    if (this.isRunning) return;

    this.isRunning = true;
    try {
      const result = await this.worker.runOnce();
      if (result.done + result.failed > 0) {
        this.logger.log(
          `NFT 이미지 생성 — done=${result.done.toString()} ` +
            `failed=${result.failed.toString()}`,
        );
      }
    } catch (error) {
      this.logger.error(
        'NFT 이미지 생성 틱 실패',
        error instanceof Error ? error.stack : String(error),
      );
    } finally {
      this.isRunning = false;
    }
  }
}
