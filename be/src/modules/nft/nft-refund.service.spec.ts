import type { ConfigService } from '@nestjs/config';
import type { Env } from '../../common/config/env.schema';
import type { PrismaService } from '../../common/prisma/prisma.service';
import type { NftMintsService } from './nft-mints.service';
import { NftRefundService } from './nft-refund.service';

/**
 * 발행 되돌리기 (S15P21A503-762).
 *
 * ## 이 스펙이 지키는 것은 **후보 조건**이다
 *
 * 되돌리기 자체(트랜잭션·환불액·경합)는 `nft-mints.service.spec.ts` 가 본다. 여기서는
 * **누구를 집고 누구를 안 집는가**를 본다 — 조건 하나가 빠지면 갔는지 모르는 행을 되돌려
 * `imageCid` 잠금을 풀고, 그것이 진짜 이중 민팅이다.
 */

const SIGN_WAIT_MINUTES = 10;
const NOW = new Date('2026-09-18T12:00:00.000Z');

const CONFIG = {
  get: () => SIGN_WAIT_MINUTES,
} as unknown as ConfigService<Env, true>;

function makeDeps(options: { failed?: bigint[]; abandoned?: bigint[] } = {}) {
  const findMany = jest.fn(
    (args: {
      where: Record<string, unknown>;
      select: Record<string, unknown>;
    }) => {
      // 두 조회를 `where` 로 가른다 — 호출 순서에 기대면 순서 자체를 검사할 수 없다.
      const isAbandoned = args.where.mintSignature === null;
      const ids = isAbandoned
        ? (options.abandoned ?? [])
        : (options.failed ?? []);
      return Promise.resolve(ids.map((id) => ({ id })));
    },
  );

  const revert = jest.fn().mockResolvedValue(true);

  return {
    findMany,
    revert,
    service: new NftRefundService(
      { nftMint: { findMany } } as unknown as PrismaService,
      { revert } as unknown as NftMintsService,
      CONFIG,
    ),
  };
}

/** `findMany` 호출 중 확정 실패 쪽 / 유기 쪽 인자를 골라낸다. */
function whereOf(findMany: jest.Mock, kind: 'failed' | 'abandoned') {
  const calls = findMany.mock.calls.map(
    ([args]) => args as { where: Record<string, unknown>; select: unknown },
  );
  return calls.find((args) =>
    kind === 'abandoned'
      ? args.where.mintSignature === null
      : args.where.mintFailReason !== undefined,
  );
}

describe('NftRefundService — 확정 실패 되돌리기', () => {
  /**
   * 🔴 판정을 여기서 다시 하지 않는다. 워커가 `mintFailReason` 으로 표시했고, 그 표식은
   * `REVERTED`·`INSUFFICIENT_GAS_FUNDS` 에만 붙는다. **결과가 불명한 행에는 표식이 없어
   * 이 조회에 걸리지 않는다** — 그것이 완료 기준 2 의 이행이다.
   */
  it('🔴 표식이 있고 관문을 지난 MINTING 행만 집는다', async () => {
    const { service, findMany } = makeDeps();

    await service.runOnce(NOW);

    expect(whereOf(findMany, 'failed')?.where).toEqual({
      status: 'MINTING',
      mintFailReason: { not: null },
      imageCid: { not: null },
    });
  });

  it('집은 행마다 되돌리기를 부른다', async () => {
    const { service, revert } = makeDeps({ failed: [7n, 8n] });

    const result = await service.runOnce(NOW);

    expect(result.failed).toBe(2);
    expect(revert).toHaveBeenCalledWith(7n, {});
    expect(revert).toHaveBeenCalledWith(8n, {});
  });

  /**
   * 되돌리기는 행마다 독립이다. 하나가 실패해도 다음 행은 되돌려야 하고, 실패한 행은
   * 표식이 남아 다음 틱이 다시 집는다.
   */
  it('한 행이 던져도 나머지를 계속 처리한다', async () => {
    const { service, revert } = makeDeps({ failed: [7n, 8n] });
    revert.mockRejectedValueOnce(new Error('DB down'));

    const result = await service.runOnce(NOW);

    expect(result.failed).toBe(1);
    expect(revert).toHaveBeenCalledTimes(2);
  });

  it('되돌리기가 false 를 돌려주면 세지 않는다', async () => {
    const { service, revert } = makeDeps({ failed: [7n] });
    revert.mockResolvedValue(false);

    expect((await service.runOnce(NOW)).failed).toBe(0);
  });
});

describe('NftRefundService — 서명 미제출 회수', () => {
  /**
   * 🔴 서명이 온 행은 전송 대기 중이다. 집으면 **보내려던 것을 되돌린다.**
   * 관문을 지나지 않은 행은 차감도 핀도 없어 되돌릴 것이 없다.
   */
  it('🔴 서명 없음 · 관문 통과 · 임계 경과를 모두 건다', async () => {
    const { service, findMany } = makeDeps();

    await service.runOnce(NOW);

    expect(whereOf(findMany, 'abandoned')?.where).toEqual({
      status: 'MINTING',
      mintSignature: null,
      imageCid: { not: null },
      updatedAt: { lt: new Date('2026-09-18T11:50:00.000Z') },
    });
  });

  /**
   * 🔴 후보로 집은 뒤 되돌리기 전에 서명이 들어올 수 있다. 서명 제출은 상태를 바꾸지
   * 않으므로 `status` 조건만으로는 그 경합이 걸리지 않는다 — DB 가 판정하게 해야 한다.
   */
  it('🔴 requireUnsigned 를 실어 경합을 DB 에 맡긴다', async () => {
    const { service, revert } = makeDeps({ abandoned: [9n] });

    const result = await service.runOnce(NOW);

    expect(result.abandoned).toBe(1);
    expect(revert).toHaveBeenCalledWith(9n, { requireUnsigned: true });
  });

  it('임계를 `createdAt` 이 아니라 `updatedAt` 으로 잰다', async () => {
    const { service, findMany } = makeDeps();

    await service.runOnce(NOW);

    const where = whereOf(findMany, 'abandoned')?.where;
    expect(where).not.toHaveProperty('createdAt');
    expect(where).toHaveProperty('updatedAt');
  });
});

describe('NftRefundService — 공통', () => {
  it('🔴 Bytes 컬럼을 select 하지 않는다', async () => {
    const { service, findMany } = makeDeps();

    await service.runOnce(NOW);

    for (const [args] of findMany.mock.calls) {
      expect(args.select).not.toHaveProperty('generatedImage');
      expect(args.select).not.toHaveProperty('sourceImage');
    }
  });

  it('되돌릴 것이 없으면 0 을 돌려준다', async () => {
    const { service, revert } = makeDeps();

    expect(await service.runOnce(NOW)).toEqual({ failed: 0, abandoned: 0 });
    expect(revert).not.toHaveBeenCalled();
  });
});
