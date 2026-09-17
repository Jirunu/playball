import { ConfigService } from '@nestjs/config';
import type { ChainPort } from '../clients/chain/chain.port';
import type { PrismaService } from '../common/prisma/prisma.service';
import { ReconcileService } from './reconcile.service';

/**
 * 잔액 대사 서비스 단위 테스트 (S15P21A503-586).
 *
 * ## 무엇을 여기서 보고 무엇을 통합에서 보나
 *
 * 판정식과 검출은 **실 DB 가 있어야** 의미가 있어 `test/reconcile.integration-spec.ts` 가
 * 본다. 여기서는 그 스펙이 **구조상 볼 수 없는 것** 둘만 본다.
 *
 * 1. `CHAIN_ADAPTER=mock` 일 때 I7 을 건너뛰는가 — 통합 스펙은 판정식을 보려고 `rpc` 로
 *    고정해 두었다
 * 2. 토큰 주소가 없을 때 건너뛰는가
 *
 * 🔴 **둘 다 "조회하지 않는다" 를 보는 테스트다.** 목 잔액으로 초록불이 뜨는 쪽이 값이
 * 틀린 것보다 나쁘다 — 대사는 *"맞았다"* 는 말을 하려고 있는 기능이라, 거짓 확신이
 * 곧 이 도구의 실패다.
 */

/** 부르면 실패하는 체인 포트. **호출 자체가 결함**인 경로를 본다 */
const forbiddenChain = {
  balanceOf: () => {
    throw new Error('I7 을 건너뛰어야 하는데 balanceOf 를 불렀다');
  },
} as unknown as ChainPort;

/** 사용자 한 명만 돌려주는 최소 Prisma 대역 */
function prismaWithOneUser(): PrismaService {
  return {
    user: {
      findMany: () => Promise.resolve([{ id: 1n }]),
      findUniqueOrThrow: () =>
        Promise.resolve({
          walletAddress: `0x${'a'.repeat(40)}`,
          softBalance: 0n,
          hardBalance: 7_000n,
          softReserved: 0n,
          hardReserved: 0n,
        }),
      findUnique: () => Promise.resolve({ softReserved: 0n, hardReserved: 0n }),
    },
    pointTransaction: {
      findMany: () => Promise.resolve([]),
      findFirst: () => Promise.resolve(null),
    },
    bet: {
      findMany: () => Promise.resolve([]),
      findFirst: () => Promise.resolve(null),
    },
  } as unknown as PrismaService;
}

/**
 * 주어진 설정으로 서비스를 만든다.
 *
 * @param env `CHAIN_ADAPTER` 와 `CHAIN_POINT_TOKEN_ADDRESS`
 * @returns 서비스
 */
function makeService(env: {
  adapter: string;
  token?: string;
}): ReconcileService {
  const config = {
    get: (key: string) => (key === 'CHAIN_ADAPTER' ? env.adapter : env.token),
  } as unknown as ConfigService;

  return new ReconcileService(
    prismaWithOneUser(),
    forbiddenChain,
    config as never,
  );
}

describe('ReconcileService — I7 조회 게이트', () => {
  it('🔴 목 어댑터면 balanceOf 를 부르지 않고 건너뛴다', async () => {
    const service = makeService({
      adapter: 'mock',
      token: `0x${'2'.repeat(40)}`,
    });

    const result = await service.run();

    // 부르지 않았으므로 예외가 나지 않았고, 건너뛴 것으로 남는다.
    expect(result.scanned).toBe(1);
    expect(result.skipped).toBe(1);
    expect(result.mismatched).toBe(0);
  });

  it('rpc 인데 토큰 주소가 없으면 건너뛴다', async () => {
    const service = makeService({ adapter: 'rpc', token: undefined });

    const result = await service.run();

    expect(result.skipped).toBe(1);
    expect(result.mismatched).toBe(0);
  });

  it('출력 머리말에 어댑터 종류를 밝힌다 — 목이면 그 사실을 적는다', () => {
    const service = makeService({ adapter: 'mock' });

    const text = service.format({
      scanned: 1,
      mismatched: 0,
      byCheck: {},
      skipped: 1,
      truncated: false,
      reports: [],
    });

    expect(text).toContain('CHAIN_ADAPTER=mock');
    expect(text).toContain('목 어댑터라 건너뜁니다');
  });
});
