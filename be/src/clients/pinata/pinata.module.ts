/**
 * @file PinataModule
 * @description IPFS(Pinata) 연동 포트 제공 모듈. PINATA_JWT 가 있을 때만 어댑터를 조립한다.
 */

import { Module } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import type { Env } from '../../common/config/env.schema';
import { HttpPinataAdapter } from './adapters/http-pinata.adapter';
import { PINATA_PORT, type PinataPort } from './pinata.port';

/**
 * `PinataPort` 제공 모듈.
 *
 * ## 🔴 어댑터 스위치가 없다 — 목 어댑터를 두지 않았다
 *
 * `AiModule`(`AI_ADAPTER`)·`ChainModule`(`CHAIN_ADAPTER`)에는 폴백/목이 있지만 여기에는
 * 두지 않는다. **지금 이 포트를 부르는 쪽이 없어 목이 해결할 문제가 아직 없기 때문이다**
 * (CLAUDE.md §2-2 — 요청받지 않은 유연성을 만들지 않는다).
 *
 * 발행 파이프라인이 **토큰 없이 로컬에서 돌아야 한다**고 판단하면 그 티켓에서 붙이는 것이
 * 맞다. 그때 이 팩토리에 갈래를 하나 더하면 된다.
 *
 * ## 없으면 부팅이 아니라 **조립**에서 실패한다
 *
 * `PINATA_JWT` 는 `.optional()` 이다(env 스키마 주석 참고). 필수로 두면 토큰이 없는 모든
 * 로컬·CI 부팅이 깨지는데, 이 모듈을 **import 하는 쪽이 아직 없어** 그 대가를 치를 이유가
 * 없다. 대신 조립 시점에 단언해서, 실제로 쓰기 시작하는 순간 분명하게 실패하게 한다.
 */
@Module({
  providers: [
    {
      provide: PINATA_PORT,
      useFactory: (config: ConfigService<Env, true>): PinataPort => {
        const jwt = config.get('PINATA_JWT', { infer: true });
        if (!jwt) {
          throw new Error(
            'PinataModule 을 쓰려면 PINATA_JWT 가 필요합니다 — 발급 절차는 docs/pinata_integration.md §2',
          );
        }

        return new HttpPinataAdapter(
          jwt,
          config.get('PINATA_TIMEOUT_MS', { infer: true }),
        );
      },
      inject: [ConfigService],
    },
  ],
  exports: [PINATA_PORT],
})
export class PinataModule {}
