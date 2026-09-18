/**
 * @file NftChainSendScheduler
 * @description 서명을 받은 발행 행의 체인 전송을 주기적으로 실행하고 안전한 종료를 관리한다.
 */

import {
  Injectable,
  Logger,
  OnModuleDestroy,
  OnModuleInit,
} from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import type { Env } from '../../common/config/env.schema';
import { NftChainSendWorker } from './nft-chain-send.worker';

/**
 * NFT 발행 전송 폴링 스케줄러 (S15P21A503-761).
 *
 * 구조는 `WithdrawalSendScheduler` 와 같다 — *"주기 폴링 + 중복 진입 차단 + 안전한 종료"*.
 *
 * ## 부팅 시 한 번 돌린다
 *
 * `setInterval` 의 첫 발화는 한 주기 뒤라, 서버가 내려가 있던 동안 서명이 들어온 행이
 * 그만큼 더 기다린다. **사용자는 마일리지를 이미 냈고 이미지도 이미 올라가 있는 상태**라
 * 그 대기가 그대로 체감된다. 만료 폐기(`NftExpiryScheduler`)가 부팅 실행을 하지 않는 것과
 * 반대인 이유가 이것이다 — 그쪽은 기다리는 사람이 없다.
 *
 * ## 주기를 3초로 두는 이유
 *
 * 릴레이어 계정과 직렬화 큐를 수령·인출·배치와 **공유한다.** 주기를 그쪽
 * (`RELAYER_POLL_MS`·`WITHDRAW_SEND_POLL_MS`)과 다르게 둘 이유가 없다.
 *
 * ⚠️ 인출처럼 *"서명 마감 10분에 맞춘다"* 는 근거는 쓸 수 없다 — `MintCard` 의 마감은
 * **FE 가 정하고** 우리가 강제하지 않는다. 마감이 지난 서명은 접수 단계에서 거절된다.
 */
@Injectable()
export class NftChainSendScheduler implements OnModuleInit, OnModuleDestroy {
  private readonly logger = new Logger(NftChainSendScheduler.name);
  private timer?: NodeJS.Timeout;
  /** 현재 실행 중인 틱 (종료 대기용) */
  private inFlight: Promise<void> = Promise.resolve();
  /**
   * 틱 중복 진입 차단.
   *
   * 🔴 체인 응답이 느리면 한 틱이 폴링 주기보다 길어진다. 그때 다음 틱이 겹쳐 들어오면
   * **같은 행을 두 번 집어 두 번 서명한다** — 두 번째 서명은 다음 논스를 받아 첫 번째가
   * 채굴되기 전에는 채굴될 수 없고, `mintRawTx` 는 나중 것으로 덮인다.
   */
  private isRunning = false;

  constructor(
    private readonly worker: NftChainSendWorker,
    private readonly config: ConfigService<Env, true>,
  ) {}

  /** 부팅 시 한 번 전송한 뒤 주기 폴링을 시작한다. (테스트 환경 제외) */
  async onModuleInit(): Promise<void> {
    if (this.config.get('NODE_ENV', { infer: true }) === 'test') return;

    await this.safeTick();

    const ms = this.config.get('NFT_SEND_POLL_MS', { infer: true });
    this.timer = setInterval(() => {
      this.inFlight = this.safeTick();
    }, ms);
    this.logger.log(`NFT 발행 전송 폴링 시작 (${ms}ms)`);
  }

  /** 타이머를 해제하고 진행 중인 전송이 끝날 때까지 대기한다. */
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
      if (result.rebroadcast + result.sent + result.failed > 0) {
        this.logger.log(
          `NFT 발행 전송 — sent=${result.sent} ` +
            `rebroadcast=${result.rebroadcast} failed=${result.failed} ` +
            `blocked=${String(result.blocked)}`,
        );
      }
    } catch (error) {
      this.logger.error(
        'NFT 발행 전송 틱 실패',
        error instanceof Error ? error.stack : String(error),
      );
    } finally {
      this.isRunning = false;
    }
  }
}
