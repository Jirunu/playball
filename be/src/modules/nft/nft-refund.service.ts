/**
 * @file nft-refund.service.ts
 * @description 되돌려야 할 발행 행을 찾아 마일리지를 돌려주고 관문을 푼다.
 */

import { Injectable, Logger } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { NFT_MINT_STATUSES } from '@app/shared';
import type { Env } from '../../common/config/env.schema';
import { PrismaService } from '../../common/prisma/prisma.service';
import { NftMintsService } from './nft-mints.service';

const MINTING = NFT_MINT_STATUSES[2];

/** 한 틱에 훑는 상한. 충전 복구와 같은 값이다. */
const BATCH_SIZE = 20;

const MS_PER_MINUTE = 60_000;

/** 한 틱의 결과. */
export interface NftRefundResult {
  /** 전송이 확실히 실패해 되돌린 건수 */
  failed: number;
  /** 사용자가 서명하지 않아 회수한 건수 */
  abandoned: number;
}

/**
 * 발행 되돌리기 (S15P21A503-762).
 *
 * ## 이 서비스가 닫는 구멍은 둘이고, 피해는 같다
 *
 * 관문을 지나면 세 가지가 동시에 일어난다 — **마일리지 차감 · `imageCid` 기록(재발행 잠금) ·
 * `MINTING` 전이.** 그 뒤에 일이 틀어지면 사용자는 **돈은 냈고, 재발행은 막혔고, NFT 는
 * 없는** 상태로 굳는다.
 *
 * | 구멍 | 어떻게 생기나 | 근거 |
 * |---|---|---|
 * | **전송 확정 실패** | 릴레이어 전송이 `REVERTED`·`INSUFFICIENT_GAS_FUNDS` 로 죽는다 | ADR-0016 §결정 3 |
 * | **서명 미제출** | 사용자가 지갑 팝업에서 [거부] 를 누르거나 자리를 뜬다 | 티켓 밖 — 두 단계 민팅이 만든 구멍 |
 *
 * 되돌리는 방법이 **완전히 같다**(`NftMintsService.revert`). 그래서 한 서비스가 둘 다 맡는다.
 *
 * ## 🔴 왜 워커가 직접 되돌리지 않고 배치가 훑나
 *
 * 전송 워커는 확정 실패를 만나면 `mintFailReason` 을 적는 데까지만 한다
 * ([-761](https://ssafy.atlassian.net/browse/S15P21A503-761)). 되돌리기를 그 자리에서 부르면
 * **그 호출이 실패했을 때 되돌릴 사람이 없다** — 행은 사유만 적힌 채 영원히 남는다.
 *
 * 표식을 보고 훑으면 다음 틱이 다시 집는다. 대가는 지연(최대 한 주기)인데, 사용자는 어차피
 * 체인 확정을 기다리는 중이라 체감되지 않는다. **자가 치유가 즉시성보다 값싸다.**
 */
@Injectable()
export class NftRefundService {
  private readonly logger = new Logger(NftRefundService.name);

  /** 서명을 기다려 주는 시간. 넘기면 유기로 본다. */
  private readonly signWaitMinutes: number;

  constructor(
    private readonly prisma: PrismaService,
    private readonly mints: NftMintsService,
    config: ConfigService<Env, true>,
  ) {
    this.signWaitMinutes = config.get('NFT_SIGN_WAIT_MINUTES', { infer: true });
  }

  /**
   * 한 틱을 처리한다.
   *
   * @param now 기준 시각 (테스트 주입점)
   */
  async runOnce(now: Date = new Date()): Promise<NftRefundResult> {
    return {
      failed: await this.revertConfirmedFailures(),
      abandoned: await this.revertAbandoned(now),
    };
  }

  /**
   * 전송이 **확실히** 실패한 행을 되돌린다.
   *
   * 🔴 판정을 여기서 하지 않는다 — 워커가 이미 `mintFailReason` 으로 표시했고, 그 표시는
   * `REVERTED` · `INSUFFICIENT_GAS_FUNDS` 에만 붙는다. **결과가 불명한 행에는 표식이 없어
   * 이 조회에 걸리지 않는다**(완료 기준 2). 판정 집합을 넓히려면 ADR-0016 §결정 3 을 다시 읽는다.
   */
  private async revertConfirmedFailures(): Promise<number> {
    const rows = await this.prisma.nftMint.findMany({
      where: {
        status: MINTING,
        mintFailReason: { not: null },
        imageCid: { not: null },
      },
      orderBy: { updatedAt: 'asc' },
      take: BATCH_SIZE,
      // 🔴 `Bytes` 컬럼을 넣지 않는다 — 틱마다 이미지 수 MB × 20행이 올라온다.
      select: { id: true },
    });

    let count = 0;
    for (const row of rows) {
      if (await this.revertSafely(row.id, {})) count += 1;
    }

    if (count > 0) this.logger.log(`전송 확정 실패 ${count}건 되돌림`);

    return count;
  }

  /**
   * 사용자가 서명하지 않고 방치한 행을 회수한다.
   *
   * ## `createdAt` 이 아니라 `updatedAt` 이다
   *
   * 관문 통과가 `updatedAt` 을 갱신하므로 이쪽이 *"관문을 지난 뒤 경과 시간"* 에 가깝다.
   * `createdAt` 은 이미지 생성 요청 시각이라 AI 가 오래 걸린 행이 억울하게 먼저 회수된다.
   *
   * ## 🔴 `mintSignature IS NULL` 을 되돌리기에서 **다시** 검사한다
   *
   * 여기서 후보로 집은 뒤 되돌리기 전에 서명이 들어올 수 있다. 서명 제출은 상태를 바꾸지
   * 않으므로 `status` 조건만으로는 그 경합이 걸리지 않는다 — `requireUnsigned` 가 조건을
   * `updateMany` 의 `where` 에 실어 **DB 가 판정하게** 한다.
   */
  private async revertAbandoned(now: Date): Promise<number> {
    const threshold = new Date(
      now.getTime() - this.signWaitMinutes * MS_PER_MINUTE,
    );

    const rows = await this.prisma.nftMint.findMany({
      where: {
        status: MINTING,
        // 서명이 온 행은 전송 대기 중이다. 건드리지 않는다.
        mintSignature: null,
        // 관문을 지난 행만. 지나지 않았으면 차감도 핀도 없어 되돌릴 것이 없다.
        imageCid: { not: null },
        updatedAt: { lt: threshold },
      },
      orderBy: { updatedAt: 'asc' },
      take: BATCH_SIZE,
      select: { id: true },
    });

    let count = 0;
    for (const row of rows) {
      if (await this.revertSafely(row.id, { requireUnsigned: true })) {
        count += 1;
      }
    }

    if (count > 0) {
      this.logger.log(
        `서명 미제출 ${count}건 회수 — ${this.signWaitMinutes}분 경과 ` +
          `(기준 ${threshold.toISOString()})`,
      );
    }

    return count;
  }

  /**
   * 한 행을 되돌린다. **실패가 나머지 행을 막지 않게 한다.**
   *
   * 되돌리기는 행마다 독립이라, 하나가 실패해도 다음 행은 되돌려야 한다. 실패한 행은
   * 표식이 그대로 남아 다음 틱이 다시 집는다.
   */
  private async revertSafely(
    id: bigint,
    options: { requireUnsigned?: boolean },
  ): Promise<boolean> {
    try {
      return await this.mints.revert(id, options);
    } catch (error) {
      this.logger.error(
        `되돌리기 실패 — 다음 틱이 다시 집는다. nftMintId=${id.toString()} ${String(error)}`,
      );
      return false;
    }
  }
}
