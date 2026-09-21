/**
 * @file GpuModule
 * @description NFT 이미지 생성 GPU 서버 연동 포트 제공 모듈. GPU_BASE_URL 이 있을 때만 실어댑터를 조립한다.
 */

import { Module } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import type { Env } from '../../common/config/env.schema';
import { HttpGpuAdapter } from './adapters/http-gpu.adapter';
import { MockGpuAdapter } from './adapters/mock-gpu.adapter';
import { GPU_PORT, type GpuPort } from './gpu.port';

/**
 * `GpuPort` 제공 모듈 (S15P21A503-759).
 *
 * ## 어댑터 스위치 — `PINATA_ADAPTER`·`AI_ADAPTER` 와 같은 방식이다
 *
 * `be/.env.test` 에 GPU 주소가 없어 **목이 없으면 e2e 와 CI 부팅이 통째로 깨진다.**
 *
 * ## 🔴 기본값이 `mock` 인 것이 위험하지 않은가
 *
 * 위험하다 — 운영에서 `mock` 이 선택되면 **1×1 투명 PNG 가 카드로 만들어져 IPFS 에 박힌다.**
 * 그래서 `PINATA_ADAPTER` 와 같은 모양을 택했다: 운영은 `http` 를 **명시**해야 하고,
 * `http` 이면 `GPU_BASE_URL` 이 **필수**임을 env 스키마의 `refine` 이 부팅 시 강제한다.
 * 주소가 없는데 `http` 로 두면 부팅이 실패하지 조용히 목으로 떨어지지 않는다.
 */
@Module({
  providers: [
    {
      provide: GPU_PORT,
      useFactory: (config: ConfigService<Env, true>): GpuPort => {
        if (config.get('GPU_ADAPTER', { infer: true }) !== 'http') {
          return new MockGpuAdapter();
        }

        // envSchema 의 refine 이 http 일 때 이 값의 존재를 이미 보장한다.
        // 여기서 다시 검사하지 않는 대신, 없으면 부팅이 실패하도록 단언한다.
        const baseUrl = config.get('GPU_BASE_URL', { infer: true });
        if (!baseUrl) {
          throw new Error(
            'GPU_ADAPTER=http 에는 GPU_BASE_URL 이 필요합니다 — 계약은 docs/ai_api_contract.md §7',
          );
        }

        return new HttpGpuAdapter(
          baseUrl,
          config.get('GPU_TIMEOUT_MS', { infer: true }),
        );
      },
      inject: [ConfigService],
    },
  ],
  exports: [GPU_PORT],
})
export class GpuModule {}
