/**
 * @file AiModule
 * @description AI 서버 연동 모듈. AI_ADAPTER 설정에 따라 HTTP 또는 폴백 어댑터를 바인딩한다.
 */

import { Module } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import type { Env } from '../../common/config/env.schema';
import { FallbackAiAdapter } from './adapters/fallback-ai.adapter';
import { HttpAiAdapter } from './adapters/http-ai.adapter';
import { AI_PORT, type AiPort } from './ai.port';

/**
 * AI 조회 포트(AiPort) 제공 모듈.
 *
 * 체인 포트들이 `CHAIN_ADAPTER` 하나를 공유하는 것과 달리 스위치가 `AI_ADAPTER` 하나뿐이다 —
 * AI 쪽에는 포트가 이것 하나다.
 */
@Module({
  providers: [
    {
      provide: AI_PORT,
      useFactory: (config: ConfigService<Env, true>): AiPort => {
        if (config.get('AI_ADAPTER', { infer: true }) !== 'http') {
          return new FallbackAiAdapter();
        }

        // envSchema 의 refine 이 http 일 때 이 값의 존재를 이미 보장한다.
        // 여기서 다시 검사하지 않는 대신, 없으면 부팅이 실패하도록 단언한다.
        const baseUrl = config.get('AI_BASE_URL', { infer: true });
        if (!baseUrl) {
          throw new Error('AI_ADAPTER=http 에는 AI_BASE_URL 이 필요합니다');
        }

        return new HttpAiAdapter(
          baseUrl,
          config.get('AI_PREGAME_TIMEOUT_MS', { infer: true }),
          config.get('AI_TIMEOUT_MS', { infer: true }),
          config.get('AI_SCHEDULE_TIMEOUT_MS', { infer: true }),
          config.get('AI_RECAP_TIMEOUT_MS', { infer: true }),
        );
      },
      inject: [ConfigService],
    },
  ],
  exports: [AI_PORT],
})
export class AiModule {}
