import { Module } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import type { Env } from '../../common/config/env.schema';
import { MockChainAdapter } from './adapters/mock-chain.adapter';
import { RpcChainAdapter } from './adapters/rpc-chain.adapter';
import { CHAIN_PORT, ChainPort } from './chain.port';

@Module({
  providers: [
    {
      provide: CHAIN_PORT,
      useFactory: (config: ConfigService<Env, true>): ChainPort => {
        const adapter = config.get('CHAIN_ADAPTER', { infer: true });
        if (adapter !== 'rpc') return new MockChainAdapter();

        // envSchema 의 refine 이 rpc 일 때 이 둘의 존재를 이미 보장한다.
        // 여기서 다시 검사하지 않는 대신, 없으면 부팅이 실패하도록 단언한다.
        const rpcUrl = config.get('CHAIN_RPC_URL', { infer: true });
        const address = config.get('CHAIN_CONTRACT_ADDRESS', { infer: true });
        if (!rpcUrl || !address) {
          throw new Error(
            'CHAIN_ADAPTER=rpc 에는 CHAIN_RPC_URL 과 CHAIN_CONTRACT_ADDRESS 가 필요합니다',
          );
        }

        return new RpcChainAdapter(
          rpcUrl,
          address,
          config.get('CHAIN_ID', { infer: true }),
        );
      },
      inject: [ConfigService],
    },
  ],
  exports: [CHAIN_PORT],
})
export class ChainModule {}
