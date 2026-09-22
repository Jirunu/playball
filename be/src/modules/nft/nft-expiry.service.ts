/**
 * @file NftExpiryService
 * @description 결정 시간이 지난 NFT 생성 결과를 폐기한다. 민팅 전 구간의 파기를 실제로 수행하는 곳이다.
 */

import { Injectable, Logger } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { NFT_MINT_STATUSES } from '@app/shared';
import type { Env } from '../../common/config/env.schema';
import { PrismaService } from '../../common/prisma/prisma.service';

// 문자열 리터럴을 직접 쓰지 않는다 — `@app/shared` 가 상태값의 단일 정본이다.
const DECIDING = NFT_MINT_STATUSES[1];
const EXPIRED = NFT_MINT_STATUSES[5];

const MS_PER_MINUTE = 60_000;

/**
 * 생성 결과 만료 폐기 (S15P21A503-763).
 *
 * ## 이 배치가 있어야 ADR-0014 의 이점이 성립한다
 *
 * [ADR-0014](../../../docs/adr/0014-nft-image-pin-on-mint.md) 는 *"민팅 전 파기가 행 삭제로
 * 끝난다 — 보관 기간 정책·고아 정리 배치가 없다"* 를 이점으로 적었다. 그 "파기" 를 실제로
 * 하는 것이 여기다. 없으면 **얼굴 사진에서 나온 이미지가 DB 에 무기한 쌓인다.**
 *
 * ## 🔴 `DECIDING` 만 건드린다 — 이 조건이 이 파일의 전부다
 *
 * ADR-0014 §결과가 🔴 로 못 박았다.
 *
 * > 만료 배치는 **`DECIDING` 상태만** 지워야 한다. `MINTING` 으로 넘어간 행을 30분 경계에서
 * > 건드리면 파이프라인이 중간에 손을 잃는다.
 *
 * `MINTING` 은 **이미 마일리지를 차감하고 핀까지 끝낸** 행이다(S15P21A503-760). 만료로
 * 지우면 **사용자는 돈을 냈는데 NFT 도 없고 되돌릴 근거도 사라진다.** 조건 하나가 빠지면
 * 바로 그 사고가 난다 — `nft-expiry.service.spec.ts` 가 그것을 테스트로 막는다.
 *
 * ## 행을 지우지 않는다
 *
 * ADR 의 문장은 *"행 삭제로 끝난다"* 지만 **이미지만 비우고 상태를 바꾼다.** 파기의 대상은
 * **이미지 바이트**이지 행의 존재가 아니다 — 행까지 지우면 *"이 사용자가 시도했다가
 * 흘려보냈다"* 는 사실이 함께 사라진다.
 */
@Injectable()
export class NftExpiryService {
  private readonly logger = new Logger(NftExpiryService.name);

  private readonly decideMinutes: number;

  constructor(
    private readonly prisma: PrismaService,
    config: ConfigService<Env, true>,
  ) {
    this.decideMinutes = config.get('NFT_DECIDE_MINUTES', { infer: true });
  }

  /**
   * 결정 시간이 지난 행을 폐기한다.
   *
   * @returns 폐기한 건수
   */
  async runOnce(): Promise<number> {
    const threshold = new Date(Date.now() - this.decideMinutes * MS_PER_MINUTE);

    const { count } = await this.prisma.nftMint.updateMany({
      where: {
        // 🔴 세 조건이 모두 필요하다. 하나라도 빠지면 되돌릴 수 없는 행을 건드린다.
        status: DECIDING,
        // 관문을 통과한 행은 대상이 아니다. 상태로도 걸러지지만, 두 값이 어긋난 행이
        // 생기더라도 **핀된 것은 절대 지우지 않도록** 조건을 따로 둔다.
        imageCid: null,
        createdAt: { lt: threshold },
      },
      data: { generatedImage: null, status: EXPIRED },
    });

    if (count > 0) {
      this.logger.log(
        `생성 결과 ${count}건 폐기 — ${this.decideMinutes}분 경과 (기준 ${threshold.toISOString()})`,
      );
    }

    return count;
  }
}
