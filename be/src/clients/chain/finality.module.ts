/**
 * @file FinalityModule
 * @description 최종 확정 판정 포트 제공 모듈. 환경 설정에 따라 RPC 또는 Mock 판정 어댑터를 동적으로 바인딩한다.
 */

import { Module } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { JsonRpcProvider } from 'ethers';
import type { Env } from '../../common/config/env.schema';
import { MockFinalityAdapter } from './adapters/mock-finality.adapter';
import { RpcFinalityAdapter } from './adapters/rpc-finality.adapter';
import { createRpcConnection } from './adapters/rpc-connection';
import { FINALITY_PORT, type FinalityPort } from './finality.port';

/**
 * 최종 확정 판정 포트(FinalityPort) 제공 모듈.
 *
 * `ChainModule` 과 분리해 둔다 — 조회 계층(`ChainPort`)은 인덱서·릴레이어·인출이 함께 쓰는
 * 공용 포트이고, 이쪽은 충전 확정만 쓴다. 한 모듈에 얹으면 확정 판정이 필요 없는 소비자까지
 * 판정 어댑터를 함께 받는다.
 */
@Module({
  providers: [
    {
      provide: FINALITY_PORT,
      useFactory: (config: ConfigService<Env, true>): FinalityPort => {
        const adapter = config.get('CHAIN_ADAPTER', { infer: true });
        if (adapter !== 'rpc') return new MockFinalityAdapter();

        // envSchema 의 refine 이 rpc 일 때 이 값의 존재를 이미 보장한다.
        const rpcUrl = config.get('CHAIN_RPC_URL', { infer: true });
        if (!rpcUrl) {
          throw new Error('CHAIN_ADAPTER=rpc 에는 CHAIN_RPC_URL 이 필요합니다');
        }

        const chainId = config.get('CHAIN_ID', { infer: true });

        // provider 를 여기서 만들어 넘긴다 — 어댑터가 URL 로 직접 만들면 가짜 provider 를
        // 넣을 자리가 없어, `finalized` 지원 판정과 폴백 경로를 단위 테스트로 볼 수 없다.
        // 🔴 URL 문자열이 아니라 `FetchRequest` 다 (S15P21A503-455). 타임아웃이 거기 있어,
        // 문자열로 넘기던 동안 ethers 기본값 300초가 사실상의 정책이었다.
        const connection = createRpcConnection(rpcUrl, {
          timeoutMs: config.get('CHAIN_RPC_TIMEOUT_MS', { infer: true }),
          maxAttempts: config.get('CHAIN_RPC_MAX_ATTEMPTS', { infer: true }),
        });

        return new RpcFinalityAdapter(
          new JsonRpcProvider(connection, chainId, { staticNetwork: true }),
          chainId,
          config.get('CHAIN_CONFIRMATIONS', { infer: true }),
          config.get('REORG_WATCH_BLOCKS', { infer: true }),
        );
      },
      inject: [ConfigService],
    },
  ],
  exports: [FINALITY_PORT],
})
export class FinalityModule {}
