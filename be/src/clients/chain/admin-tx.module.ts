/**
 * @file AdminTxModule
 * @description 관리자 권한 온체인 트랜잭션 전송 모듈. RPC 또는 Mock 어댑터를 바인딩하여 ADMIN_TX_PORT 제공.
 */

import { Logger, Module } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import type { Env } from '../../common/config/env.schema';
import { MockAdminTxAdapter } from './adapters/mock-admin-tx.adapter';
import { RpcAdminTxAdapter } from './adapters/rpc-admin-tx.adapter';
import { ADMIN_TX_PORT, type AdminTxPort } from './admin-tx.port';

/**
 * 관리자 트랜잭션 포트(ADMIN_TX_PORT) 제공 모듈
 */
@Module({
  providers: [
    {
      provide: ADMIN_TX_PORT,
      useFactory: (config: ConfigService<Env, true>): AdminTxPort => {
        const chainId = config.get('CHAIN_ID', { infer: true });

        if (config.get('CHAIN_ADAPTER', { infer: true }) !== 'rpc') {
          return new MockAdminTxAdapter(chainId);
        }

        // envSchema 의 refine 이 rpc 일 때 이 셋의 존재를 이미 보장한다.
        // 여기서 다시 검사하지 않는 대신, 없으면 부팅이 실패하도록 단언한다.
        const rpcUrl = config.get('CHAIN_RPC_URL', { infer: true });
        const marketAddress = config.get('CHAIN_MARKET_ADDRESS', {
          infer: true,
        });
        // 포인트 민팅(S15P21A503-174)의 대상 주소. 지금까지는 인덱서만 쓰던 값이다.
        const pointTokenAddress = config.get('CHAIN_POINT_TOKEN_ADDRESS', {
          infer: true,
        });
        const privateKey = config.get('CHAIN_ADMIN_PRIVATE_KEY', {
          infer: true,
        });
        if (!rpcUrl || !marketAddress || !pointTokenAddress || !privateKey) {
          throw new Error(
            'CHAIN_ADAPTER=rpc 에는 CHAIN_RPC_URL 과 CHAIN_MARKET_ADDRESS, CHAIN_POINT_TOKEN_ADDRESS, CHAIN_ADMIN_PRIVATE_KEY 가 필요합니다',
          );
        }

        const adapter = new RpcAdminTxAdapter(
          rpcUrl,
          marketAddress,
          pointTokenAddress,
          privateKey,
          chainId,
          {
            timeoutMs: config.get('CHAIN_RPC_SEND_TIMEOUT_MS', { infer: true }),
            maxAttempts: config.get('CHAIN_RPC_SEND_MAX_ATTEMPTS', {
              infer: true,
            }),
          },
        );

        // 엉뚱한 계정을 물고 있는 것이 가장 흔한 삽질이다. 파생 주소 한 줄로 즉시 잡힌다.
        // 개인키는 절대 로그에 넣지 않는다.
        new Logger(AdminTxModule.name).log(
          `관리자 전송 계정 ${adapter.adminAddress} (chainId ${chainId})`,
        );

        return adapter;
      },
      inject: [ConfigService],
    },
  ],
  exports: [ADMIN_TX_PORT],
})
export class AdminTxModule {}
