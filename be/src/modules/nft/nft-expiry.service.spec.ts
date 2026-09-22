import { NFT_MINT_STATUSES } from '@app/shared';
import { NftExpiryService } from './nft-expiry.service';

/**
 * 생성 결과 만료 폐기 (S15P21A503-763).
 *
 * ## 🔴 이 파일이 지키는 것은 **조건 세 개**다
 *
 * 폐기는 `updateMany` 한 문장이라 로직이랄 것이 없다. 위험한 것은 **`where` 에서 조건이
 * 하나 빠지는 것**이고, 그 회귀를 막는 것이 이 스펙의 존재 이유다.
 *
 * | 빠지면 | 무슨 일이 나나 |
 * |---|---|
 * | `status: DECIDING` | **`MINTING` 행이 지워진다** — 사용자는 마일리지를 냈는데 NFT 도 없고 되돌릴 근거도 사라진다 |
 * | `imageCid: null` | 핀된 행의 이미지가 지워진다 |
 * | `createdAt < 기준` | **아직 결정 중인 사용자의 결과가 눈앞에서 사라진다** |
 *
 * 그래서 `where` 를 통째로 단언한다 — "무엇을 지웠나" 가 아니라 **"무엇을 지우겠다고
 * 했는가"** 를 본다.
 */

const DECIDING = NFT_MINT_STATUSES[1];
const EXPIRED = NFT_MINT_STATUSES[5];

const DECIDE_MINUTES = 30;
const NOW = new Date('2026-09-18T10:00:00.000Z');

type UpdateArgs = {
  where: {
    status: string;
    imageCid: null;
    createdAt: { lt: Date };
  };
  data: { generatedImage: null; status: string };
};

function makeService(count = 0): {
  service: NftExpiryService;
  updateMany: jest.Mock;
} {
  const updateMany = jest.fn(() => Promise.resolve({ count }));
  const prisma = { nftMint: { updateMany } };
  const config = {
    get: jest.fn((key: string) =>
      key === 'NFT_DECIDE_MINUTES' ? DECIDE_MINUTES : undefined,
    ),
  };

  return {
    service: new NftExpiryService(prisma as never, config as never),
    updateMany,
  };
}

function argsOf(updateMany: jest.Mock): UpdateArgs {
  const [[args]] = updateMany.mock.calls as [[UpdateArgs]];
  return args;
}

describe('NftExpiryService.runOnce', () => {
  beforeEach(() => {
    jest.useFakeTimers().setSystemTime(NOW);
  });

  afterEach(() => {
    jest.useRealTimers();
  });

  /**
   * 🔴 **완료 기준 2.** 이 조건이 빠지면 되돌릴 수 없는 행을 만료로 지운다 —
   * ADR-0014 §결과가 🔴 로 못 박은 사고다.
   */
  it('🔴 DECIDING 상태만 대상으로 삼는다', () => {
    const { service, updateMany } = makeService();

    void service.runOnce();

    expect(argsOf(updateMany).where.status).toBe(DECIDING);
  });

  /** 🔴 **완료 기준 3.** 상태와 별개로 핀된 행을 절대 건드리지 않는다. */
  it('🔴 이미 핀된 행(imageCid 가 있는 행)은 대상이 아니다', () => {
    const { service, updateMany } = makeService();

    void service.runOnce();

    expect(argsOf(updateMany).where.imageCid).toBeNull();
  });

  it('🔴 결정 시간이 지난 행만 고른다 — 기준 시각이 30분 전이다', () => {
    const { service, updateMany } = makeService();

    void service.runOnce();

    const threshold = argsOf(updateMany).where.createdAt.lt;
    expect(threshold.toISOString()).toBe('2026-09-18T09:30:00.000Z');
  });

  /** 🔴 **완료 기준 1.** 이미지를 비우고 폐기 상태로 바꾼다. */
  it('🔴 이미지를 비우고 EXPIRED 로 바꾼다', () => {
    const { service, updateMany } = makeService();

    void service.runOnce();

    expect(argsOf(updateMany).data).toEqual({
      generatedImage: null,
      status: EXPIRED,
    });
  });

  /**
   * 행을 **지우지 않는다.** 파기의 대상은 이미지 바이트이지 행의 존재가 아니다 —
   * 행까지 지우면 "시도했다가 흘려보냈다" 는 사실이 함께 사라진다.
   */
  it('행을 삭제하지 않는다', () => {
    const { service, updateMany } = makeService();

    void service.runOnce();

    expect(updateMany).toHaveBeenCalledTimes(1);
    expect(argsOf(updateMany).data.generatedImage).toBeNull();
  });

  it('폐기한 건수를 돌려준다', async () => {
    const { service } = makeService(3);

    await expect(service.runOnce()).resolves.toBe(3);
  });

  it('대상이 없으면 0 이다', async () => {
    const { service } = makeService(0);

    await expect(service.runOnce()).resolves.toBe(0);
  });
});
