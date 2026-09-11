import {
  availableForBet,
  availableForWithdraw,
} from '../../src/balance/ledger';
import type { PrismaService } from '../../src/common/prisma/prisma.service';

/**
 * 회계 불변식 I1~I9 전수 검사 (정책 문서
 * [`S15P21A503-354`](../../../docs/result/backend/S15P21A503-354-soft-hard-balance-policy.md) §2-1).
 *
 * ## 왜 공용 파일인가 (S15P21A503-363)
 *
 * 이 검사는 원래 `balance-ledger.integration-spec.ts` 안의 지역 함수였다. 그래서
 * **원장 함수를 직접 부르는 스펙 하나만** 불변식을 봤고, 나머지 스펙들은 각자 관심 있는
 * 칸만 확인했다.
 *
 * 그 배치가 위험한 이유는 **I9 에 있다.** I9(`softReserved > 0 → 가용 Hard = 0`)는 잔액
 * 계산이 아니라 **재배정 호출 지점**을 지키는 그물이다 — 깨졌다는 것은 §3-2 트리거 표에서
 * 빠진 지점이 있다는 뜻이다. 그런데 재배정을 부르는 곳은 원장 밖에 흩어져 있다
 * (`claim.ts` · `transfer.ts` · `relayer.service.ts` · `bet.ts`). **그물이 원장 스펙에만
 * 있으면 정작 빠지기 쉬운 곳을 못 본다.**
 *
 * 그래서 한 곳으로 옮겨, 사슬을 가로지르는 스펙이 **매 시나리오 종료 시점마다** 부른다.
 *
 * ## 소유자
 *
 * S15P21A503-363(이정태). 불변식 정의가 바뀌면 354 정책 문서와 이 파일을 함께 고친다.
 * 사본을 만들지 않는다 — 두 벌이 되면 갈라지고, 갈라진 쪽은 아무것도 지키지 못한다.
 */

/**
 * @param prisma 실 DB 에 연결된 클라이언트
 * @param userId 검사 대상 사용자. 불변식은 **사용자 단위**로 성립한다
 */
export async function expectInvariants(
  prisma: PrismaService,
  userId: bigint,
): Promise<void> {
  const user = await prisma.user.findUniqueOrThrow({
    where: { id: userId },
    select: {
      softBalance: true,
      hardBalance: true,
      softReserved: true,
      hardReserved: true,
    },
  });
  const bets = await prisma.bet.findMany({
    where: { userId, status: 'QUEUED' },
    select: { reservedSoft: true, reservedHard: true },
  });
  const withdrawals = await prisma.pointTransaction.findMany({
    where: {
      userId,
      direction: 'WITHDRAW',
      status: { in: ['REQUESTED', 'BURNED'] },
    },
    select: { reservedHard: true },
  });
  const charges = await prisma.pointTransaction.findMany({
    where: { userId, direction: 'CHARGE' },
    select: { softGranted: true },
  });

  const sum = (xs: bigint[]) => xs.reduce((a, b) => a + b, 0n);

  // I1 · I2 — 가진 것보다 많이 잠글 수 없다.
  expect(user.softReserved).toBeGreaterThanOrEqual(0n);
  expect(user.softReserved).toBeLessThanOrEqual(user.softBalance);
  expect(user.hardReserved).toBeGreaterThanOrEqual(0n);
  expect(user.hardReserved).toBeLessThanOrEqual(user.hardBalance);

  // I3 — Soft 총액은 미확정 충전들의 합이다.
  expect(user.softBalance).toBe(sum(charges.map((c) => c.softGranted)));

  // I4 · I5 — 집계는 실제 예약의 합이다. 베팅과 인출이 Hard 한 칸을 나눠 쓴다.
  expect(user.softReserved).toBe(sum(bets.map((b) => b.reservedSoft)));
  expect(user.hardReserved).toBe(
    sum(bets.map((b) => b.reservedHard)) +
      sum(withdrawals.map((w) => w.reservedHard)),
  );

  // I8 — 가용액은 음수가 될 수 없다 (I1·I2 의 따름정리).
  expect(availableForBet(user)).toBeGreaterThanOrEqual(0n);
  expect(availableForWithdraw(user)).toBeGreaterThanOrEqual(0n);

  // I9 — Soft 예약이 있다는 것은 가용 Hard 가 0 이라는 뜻이다.
  // 🔴 깨지면 재배정을 부르지 않은 지점이 있다는 신호다 (§3-2 트리거 표).
  if (user.softReserved > 0n) {
    expect(availableForWithdraw(user)).toBe(0n);
  }
}
