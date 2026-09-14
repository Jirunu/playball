import { Logger } from '@nestjs/common';
import type { Prisma } from '../../generated/prisma/client';
import { grantMileageForSettledEvent, MILEAGE_RATE_PERCENT } from './mileage';

describe('grantMileageForSettledEvent', () => {
  beforeEach(() => {
    jest.spyOn(Logger.prototype, 'log').mockImplementation();
    jest.spyOn(Logger.prototype, 'warn').mockImplementation();
  });

  afterEach(() => {
    jest.restoreAllMocks();
  });

  it('상수 MILEAGE_RATE_PERCENT 는 10n 이다', () => {
    expect(MILEAGE_RATE_PERCENT).toBe(10n);
  });

  it('적중자 0명(winnerPool === 0n) 정산에서도 CONFIRMED 베팅에 10% 마일리지를 정상 적립한다', async () => {
    const betFindMany = jest.fn().mockResolvedValue([
      { id: 21n, userId: 10n, amount: 2000n }, // 200 MLG
      { id: 22n, userId: 20n, amount: 3000n }, // 300 MLG
    ]);
    const mileageGrantFindMany = jest.fn().mockResolvedValue([]);
    const mileageGrantCreateMany = jest.fn().mockResolvedValue({ count: 2 });
    const userUpdate = jest.fn().mockResolvedValue({});

    const mockTx = {
      bet: { findMany: betFindMany },
      mileageGrant: {
        findMany: mileageGrantFindMany,
        createMany: mileageGrantCreateMany,
      },
      user: { update: userUpdate },
    } as unknown as Prisma.TransactionClient;

    const result = await grantMileageForSettledEvent(mockTx, 100n);

    expect(result).toEqual({ grantedCount: 2, totalGrantedAmount: 500n });
    expect(mileageGrantCreateMany).toHaveBeenCalledWith({
      data: [
        { betId: 21n, userId: 10n, amount: 200n },
        { betId: 22n, userId: 20n, amount: 300n },
      ],
    });
    expect(userUpdate).toHaveBeenCalledWith({
      where: { id: 10n },
      data: { mileageBalance: { increment: 200n } },
    });
    expect(userUpdate).toHaveBeenCalledWith({
      where: { id: 20n },
      data: { mileageBalance: { increment: 300n } },
    });
  });

  it('정상 정산 시 CONFIRMED 베팅에 10% 정수 절사(floor) 마일리지를 적립하고 동일 유저는 단일 합산 갱신한다', async () => {
    const betFindMany = jest.fn().mockResolvedValue([
      { id: 1n, userId: 10n, amount: 1000n }, // 100 MLG
      { id: 2n, userId: 10n, amount: 1055n }, // 105 MLG (동일 유저 10n -> 총 205 MLG)
      { id: 3n, userId: 20n, amount: 5000n }, // 500 MLG (유저 20n -> 총 500 MLG)
      { id: 4n, userId: 30n, amount: 9n }, // 0 MLG (절사되어 0 -> 제외)
    ]);
    const mileageGrantFindMany = jest.fn().mockResolvedValue([]);
    const mileageGrantCreateMany = jest.fn().mockResolvedValue({ count: 3 });
    const userUpdate = jest.fn().mockResolvedValue({});

    const mockTx = {
      bet: { findMany: betFindMany },
      mileageGrant: {
        findMany: mileageGrantFindMany,
        createMany: mileageGrantCreateMany,
      },
      user: { update: userUpdate },
    } as unknown as Prisma.TransactionClient;

    const result = await grantMileageForSettledEvent(mockTx, 100n);

    expect(result).toEqual({ grantedCount: 3, totalGrantedAmount: 705n });

    expect(mileageGrantCreateMany).toHaveBeenCalledWith({
      data: [
        { betId: 1n, userId: 10n, amount: 100n },
        { betId: 2n, userId: 10n, amount: 105n },
        { betId: 3n, userId: 20n, amount: 500n },
      ],
    });

    // 유저 10n: 단 1회 205n 증가
    expect(userUpdate).toHaveBeenCalledWith({
      where: { id: 10n },
      data: { mileageBalance: { increment: 205n } },
    });

    // 유저 20n: 단 1회 500n 증가
    expect(userUpdate).toHaveBeenCalledWith({
      where: { id: 20n },
      data: { mileageBalance: { increment: 500n } },
    });

    // 유저 30n 은 적립액이 0이므로 호출되지 않음
    expect(userUpdate).not.toHaveBeenCalledWith(
      expect.objectContaining({ where: { id: 30n } }),
    );
  });

  it('이미 마일리지가 지급된 베팅(Replay 멱등성)은 건너뛰고 잔액을 다시 올리지 않는다', async () => {
    const betFindMany = jest.fn().mockResolvedValue([
      { id: 1n, userId: 10n, amount: 1000n },
      { id: 2n, userId: 20n, amount: 2000n },
    ]);
    // betId: 1n 은 이미 적립 이력이 존재함
    const mileageGrantFindMany = jest.fn().mockResolvedValue([{ betId: 1n }]);
    const mileageGrantCreateMany = jest.fn().mockResolvedValue({ count: 1 });
    const userUpdate = jest.fn().mockResolvedValue({});

    const mockTx = {
      bet: { findMany: betFindMany },
      mileageGrant: {
        findMany: mileageGrantFindMany,
        createMany: mileageGrantCreateMany,
      },
      user: { update: userUpdate },
    } as unknown as Prisma.TransactionClient;

    const result = await grantMileageForSettledEvent(mockTx, 100n);

    expect(result).toEqual({ grantedCount: 1, totalGrantedAmount: 200n });

    expect(mileageGrantCreateMany).toHaveBeenCalledWith({
      data: [{ betId: 2n, userId: 20n, amount: 200n }],
    });

    expect(userUpdate).toHaveBeenCalledTimes(1);
    expect(userUpdate).toHaveBeenCalledWith({
      where: { id: 20n },
      data: { mileageBalance: { increment: 200n } },
    });
  });

  it('모든 베팅이 이미 적립되었으면 아무 작업도 하지 않는다', async () => {
    const betFindMany = jest
      .fn()
      .mockResolvedValue([{ id: 1n, userId: 10n, amount: 1000n }]);
    const mileageGrantFindMany = jest.fn().mockResolvedValue([{ betId: 1n }]);
    const mileageGrantCreateMany = jest.fn();
    const userUpdate = jest.fn();

    const mockTx = {
      bet: { findMany: betFindMany },
      mileageGrant: {
        findMany: mileageGrantFindMany,
        createMany: mileageGrantCreateMany,
      },
      user: { update: userUpdate },
    } as unknown as Prisma.TransactionClient;

    const result = await grantMileageForSettledEvent(mockTx, 100n);

    expect(result).toEqual({ grantedCount: 0, totalGrantedAmount: 0n });
    expect(mileageGrantCreateMany).not.toHaveBeenCalled();
    expect(userUpdate).not.toHaveBeenCalled();
  });

  it('해당 이벤트에 CONFIRMED 베팅이 없으면 즉시 종료한다', async () => {
    const betFindMany = jest.fn().mockResolvedValue([]);
    const mileageGrantFindMany = jest.fn();
    const mileageGrantCreateMany = jest.fn();
    const userUpdate = jest.fn();

    const mockTx = {
      bet: { findMany: betFindMany },
      mileageGrant: {
        findMany: mileageGrantFindMany,
        createMany: mileageGrantCreateMany,
      },
      user: { update: userUpdate },
    } as unknown as Prisma.TransactionClient;

    const result = await grantMileageForSettledEvent(mockTx, 100n);

    expect(result).toEqual({ grantedCount: 0, totalGrantedAmount: 0n });
    expect(mileageGrantFindMany).not.toHaveBeenCalled();
  });
});
