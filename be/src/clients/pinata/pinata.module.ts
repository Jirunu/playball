/**
 * @file PinataModule
 * @description IPFS(Pinata) 연동 포트 제공 모듈. PINATA_JWT 가 있을 때만 어댑터를 조립한다.
 */

import { Module } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import type { Env } from '../../common/config/env.schema';
import { HttpPinataAdapter } from './adapters/http-pinata.adapter';
import { MockPinataAdapter } from './adapters/mock-pinata.adapter';
import { PINATA_PORT, type PinataPort } from './pinata.port';

/**
 * `PinataPort` 제공 모듈.
 *
 * ## 어댑터 스위치 — `AI_ADAPTER`·`CHAIN_ADAPTER` 와 같은 방식이다
 *
 * [-716](https://ssafy.atlassian.net/browse/S15P21A503-716) 은 목을 **일부러 만들지 않았다** —
 * 부르는 쪽이 없어 목이 풀 문제가 없었기 때문이다. 그러면서 *"파이프라인 티켓이 이 모듈을
 * import 하는 순간 토큰 없는 환경의 부팅이 깨진다"* 를 남겨 뒀고,
 * [-760](https://ssafy.atlassian.net/browse/S15P21A503-760) 이 바로 그 순간이라 여기서 붙였다.
 *
 * `be/.env.test` 에 `PINATA_JWT` 가 없어 **목이 없으면 e2e 와 CI 부팅이 통째로 깨진다.**
 *
 * ## 🔴 기본값이 `mock` 인 것이 위험하지 않은가
 *
 * 위험하다 — 운영에서 `mock` 이 선택되면 발행이 "성공" 하고 **체인에는 열리지 않는 CID 가
 * 박힌다.** 그래서 `CHAIN_ADAPTER` 와 같은 모양을 택했다: 운영은 `http` 를 **명시**해야 하고,
 * `http` 이면 `PINATA_JWT` 가 **필수**임을 env 스키마의 `refine` 이 부팅 시 강제한다.
 * 토큰이 없는데 `http` 로 두면 부팅이 실패하지 조용히 목으로 떨어지지 않는다.
 */
@Module({
  providers: [
    {
      provide: PINATA_PORT,
      useFactory: (config: ConfigService<Env, true>): PinataPort => {
        if (config.get('PINATA_ADAPTER', { infer: true }) !== 'http') {
          return new MockPinataAdapter();
        }

        // envSchema 의 refine 이 http 일 때 이 값의 존재를 이미 보장한다.
        // 여기서 다시 검사하지 않는 대신, 없으면 부팅이 실패하도록 단언한다.
        const jwt = config.get('PINATA_JWT', { infer: true });
        if (!jwt) {
          throw new Error(
            'PINATA_ADAPTER=http 에는 PINATA_JWT 가 필요합니다 — 발급 절차는 docs/pinata_integration.md §2',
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
