/**
 * @file RelayerTxModule
 * @description 릴레이어 온체인 트랜잭션 전송 모듈. RPC 또는 Mock 어댑터를 바인딩하여 RELAYER_TX_PORT 제공.
 */

import { Logger, Module } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import type { Env } from '../../common/config/env.schema';
import { MockRelayerTxAdapter } from './adapters/mock-relayer-tx.adapter';
import { RpcRelayerTxAdapter } from './adapters/rpc-relayer-tx.adapter';
import { RELAYER_TX_PORT, type RelayerTxPort } from './relayer-tx.port';

/**
 * 릴레이어 트랜잭션 포트(RELAYER_TX_PORT) 제공 모듈
 */
@Module({
  providers: [
    {
      provide: RELAYER_TX_PORT,
      useFactory: (config: ConfigService<Env, true>): RelayerTxPort => {
        const chainId = config.get('CHAIN_ID', { infer: true });

        if (config.get('CHAIN_ADAPTER', { infer: true }) !== 'rpc') {
          return new MockRelayerTxAdapter(chainId);
        }

        const rpcUrl = config.get('CHAIN_RPC_URL', { infer: true });
        const marketAddress = config.get('CHAIN_MARKET_ADDRESS', {
          infer: true,
        });
        const privateKey = config.get('CHAIN_RELAYER_PRIVATE_KEY', {
          infer: true,
        });
        // 🔴 여기서 다시 막지 않는다 — env 검증이 `CHAIN_ADAPTER=rpc` 에서 이미 필수로
        //    강제한다. 없이 여기 닿는 경로는 검증을 끈 경우뿐이고, 그때는 어댑터가
        //    `signMintCard` 호출 시점에 거절한다.
        const playerCardAddress = config.get('CHAIN_PLAYER_CARD_ADDRESS', {
          infer: true,
        });
        if (!rpcUrl || !marketAddress || !privateKey) {
          throw new Error(
            'CHAIN_ADAPTER=rpc 에는 CHAIN_RPC_URL 과 CHAIN_MARKET_ADDRESS, CHAIN_RELAYER_PRIVATE_KEY 가 필요합니다',
          );
        }

        const adapter = new RpcRelayerTxAdapter(
          rpcUrl,
          marketAddress,
          privateKey,
          chainId,
          {
            timeoutMs: config.get('CHAIN_RPC_SEND_TIMEOUT_MS', { infer: true }),
            maxAttempts: config.get('CHAIN_RPC_SEND_MAX_ATTEMPTS', {
              infer: true,
            }),
          },
          playerCardAddress,
        );

        new Logger(RelayerTxModule.name).log(
          `릴레이어 전송 계정 ${adapter.relayerAddress} (chainId ${chainId})`,
        );

        return adapter;
      },
      inject: [ConfigService],
    },
  ],
  exports: [RELAYER_TX_PORT],
})
export class RelayerTxModule {}
