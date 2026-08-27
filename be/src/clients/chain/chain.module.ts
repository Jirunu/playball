import { Module } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import type { Env } from '../../common/config/env.schema';
import { MockChainAdapter } from './adapters/mock-chain.adapter';
import { CHAIN_PORT, ChainPort } from './chain.port';

@Module({
  providers: [
    {
      provide: CHAIN_PORT,
      useFactory: (config: ConfigService<Env, true>): ChainPort => {
        // rpc 분기는 단계 07 에서 RpcChainAdapter 와 함께 들어온다.
        // 지금 ethers 를 설치하지 않는 것이 규칙 4 다.
        const adapter = config.get('CHAIN_ADAPTER', { infer: true });
        if (adapter === 'rpc') {
          throw new Error(
            'RpcChainAdapter 는 아직 구현되지 않았습니다 (단계 07)',
          );
        }
        return new MockChainAdapter();
      },
      inject: [ConfigService],
    },
  ],
  exports: [CHAIN_PORT],
})
export class ChainModule {}
